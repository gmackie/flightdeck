// Copyright (c) 2026 Flightdeck contributors
// SPDX-License-Identifier: MPL-2.0

package core

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	version "github.com/hashicorp/go-version"
	"github.com/hashicorp/hcl/v2"
	"github.com/hashicorp/hcl/v2/hclsyntax"
	"github.com/opentofu/opentofu/internal/addrs"
	"github.com/opentofu/opentofu/internal/configs"
	"github.com/opentofu/opentofu/internal/configs/configload"
	"github.com/opentofu/opentofu/internal/configs/symlib"
	"github.com/opentofu/opentofu/internal/tfdiags"
	"github.com/opentofu/opentofu/internal/tofu"
	"github.com/spf13/afero"
	"github.com/zclconf/go-cty/cty"
	ctyjson "github.com/zclconf/go-cty/cty/json"
)

const maxConfigurationBytes = 4 << 20

type sourceLoader struct {
	root     string
	fs       afero.Fs
	parser   *configs.Parser
	snapshot *configload.Snapshot
	loaded   map[string]map[string][]byte
	bytes    int
	files    int
}

func loadConfiguration(ctx context.Context, root string, rawVars map[string]json.RawMessage) (*configs.Config, *configload.Snapshot, tofu.InputValues, tfdiags.Diagnostics) {
	var diags tfdiags.Diagnostics
	if root == "" {
		return nil, nil, nil, diags.Append(errors.New("configuration root is required"))
	}
	resolved, err := filepath.Abs(root)
	if err == nil {
		resolved, err = filepath.EvalSymlinks(resolved)
	}
	if err != nil {
		return nil, nil, nil, diags.Append(errors.New("cannot read configuration root"))
	}
	values := map[string]cty.Value{}
	total := 0
	if len(rawVars) > 512 {
		return nil, nil, nil, diags.Append(errors.New("too many input variables"))
	}
	for key, raw := range rawVars {
		total += len(raw) + len(key)
		if total > maxConfigurationBytes {
			return nil, nil, nil, diags.Append(errors.New("input variables exceed the engine size limit"))
		}
		var value ctyjson.SimpleJSONValue
		if err := value.UnmarshalJSON(raw); err != nil {
			return nil, nil, nil, diags.Append(errors.New("variable is not valid JSON"))
		}
		values[key] = value.Value
	}
	mem := afero.NewMemMapFs()
	loader := &sourceLoader{
		root:     resolved,
		fs:       mem,
		parser:   configs.NewParser(mem),
		snapshot: &configload.Snapshot{Modules: map[string]*configload.SnapshotModule{}},
		loaded:   map[string]map[string][]byte{},
	}
	module, more := loader.module(resolved, "", "")
	diags = diags.Append(more)
	if diags.HasErrors() {
		return nil, nil, nil, diags
	}
	call := configs.NewStaticModuleCall(addrs.RootModule, hcl.Range{}, func(v *configs.Variable) (cty.Value, hcl.Diagnostics) {
		if value, ok := values[v.Name]; ok {
			return value, nil
		}
		if v.Default != cty.NilVal {
			return v.Default, nil
		}
		return cty.DynamicVal, nil
	}, resolved, "default")
	walker := configs.ModuleWalkerFunc(func(ctx context.Context, req *configs.ModuleRequest) (*configs.Module, *version.Version, hcl.Diagnostics) {
		if ctx.Err() != nil {
			return nil, nil, hclError("Configuration load canceled")
		}
		source, ok := req.SourceAddr.(addrs.ModuleSourceLocal)
		if !ok {
			return nil, nil, hclError("External module packages are not supported by this engine capability set")
		}
		dir := filepath.Join(req.Parent.Module.SourceDir, filepath.FromSlash(source.String()))
		child, childDiags := loader.module(dir, strings.Join(req.Path, "."), source.String())
		return child, nil, childDiags
	}, func(string) ([]*symlib.SymbolFile, hcl.Diagnostics) { return nil, nil })
	config, more := configs.BuildConfig(ctx, module, call, walker)
	diags = diags.Append(more)
	if !diags.HasErrors() {
		diags = diags.Append(validateConfig(config))
	}
	if diags.HasErrors() {
		return nil, nil, nil, diags
	}
	vars := tofu.InputValues{}
	for name := range config.Module.Variables {
		value := cty.NilVal
		if provided, ok := values[name]; ok {
			value = provided
		}
		vars[name] = &tofu.InputValue{Value: value, SourceType: tofu.ValueFromCaller}
	}
	for name := range values {
		if _, ok := config.Module.Variables[name]; !ok {
			diags = diags.Append(errors.New("an input variable is not declared by the root module"))
		}
	}
	return config, loader.snapshot, vars, diags
}

