// SPDX-License-Identifier: MPL-2.0

// Package control is the single local authority used by CLI, console and MCP.
// It is a single-host development executor, not a distributed lock service or
// a credential boundary for untrusted provider processes.
package control

import (
	"encoding/json"
	"errors"
	"time"

	"github.com/opentofu/opentofu/flightdeck/core"
)

const PolicyVersion = "builtin-state-only-v1"

type Identity struct {
	Version              string `json:"version"`
	UpstreamCommit       string `json:"upstream_commit"`
	SourceManifestSHA256 string `json:"source_manifest_sha256"`
	ExecutableSHA256     string `json:"executable_sha256"`
}

type StateHead struct {
	SHA256     string `json:"sha256"`
	Lineage    string `json:"lineage"`
	Serial     uint64 `json:"serial"`
	Generation uint64 `json:"generation"`
}

type Clearance struct {
	ID         string    `json:"id"`
	PlanID     string    `json:"plan_id"`
	PlanSHA256 string    `json:"plan_sha256"`
	Reason     string    `json:"reason"`
	ExpiresAt  time.Time `json:"expires_at"`
	Consumed   bool      `json:"consumed"`
}

type Plan struct {
	ID               string            `json:"id"`
	CreatedAt        time.Time         `json:"created_at"`
	ConfigurationDir string            `json:"configuration_dir"`
	Mode             string            `json:"mode"`
	Status           string            `json:"status"`
	CanApply         bool              `json:"can_apply"`
	PlanSHA256       string            `json:"plan_sha256"`
	State            StateHead         `json:"state"`
	Engine           Identity          `json:"engine"`
	Policy           string            `json:"policy"`
	Changes          []core.Change     `json:"changes"`
	Diagnostics      []core.Diagnostic `json:"diagnostics"`
	Clearance        *Clearance        `json:"clearance,omitempty"`
	Message          string            `json:"message,omitempty"`
}

type planRecord struct {
	Plan
	Bytes              []byte `json:"bytes"`
	PrivateDiagnostics []byte `json:"private_diagnostics,omitempty"`
}

type PlanRequest struct {
	ConfigurationDir string                     `json:"configuration_dir"`
	Mode             string                     `json:"mode"`
	Variables        map[string]json.RawMessage `json:"variables,omitempty"`
}

type Event struct {
	Sequence uint64    `json:"sequence"`
	Time     time.Time `json:"time"`
	Type     string    `json:"type"`
	PlanID   string    `json:"plan_id,omitempty"`
	Message  string    `json:"message"`
	Resource string    `json:"resource,omitempty"`
	Action   string    `json:"action,omitempty"`
}

type Error struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *Error) Error() string { return e.Message }

func fault(code, message string) error { return &Error{Code: code, Message: message} }

// PublicError never reflects raw filesystem paths or upstream diagnostics.
// Original core diagnostics can contain evaluated confidential values.
func PublicError(err error) *Error {
	var e *Error
	if errors.As(err, &e) {
		return e
	}
	return &Error{Code: "operation_failed", Message: "Operation stopped. Protected artifacts were retained."}
}

func wrap(code string, err error) error {
	_ = err
	return fault(code, "Operation stopped ("+code+"). Protected artifacts were retained.")
}

type Status struct {
	Engine           Identity `json:"engine"`
	Authority        string   `json:"authority"`
	RecoveryRequired bool     `json:"recovery_required"`
	Support          struct {
		Providers           []string `json:"providers"`
		ResourceTypes       []string `json:"resource_types"`
		ProductionQualified bool     `json:"production_qualified"`
	} `json:"support"`
}
