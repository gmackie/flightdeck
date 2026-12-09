// SPDX-License-Identifier: MPL-2.0
package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/opentofu/opentofu/flightdeck/console"
	"github.com/opentofu/opentofu/flightdeck/control"
	"github.com/opentofu/opentofu/flightdeck/transport"
)

var sourceManifestSHA256 = "development"
var upstreamCommit = "development"
var engineVersion = "0.1.0"

func identity() (control.Identity, error) {
	path, err := os.Executable()
	if err != nil {
		return control.Identity{}, &control.Error{Code: "executable_identity", Message: "The running engine executable could not be identified."}
	}
	f, err := os.Open(path)
	if err != nil {
		return control.Identity{}, &control.Error{Code: "executable_identity", Message: "The engine executable could not be fingerprinted."}
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return control.Identity{}, &control.Error{Code: "executable_identity", Message: "The engine executable could not be fingerprinted."}
	}
	return control.Identity{Version: engineVersion, UpstreamCommit: upstreamCommit, SourceManifestSHA256: sourceManifestSHA256, ExecutableSHA256: hex.EncodeToString(h.Sum(nil))}, nil
}

func main() {
	// Upstream default trace logs can contain evaluated values. Use only the
	// deliberate value-free controller event path for operator telemetry.
	log.SetOutput(io.Discard)
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	value, err := run(ctx, os.Args[1:])
	if err != nil {
		output := os.Stdout
		if isMCPInvocation(os.Args[1:]) {
			output = os.Stderr
		}
		_ = json.NewEncoder(output).Encode(map[string]any{"error": control.PublicError(err)})
		os.Exit(1)
	}
	if value != nil {
		_ = json.NewEncoder(os.Stdout).Encode(value)
		if plan, ok := value.(control.Plan); ok && (plan.Status == "blocked" || plan.Status == "failed" || plan.Status == "recovery_required") {
			os.Exit(2)
		}
	}
}

func isMCPInvocation(args []string) bool {
	for i := 0; i < len(args); i++ {
		if args[i] == "--home" || args[i] == "-home" {
			i++
			continue
		}
		if strings.HasPrefix(args[i], "--home=") || strings.HasPrefix(args[i], "-home=") {
			continue
		}
		return args[i] == "mcp"
	}
	return false
}

func flags(name string) *flag.FlagSet {
	f := flag.NewFlagSet(name, flag.ContinueOnError)
	f.SetOutput(io.Discard)
	return f
}

func usageError() error {
	return &control.Error{Code: "invalid_arguments", Message: "Usage: runway-engine [--home DIR] version|validate|plan|inspect|diagnostics|clearance|apply|state|events|recover|serve|mcp. See engine/README.md for arguments."}
}

