// SPDX-License-Identifier: MPL-2.0

// Package transport exposes the same guarded authority to HTTP and MCP.
package transport

import (
	"crypto/subtle"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/opentofu/opentofu/flightdeck/control"
)

func jsonReply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func errorReply(w http.ResponseWriter, err error) {
	e := control.PublicError(err)
	status := http.StatusConflict
	switch e.Code {
	case "plan_not_found":
		status = http.StatusNotFound
	case "unauthorized":
		status = http.StatusUnauthorized
	case "invalid_request", "invalid_plan_id", "reason_required", "invalid_mode", "configuration_required", "invalid_ttl":
		status = http.StatusBadRequest
	}
	jsonReply(w, status, map[string]any{"error": e})
}

func decode(w http.ResponseWriter, r *http.Request, v any) error {
	if r.Header.Get("Content-Type") != "application/json" {
		return &control.Error{Code: "invalid_request", Message: "Content-Type must be application/json."}
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		return &control.Error{Code: "invalid_request", Message: "Request must be a bounded JSON object matching the operation schema."}
	}
	if err := d.Decode(new(any)); err != io.EOF {
		return &control.Error{Code: "invalid_request", Message: "Only one JSON object is allowed."}
	}
	return nil
}

// Exact Host prevents DNS rebinding. A local bearer capability is required on
// every API request. The static shell contains neither token nor state.
func HTTPHandler(c *control.Controller, token, host string, assets http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
		if r.Host != host {
			http.Error(w, "Unexpected host", http.StatusForbidden)
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" && origin != "http://"+host {
			http.Error(w, "Unexpected origin", http.StatusForbidden)
			return
		}
		if !strings.HasPrefix(r.URL.Path, "/api/") {
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			assets.ServeHTTP(w, r)
			return
		}
		auth := r.Header.Get("Authorization")
		if token == "" || !strings.HasPrefix(auth, "Bearer ") || subtle.ConstantTimeCompare([]byte(strings.TrimPrefix(auth, "Bearer ")), []byte(token)) != 1 {
			errorReply(w, &control.Error{Code: "unauthorized", Message: "A valid local engine bearer token is required."})
			return
		}
		var value any
		var err error
		switch {
		case r.Method == "GET" && r.URL.Path == "/api/status":
			value = c.Status()
		case r.Method == "GET" && r.URL.Path == "/api/state":
			value, err = c.State()
		case r.Method == "GET" && r.URL.Path == "/api/plans":
			value, err = c.Plans()
		case r.Method == "GET" && r.URL.Path == "/api/events":
			var after uint64
			if raw := r.URL.Query().Get("after"); raw != "" {
				after, err = strconv.ParseUint(raw, 10, 64)
			}
			if err != nil {
				err = &control.Error{Code: "invalid_request", Message: "Event cursor must be an unsigned integer."}
			} else {
				value, err = c.Events(after)
			}
		case r.Method == "POST" && r.URL.Path == "/api/plans":
			var request control.PlanRequest
			if err = decode(w, r, &request); err == nil {
				value, err = c.Plan(r.Context(), request)
			}
		case r.Method == "POST" && r.URL.Path == "/api/recover":
			var request struct {
				Reason string `json:"reason"`
			}
			if err = decode(w, r, &request); err == nil {
				value, err = c.Recover(request.Reason)
			}
		case strings.HasPrefix(r.URL.Path, "/api/plans/"):
			parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/plans/"), "/")
			if r.Method == "GET" && len(parts) == 1 {
				value, err = c.Inspect(parts[0])
			} else if r.Method == "POST" && len(parts) == 2 && parts[1] == "clearance" {
				var request struct {
					Reason string `json:"reason"`
				}
				if err = decode(w, r, &request); err == nil {
					value, err = c.Clear(parts[0], request.Reason, 15*time.Minute)
				}
			} else if r.Method == "POST" && len(parts) == 2 && parts[1] == "apply" {
				var request struct {
					ClearanceID string `json:"clearance_id"`
				}
				if err = decode(w, r, &request); err == nil {
					value, err = c.Apply(r.Context(), parts[0], request.ClearanceID)
				}
			} else {
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
		default:
			http.NotFound(w, r)
			return
		}
		if err != nil {
			errorReply(w, err)
			return
		}
		jsonReply(w, http.StatusOK, value)
	})
}