// Files are captured once into a memory filesystem before parsing. The parser,
// planner and saved plan therefore use the same bytes, independent of edits to
// source files after capture. This is a local-owner boundary, not a hostile
// same-UID filesystem sandbox; production execution needs OS isolation too.
func (l *sourceLoader) module(dir, key, source string) (*configs.Module, hcl.Diagnostics) {
	if len(l.snapshot.Modules) >= 64 {
		return nil, hclError("Configuration exceeds the module limit")
	}
	resolved, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return nil, hclError("Cannot read a local module")
	}
	rel, err := filepath.Rel(l.root, resolved)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return nil, hclError("Local modules must remain inside the configuration root")
	}
	// Keep the module's lexical path so a sealed snapshot can resolve its local
	// source addresses identically. Symlinked module paths are denied outright.
	if filepath.Clean(dir) != resolved {
		return nil, hclError("Symlinked module directories are unsupported")
	}
	files, exists := l.loaded[resolved]
	if !exists {
		files = map[string][]byte{}
		entries, err := os.ReadDir(resolved)
		if err != nil {
			return nil, hclError("Cannot read a module directory")
		}
		if err := l.fs.MkdirAll(resolved, 0700); err != nil {
			return nil, hclError("Cannot capture module directory")
		}
		for _, entry := range entries {
			name := entry.Name()
			if configs.IsIgnoredFile(name) {
				continue
			}
			if strings.HasSuffix(name, ".tf.json") || strings.HasSuffix(name, ".tofu.json") {
				return nil, hclError("JSON configuration is outside this engine capability set; use native HCL")
			}
			if !strings.HasSuffix(name, ".tf") && !strings.HasSuffix(name, ".tofu") {
				continue
			}
			if !entry.Type().IsRegular() {
				return nil, hclError("Configuration files must be regular files without symlinks")
			}
			f, err := os.Open(filepath.Join(resolved, name))
			if err != nil {
				return nil, hclError("Cannot capture a configuration file")
			}
			raw, readErr := io.ReadAll(io.LimitReader(f, maxConfigurationBytes+1))
			closeErr := f.Close()
			if readErr != nil || closeErr != nil {
				return nil, hclError("Cannot capture a configuration file")
			}
			l.bytes += len(raw)
			l.files++
			if l.bytes > maxConfigurationBytes || l.files > 512 {
				return nil, hclError("Configuration exceeds the source size limit")
			}
			if diags := validateSource(raw, filepath.Join(resolved, name)); diags.HasErrors() {
				return nil, diags
			}
			files[name] = raw
			if err := afero.WriteFile(l.fs, filepath.Join(resolved, name), raw, 0600); err != nil {
				return nil, hclError("Cannot capture configuration bytes")
			}
		}
		l.loaded[resolved] = files
	}
	module, diags := l.parser.LoadConfigDir(resolved)
	if diags.HasErrors() || module == nil {
		return nil, diags
	}
	diags = append(diags, validateModule(module)...)
	if diags.HasErrors() {
		return nil, diags
	}
	l.snapshot.Modules[key] = &configload.SnapshotModule{Dir: resolved, Files: files, SourceAddr: source}
	return module, diags
}

func validateSource(raw []byte, name string) hcl.Diagnostics {
	file, diags := hclsyntax.ParseConfig(raw, name, hcl.InitialPos)
	if diags.HasErrors() {
		return diags
	}
	blocked := map[string]bool{
		"file": true, "filebase64": true, "filemd5": true, "filesha1": true,
		"filesha256": true, "filesha512": true, "filebase64sha256": true,
		"filebase64sha512": true, "fileexists": true, "fileset": true,
		"templatefile": true, "templatestring": true, "pathexpand": true, "abspath": true,
	}
	return append(diags, hclsyntax.VisitAll(file.Body.(*hclsyntax.Body), func(node hclsyntax.Node) hcl.Diagnostics {
		switch node := node.(type) {
		case *hclsyntax.FunctionCallExpr:
			// OpenTofu registers core:: aliases for builtin functions. Dynamic
			// templates also receive the full function table, so templatestring
			// is denied rather than pretending its runtime input was inspected.
			name := strings.TrimPrefix(node.Name, "core::")
			if blocked[name] {
				return hclError("Host filesystem and dynamic template functions are outside the sealed configuration boundary")
			}
		case *hclsyntax.ScopeTraversalExpr:
			if node.Traversal.RootName() == "path" {
				if len(node.Traversal) < 2 {
					return hclError("The path object must select a sealed module path")
				}
				attr, ok := node.Traversal[1].(hcl.TraverseAttr)
				if !ok || (attr.Name != "root" && attr.Name != "module") {
					return hclError("Host working directory access is outside the sealed configuration boundary")
				}
			}
		}
		return nil
	})...)
}