func engineHome() string {
	if path := os.Getenv("RUNWAY_HOME"); path != "" {
		return path
	}
	if path := os.Getenv("FLIGHTDECK_HOME"); path != "" {
		return path
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	current := filepath.Join(home, ".runway-engine")
	if _, err := os.Lstat(current); !os.IsNotExist(err) {
		return current
	}
	legacy := filepath.Join(home, ".flightdeck-engine")
	if _, err := os.Lstat(legacy); !os.IsNotExist(err) {
		return legacy
	}
	return current
}

func run(ctx context.Context, args []string) (any, error) {
	global := flags("runway-engine")
	defaultHome := engineHome()
	home := global.String("home", defaultHome, "Owner-only local engine home")
	if err := global.Parse(args); err != nil {
		return nil, usageError()
	}
	args = global.Args()
	if len(args) == 0 {
		return nil, usageError()
	}
	buildIdentity, err := identity()
	if err != nil {
		return nil, err
	}
	if args[0] == "version" {
		if len(args) != 1 {
			return nil, usageError()
		}
		return buildIdentity, nil
	}
	if *home == "" {
		return nil, &control.Error{Code: "home_required", Message: "Specify --home DIR or RUNWAY_HOME."}
	}
	c, err := control.New(*home, buildIdentity)
	if err != nil {
		return nil, err
	}
	switch args[0] {
	case "plan", "validate":
		f := flags(args[0])
		config := f.String("config", "", "Configuration directory")
		mode := f.String("mode", "normal", "normal, destroy or refresh-only")
		vars := f.String("variables", "", "JSON object file")
		if err := f.Parse(args[1:]); err != nil || f.NArg() != 0 || *config == "" {
			return nil, usageError()
		}
		request := control.PlanRequest{ConfigurationDir: *config, Mode: *mode}
		if *vars != "" {
			info, err := os.Stat(*vars)
			if err != nil || !info.Mode().IsRegular() || info.Size() > 1<<20 {
				return nil, &control.Error{Code: "variables_invalid", Message: "Variables must be a JSON object file no larger than 1 MiB."}
			}
			b, err := os.ReadFile(*vars)
			if err != nil || json.Unmarshal(b, &request.Variables) != nil || request.Variables == nil {
				return nil, &control.Error{Code: "variables_invalid", Message: "Variables file could not be read as a JSON object."}
			}
		}
		// Validation runs native planning and retains its sealed evidence. It
		// never grants clearance and cannot execute infrastructure changes.
		return c.Plan(ctx, request)
	case "inspect":
		if len(args) != 2 {
			return nil, usageError()
		}
		return c.Inspect(args[1])
	case "diagnostics":
		if len(args) != 3 || args[2] != "--include-sensitive" {
			return nil, &control.Error{Code: "sensitive_opt_in_required", Message: "Private diagnostics can contain source values. Use diagnostics PLAN_ID --include-sensitive for explicit local disclosure."}
		}
		details, err := c.Diagnostics(args[1])
		return map[string]any{"plan_id": args[1], "private_diagnostics": details}, err
	case "clearance":
		if len(args) < 2 {
			return nil, usageError()
		}
		f := flags("clearance")
		reason := f.String("reason", "", "Operator justification")
		ttl := f.Duration("ttl", 15*time.Minute, "Clearance lifetime")
		if err := f.Parse(args[2:]); err != nil || f.NArg() != 0 {
			return nil, usageError()
		}
		return c.Clear(args[1], *reason, *ttl)
	case "apply":
		if len(args) < 2 {
			return nil, usageError()
		}
		f := flags("apply")
		clear := f.String("clearance", "", "Exact clearance ID")
		if err := f.Parse(args[2:]); err != nil || f.NArg() != 0 {
			return nil, usageError()
		}
		return c.Apply(ctx, args[1], *clear)
	case "state":
		if len(args) != 1 {
			return nil, usageError()
		}
		return c.State()
	case "events":
		f := flags("events")
		after := f.Uint64("after", 0, "Event sequence cursor")
		if err := f.Parse(args[1:]); err != nil || f.NArg() != 0 {
			return nil, usageError()
		}
		return c.Events(*after)
	case "recover":
		f := flags("recover")
		reason := f.String("reason", "", "Operator justification")
		if err := f.Parse(args[1:]); err != nil || f.NArg() != 0 {
			return nil, usageError()
		}
		return c.Recover(*reason)
	case "mcp":
		f := flags("mcp")
		allow := f.Bool("allow-clearance", false, "Permit this process to grant local clearance")
		if err := f.Parse(args[1:]); err != nil || f.NArg() != 0 {
			return nil, usageError()
		}
		return nil, transport.ServeMCP(ctx, c, os.Stdin, os.Stdout, *allow)
	case "serve":
		f := flags("serve")
		listen := f.String("listen", "127.0.0.1:8788", "Numeric loopback address")
		if err := f.Parse(args[1:]); err != nil || f.NArg() != 0 {
			return nil, usageError()
		}
		host, _, err := net.SplitHostPort(*listen)
		if err != nil || net.ParseIP(host) == nil || !net.ParseIP(host).IsLoopback() {
			return nil, &control.Error{Code: "loopback_required", Message: "The development console accepts only a numeric loopback listen address."}
		}
		token, err := c.Token()
		if err != nil {
			return nil, err
		}
		listener, err := net.Listen("tcp", *listen)
		if err != nil {
			return nil, &control.Error{Code: "listen_failed", Message: "The local console address is unavailable."}
		}
		defer listener.Close()
		actual := listener.Addr().String()
		server := &http.Server{Handler: transport.HTTPHandler(c, token, actual, console.Handler()), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 2 * time.Minute, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
		fmt.Fprintf(os.Stderr, "Runway local console: http://%s/#token=%s\n", actual, token)
		go func() {
			<-ctx.Done()
			shutdown, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			_ = server.Shutdown(shutdown)
		}()
		err = server.Serve(listener)
		if errors.Is(err, http.ErrServerClosed) {
			return nil, nil
		}
		return nil, err
	default:
		return nil, usageError()
	}
}
