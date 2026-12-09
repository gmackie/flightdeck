// SPDX-License-Identifier: MPL-2.0
package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestMCPStartupErrorsUseTheProtocolErrorChannel(t *testing.T) {
	for _, test := range []struct {
		args []string
		want bool
	}{
		{[]string{"mcp"}, true},
		{[]string{"--home", "/private/home", "mcp", "--bad"}, true},
		{[]string{"--home=/private/home", "mcp"}, true},
		{[]string{"--home", "mcp", "plan"}, false},
		{[]string{"plan", "--config", "mcp"}, false},
		{[]string{"--home", "/private/home", "serve"}, false},
	} {
		if got := isMCPInvocation(test.args); got != test.want {
			t.Fatalf("invocation %v selected wrong error channel", test.args)
		}
	}
}

func TestEngineHomePreservesExistingWorkspaces(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("RUNWAY_HOME", "")
	t.Setenv("FLIGHTDECK_HOME", "")

	if got, want := engineHome(), filepath.Join(home, ".runway-engine"); got != want {
		t.Fatalf("new home: got %q, want %q", got, want)
	}
	legacy := filepath.Join(home, ".flightdeck-engine")
	if err := os.Mkdir(legacy, 0o700); err != nil {
		t.Fatal(err)
	}
	if got := engineHome(); got != legacy {
		t.Fatalf("existing default home: got %q, want %q", got, legacy)
	}
	t.Setenv("FLIGHTDECK_HOME", "/legacy-configured")
	if got := engineHome(); got != "/legacy-configured" {
		t.Fatalf("legacy environment home: got %q", got)
	}
	t.Setenv("RUNWAY_HOME", "/new-configured")
	if got := engineHome(); got != "/new-configured" {
		t.Fatalf("explicit Runway home: got %q", got)
	}
}
