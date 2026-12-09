// Copyright (c) 2026 Flightdeck contributors
// SPDX-License-Identifier: MPL-2.0

package console

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestConsoleServesOnlyAssetsWithSecurityHeaders(t *testing.T) {
	h := Handler()
	for _, path := range []string{"/", "/app.js", "/model.js", "/appearance.js", "/styles.css"} {
		r := httptest.NewRecorder()
		h.ServeHTTP(r, httptest.NewRequest(http.MethodGet, path, nil))
		if r.Code != http.StatusOK {
			t.Fatalf("GET %s: %d", path, r.Code)
		}
		if !strings.Contains(r.Header().Get("Content-Security-Policy"), "connect-src 'self'") || r.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("GET %s: missing security headers", path)
		}
	}
	for _, path := range []string{"/handler.go", "/README.md", "/api/state", "/missing"} {
		r := httptest.NewRecorder()
		h.ServeHTTP(r, httptest.NewRequest(http.MethodGet, path, nil))
		if r.Code != http.StatusNotFound {
			t.Fatalf("GET %s must not expose other files: %d", path, r.Code)
		}
	}
	r := httptest.NewRecorder()
	h.ServeHTTP(r, httptest.NewRequest(http.MethodPost, "/", nil))
	if r.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST /: %d", r.Code)
	}
}