func validateModule(mod *configs.Module) hcl.Diagnostics {
	var diags hcl.Diagnostics
	if mod.Backend != nil || mod.CloudConfig != nil || mod.Encryption != nil {
		diags = append(diags, hclError("Backend, cloud and encryption blocks are managed by Flightdeck and are unsupported in candidate configuration")...)
	}
	if len(mod.DataResources) != 0 || len(mod.EphemeralResources) != 0 || len(mod.Import) != 0 || len(mod.Removed) != 0 || len(mod.SymbolCalls) != 0 {
		diags = append(diags, hclError("Data sources, ephemeral resources, import, removed and symbols blocks are outside this engine capability set")...)
	}
	if len(mod.ProviderConfigs) != 0 || len(mod.ProviderMetas) != 0 {
		diags = append(diags, hclError("Provider configuration and aliases require a qualified external provider host")...)
	}
	if mod.ProviderRequirements != nil {
		for _, provider := range mod.ProviderRequirements.RequiredProviders {
			if provider.Type != builtinProvider {
				diags = append(diags, hclError("Only the builtin terraform provider is supported")...)
			}
		}
	}
	for _, variable := range mod.Variables {
		if variable.Ephemeral {
			diags = append(diags, hclError("Ephemeral variables require an execution-time secret binding and are unsupported")...)
		}
	}
	for _, resource := range mod.ManagedResources {
		if resource.Type != "terraform_data" {
			diags = append(diags, hclError("Only terraform_data managed resources are supported")...)
		}
		if resource.Managed != nil && (len(resource.Managed.Provisioners) != 0 || resource.Managed.Connection != nil || resource.Managed.Destroy != nil) {
			diags = append(diags, hclError("Provisioners, connections and lifecycle.destroy are outside this engine capability set")...)
		}
	}
	return diags
}

func validateConfig(config *configs.Config) hcl.Diagnostics {
	var diags hcl.Diagnostics
	if config == nil {
		return hclError("Configuration is missing")
	}
	for _, module := range config.AllModules() {
		diags = append(diags, validateModule(module.Module)...)
		if module != config {
			if _, ok := module.SourceAddr.(addrs.ModuleSourceLocal); !ok {
				diags = append(diags, hclError("Only sealed local modules are supported")...)
			}
		}
		for _, resource := range module.Module.ManagedResources {
			if resource.Provider != builtinProvider {
				diags = append(diags, hclError("Resource provider is outside this engine capability set")...)
			}
		}
	}
	return diags
}

func validateSnapshot(snapshot *configload.Snapshot) error {
	if snapshot == nil || snapshot.Modules[""] == nil || len(snapshot.Modules) > 64 {
		return errors.New("invalid or oversized configuration snapshot")
	}
	bytes := 0
	files := 0
	for _, mod := range snapshot.Modules {
		if mod == nil {
			return errors.New("invalid snapshot module")
		}
		for name, raw := range mod.Files {
			bytes += len(raw)
			files++
			if bytes > maxConfigurationBytes || files > 512 || filepath.Base(name) != name || (!strings.HasSuffix(name, ".tf") && !strings.HasSuffix(name, ".tofu")) {
				return errors.New("saved configuration violates source bounds")
			}
			if validateSource(raw, name).HasErrors() {
				return errors.New("saved configuration requests unsupported source capabilities")
			}
		}
	}
	loader := configload.NewLoaderFromSnapshot(snapshot)
	for _, mod := range snapshot.Modules {
		parsed, diags := loader.LoadConfigDir(mod.Dir)
		if diags.HasErrors() || parsed == nil || validateModule(parsed).HasErrors() {
			return errors.New("saved configuration requests unsupported module capabilities")
		}
	}
	return nil
}

func hclError(summary string) hcl.Diagnostics {
	return hcl.Diagnostics{&hcl.Diagnostic{Severity: hcl.DiagError, Summary: summary}}
}

// PrivateDiagnostics returns diagnostic source text for the protected artifact
// store. This must not be included in UI/MCP events or normal command output.
func PrivateDiagnostics(diags []Diagnostic) []byte {
	var out strings.Builder
	for _, diag := range diags {
		fmt.Fprintf(&out, "%s: %s\n", diag.Severity, diag.Detail)
	}
	return []byte(out.String())
}
