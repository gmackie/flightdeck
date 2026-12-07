// Copyright (c) 2026 Flightdeck contributors
// SPDX-License-Identifier: MPL-2.0

// Package core embeds the pinned OpenTofu evaluator, planner and apply graph.
// It does not invoke the tofu command. The initial capability boundary is the
// in-process terraform_data provider: no external provider or backend is loaded.
// This package is not an authorization service or an OS security sandbox.
package core

import "encoding/json"

const (
	BackendType   = "flightdeck-local-v1"
	MaxPlanBytes  = 32 << 20
	MaxStateBytes = 32 << 20
)

type PlanRequest struct {
	ConfigurationDir string
	PriorState       []byte
	Variables        map[string]json.RawMessage
	Mode             string
	EventSink        EventSink
}

// Plan bytes, state bytes and diagnostic details contain secrets and must go
// only to the caller's protected artifact store, never a shared event stream.
type PlanResult struct {
	Plan               []byte        `json:"-"`
	Changes            []Change      `json:"changes"`
	Diagnostics        []Diagnostic  `json:"diagnostics"`
	CanApply           bool          `json:"can_apply"`
	PriorStateMetadata StateMetadata `json:"prior_state"`
}

type ApplyResult struct {
	State       []byte       `json:"-"`
	Diagnostics []Diagnostic `json:"diagnostics"`
	Partial     bool         `json:"partial"`
}

type ApplyOptions struct {
	EventSink EventSink
	// Checkpoint is called serially with a complete statefile after each
	// upstream state mutation. A failed checkpoint halts the graph. Checkpoints
	// all use the next serial; they are recovery artifacts, not committed state.
	Checkpoint func([]byte) error
}

type Change struct {
	Address         string   `json:"address"`
	PreviousAddress string   `json:"previous_address,omitempty"`
	Provider        string   `json:"provider"`
	Actions         []string `json:"actions"`
}

type Diagnostic struct {
	Severity string `json:"severity"`
	Summary  string `json:"summary"`
	// Even an upstream diagnostic summary can contain a sensitive value.
	// Detail preserves the original summary and detail for private diagnostics.
	Detail string `json:"-"`
}

type StateMetadata struct {
	Lineage   string   `json:"lineage"`
	Serial    uint64   `json:"serial"`
	Resources int      `json:"resources"`
	Outputs   []string `json:"outputs"`
}

type Event struct {
	Type    string `json:"type"`
	Address string `json:"address,omitempty"`
	Action  string `json:"action,omitempty"`
	Status  string `json:"status,omitempty"`
}

// Events contain addresses and statuses, never resource values. Resource keys
// can themselves be sensitive; callers must apply their evidence access policy.
// The callback is serialized, must not panic, and must not call back into core.
type EventSink func(Event)
