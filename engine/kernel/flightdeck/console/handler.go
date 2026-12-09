// Copyright (c) 2026 Flightdeck contributors
// SPDX-License-Identifier: MPL-2.0

// Package console serves the local Runway engine console. All operations and
// displayed evidence come from the authenticated engine API.
package console

import (
	"embed"
	"io/fs"
	"net/http"
)

//go:embed index.html app.js model.js appearance.js styles.css
var assets embed.FS

// Handler returns static console assets. The caller must authenticate /api,
// reject unexpected origins and bind the local server to loopback. Credentials
// are never embedded here; the browser keeps its token in sessionStorage.
func Handler() http.Handler {
	root, err := fs.Sub(assets, ".")
	if err != nil {
		panic(err)
	}
	files := http.FileServer(http.FS(root))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		switch r.URL.Path {
		case "/", "/index.html", "/app.js", "/model.js", "/appearance.js", "/styles.css":
			files.ServeHTTP(w, r)
		default:
			http.NotFound(w, r)
		}
	})
}
