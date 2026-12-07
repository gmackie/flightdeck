// SPDX-License-Identifier: MPL-2.0
package main

import "testing"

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
