// SPDX-License-Identifier: MPL-2.0
package control

import (
	"context"
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/opentofu/opentofu/flightdeck/core"
)

type Controller struct {
	home     string
	key      []byte
	identity Identity
	now      func() time.Time
	eventMu  sync.Mutex
}
type runMarker struct {
	PlanID    string    `json:"plan_id"`
	Base      StateHead `json:"base"`
	Engine    Identity  `json:"engine"`
	Policy    string    `json:"policy"`
	StartedAt time.Time `json:"started_at"`
}

func New(home string, identity Identity) (*Controller, error) {
	abs, err := filepath.Abs(home)
	if err != nil {
		return nil, wrap("home_invalid", err)
	}
	if err = privateDir(abs); err != nil {
		return nil, err
	}
	real, err := filepath.EvalSymlinks(abs)
	if err != nil || real != abs {
		return nil, fault("unsafe_home", "Use a canonical engine home without symlink components.")
	}
	c := &Controller{home: abs, identity: identity, now: func() time.Time { return time.Now().UTC() }}
	l, err := c.lock()
	if err != nil {
		return nil, err
	}
	defer unlock(l)
	keyPath := filepath.Join(abs, "key")
	c.key, err = readPrivate(keyPath)
	if errors.Is(err, os.ErrNotExist) {
		entries, e := os.ReadDir(abs)
		if e != nil {
			return nil, e
		}
		for _, entry := range entries {
			if entry.Name() != "authority.lock" {
				return nil, fault("key_missing", "The original encryption key is missing. Restore the complete home; a new key cannot recover existing artifacts.")
			}
		}
		c.key = make([]byte, 32)
		if _, err = rand.Read(c.key); err != nil {
			return nil, err
		}
		if err = atomicFile(keyPath, c.key); err != nil {
			return nil, wrap("key_write", err)
		}
	} else if err != nil {
		return nil, wrap("key_read", err)
	}
	if len(c.key) != 32 {
		return nil, fault("key_invalid", "The engine encryption key must contain exactly 32 bytes.")
	}
	for _, dir := range []string{"plans", "state", "recovery"} {
		if err = privateDir(filepath.Join(abs, dir)); err != nil {
			return nil, err
		}
	}
	if _, err = os.Lstat(filepath.Join(abs, "state", "head.sealed")); errors.Is(err, os.ErrNotExist) {
		// Missing head after initialization is corruption, not an empty workspace.
		// Never silently mint a new lineage over retained state or plan artifacts.
		for _, dir := range []string{"state", "plans", "recovery"} {
			entries, e := os.ReadDir(filepath.Join(abs, dir))
			if e != nil {
				return nil, e
			}
			if len(entries) != 0 {
				return nil, fault("state_head_missing", "The authoritative state head is missing. Restore the complete home; existing artifacts were preserved.")
			}
		}
		if c.recoveryRequired() {
			return nil, fault("state_head_missing", "An interrupted run exists without a state head. Restore the complete home.")
		}
		lineage, e := randomID()
		if e != nil {
			return nil, e
		}
		state, e := core.NewState(lineage)
		if e != nil {
			return nil, wrap("state_initialize", e)
		}
		h := StateHead{SHA256: digest(state), Lineage: lineage}
		if e = c.seal(filepath.Join(abs, "state", h.SHA256+".sealed"), state); e != nil {
			return nil, e
		}
		if e = c.seal(filepath.Join(abs, "state", "head.sealed"), h); e != nil {
			return nil, e
		}
	} else if err != nil {
		return nil, wrap("state_initialize", err)
	}
	if _, _, err = c.head(); err != nil {
		return nil, err
	}
	return c, nil
}

func (c *Controller) Identity() Identity { return c.identity }
func (c *Controller) recoveryRequired() bool {
	_, err := os.Lstat(filepath.Join(c.home, "inflight.sealed"))
	return !errors.Is(err, os.ErrNotExist)
}
func (c *Controller) Status() Status {
	s := Status{Engine: c.identity, Authority: "local-single-host", RecoveryRequired: c.recoveryRequired()}
	s.Support.Providers = []string{"terraform.io/builtin/terraform"}
	s.Support.ResourceTypes = []string{"terraform_data"}
	return s
}
func (c *Controller) State() (StateHead, error) { h, _, err := c.head(); return h, err }
func (c *Controller) requireIdle() error {
	if c.recoveryRequired() {
		return fault("recovery_required", "An interrupted apply requires checkpoint recovery before another plan or apply can run.")
	}
	return nil
}

func (c *Controller) Plan(ctx context.Context, request PlanRequest) (Plan, error) {
	l, err := c.lock()
	if err != nil {
		return Plan{}, err
	}
	defer unlock(l)
	if err = c.requireIdle(); err != nil {
		return Plan{}, err
	}
	entries, err := os.ReadDir(filepath.Join(c.home, "plans"))
	if err != nil {
		return Plan{}, wrap("plan_inventory", err)
	}
	if len(entries) >= 10000 {
		return Plan{}, fault("plan_inventory_limit", "Archive the complete local workspace before creating a fresh home; the 10,000-plan limit was reached.")
	}
	if request.Mode == "" {
		request.Mode = "normal"
	}
	if request.Mode != "normal" && request.Mode != "destroy" && request.Mode != "refresh-only" {
		return Plan{}, fault("invalid_mode", "Mode must be normal, destroy or refresh-only.")
	}
	if request.ConfigurationDir == "" {
		return Plan{}, fault("configuration_required", "A configuration directory is required.")
	}
	dir, err := filepath.Abs(request.ConfigurationDir)
	if err != nil {
		return Plan{}, wrap("configuration_invalid", err)
	}
	dir, err = filepath.EvalSymlinks(dir)
	if err != nil {
		return Plan{}, wrap("configuration_invalid", err)
	}
	h, prior, err := c.head()
	if err != nil {
		return Plan{}, err
	}
	id, err := randomID()
	if err != nil {
		return Plan{}, err
	}
	if err = c.emit(Event{Type: "plan.started", PlanID: id, Message: "Native planning started"}); err != nil {
		return Plan{}, err
	}
	var eventErr error
	var eventMu sync.Mutex
	sink := func(e core.Event) {
		if e2 := c.emit(Event{Type: e.Type, PlanID: id, Message: e.Status, Resource: e.Address, Action: e.Action}); e2 != nil {
			eventMu.Lock()
			eventErr = e2
			eventMu.Unlock()
		}
	}
	result, coreErr := core.Plan(ctx, core.PlanRequest{ConfigurationDir: dir, PriorState: prior, Variables: request.Variables, Mode: request.Mode, EventSink: sink})
	if coreErr != nil {
		result.Plan = nil
		result.CanApply = false
		result.Diagnostics = append(result.Diagnostics, core.Diagnostic{Severity: "error", Summary: "Native planning could not complete. Inspect protected diagnostics.", Detail: coreErr.Error()})
	}
	eventMu.Lock()
	err = eventErr
	eventMu.Unlock()
	if err != nil {
		return Plan{}, wrap("event_persistence", err)
	}
	r := planRecord{Plan: Plan{
		ID: id, CreatedAt: c.now(), ConfigurationDir: dir, Mode: request.Mode,
		Status: "planned", CanApply: result.CanApply, PlanSHA256: digest(result.Plan),
		State: h, Engine: c.identity, Policy: PolicyVersion, Changes: result.Changes, Diagnostics: result.Diagnostics,
	}, Bytes: result.Plan, PrivateDiagnostics: core.PrivateDiagnostics(result.Diagnostics)}
	if r.Changes == nil {
		r.Changes = []core.Change{}
	}
	if r.Diagnostics == nil {
		r.Diagnostics = []core.Diagnostic{}
	}
	if !r.CanApply {
		r.Status = "blocked"
		r.Message = "Validation or capability checks blocked this plan."
	}
	if err = c.writePlan(r); err != nil {
		return Plan{}, wrap("plan_persistence", err)
	}
	if err = c.emit(Event{Type: "plan." + r.Status, PlanID: id, Message: "Native planning completed"}); err != nil {
		return Plan{}, err
	}
	return r.Plan, nil
}

func (c *Controller) Inspect(id string) (Plan, error) { r, err := c.readPlan(id); return r.Plan, err }

// Diagnostics is intentionally absent from HTTP and MCP. Only explicit local
// CLI disclosure returns private source details, which may contain secrets.
func (c *Controller) Diagnostics(id string) (string, error) {
	r, err := c.readPlan(id)
	return string(r.PrivateDiagnostics), err
}
func (c *Controller) Plans() ([]Plan, error) {
	entries, err := os.ReadDir(filepath.Join(c.home, "plans"))
	if err != nil {
		return nil, wrap("plan_list", err)
	}
	if len(entries) > 10000 {
		return nil, fault("plan_inventory_limit", "The local plan inventory exceeds its supported limit.")
	}
	result := make([]Plan, 0, len(entries))
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".sealed") {
			continue
		}
		r, err := c.readPlan(strings.TrimSuffix(e.Name(), ".sealed"))
		if err != nil {
			return nil, err
		}
		result = append(result, r.Plan)
	}
	sort.Slice(result, func(i, j int) bool { return result[i].CreatedAt.After(result[j].CreatedAt) })
	return result, nil
}
func validReason(reason string) bool {
	return len(strings.TrimSpace(reason)) >= 3 && len(reason) <= 1000
}

func (c *Controller) Clear(id, reason string, ttl time.Duration) (Clearance, error) {
	l, err := c.lock()
	if err != nil {
		return Clearance{}, err
	}
	defer unlock(l)
	if err = c.requireIdle(); err != nil {
		return Clearance{}, err
	}
	if !validReason(reason) {
		return Clearance{}, fault("reason_required", "A clearance reason of 3–1,000 characters is required.")
	}
	if ttl < time.Minute || ttl > time.Hour {
		return Clearance{}, fault("invalid_ttl", "Clearance lifetime must be between one minute and one hour.")
	}
	r, err := c.readPlan(id)
	if err != nil {
		return Clearance{}, err
	}
	if err = c.checkPlan(r); err != nil {
		return Clearance{}, err
	}
	clearID, err := randomID()
	if err != nil {
		return Clearance{}, err
	}
	clear := Clearance{ID: clearID, PlanID: id, PlanSHA256: r.PlanSHA256, Reason: reason, ExpiresAt: c.now().Add(ttl)}
	r.Clearance = &clear
	r.Status = "cleared"
	if err = c.writePlan(r); err != nil {
		return Clearance{}, wrap("clearance_persistence", err)
	}
	if err = c.emit(Event{Type: "clearance.granted", PlanID: id, Message: "Local operator clearance bound to exact plan and state"}); err != nil {
		return Clearance{}, err
	}
	return clear, nil
}
func (c *Controller) checkPlan(r planRecord) error {
	if !r.CanApply || (r.Status != "planned" && r.Status != "cleared") {
		return fault("plan_not_executable", "This plan is blocked or already consumed; create a fresh plan.")
	}
	if r.Policy != PolicyVersion || r.Engine != c.identity {
		return fault("engine_changed", "The engine build or capability policy changed; create a fresh plan.")
	}
	h, _, err := c.head()
	if err != nil {
		return err
	}
	if !sameHead(r.State, h) {
		return fault("stale_plan", "The state lineage, serial, generation or digest changed; create a fresh plan and clearance.")
	}
	return nil
}

func (c *Controller) Apply(ctx context.Context, id, clearanceID string) (Plan, error) {
	l, err := c.lock()
	if err != nil {
		return Plan{}, err
	}
	defer unlock(l)
	if err = c.requireIdle(); err != nil {
		return Plan{}, err
	}
	r, err := c.readPlan(id)
	if err != nil {
		return Plan{}, err
	}
	if err = c.checkPlan(r); err != nil {
		return Plan{}, err
	}
	if r.Clearance == nil || r.Clearance.ID != clearanceID || r.Clearance.Consumed || r.Clearance.PlanID != id || r.Clearance.PlanSHA256 != r.PlanSHA256 || !c.now().Before(r.Clearance.ExpiresAt) {
		return Plan{}, fault("clearance_invalid", "Apply requires this exact plan's current, unexpired, unused clearance.")
	}
	_, prior, err := c.head()
	if err != nil {
		return Plan{}, err
	}
	marker := runMarker{PlanID: id, Base: r.State, Engine: c.identity, Policy: PolicyVersion, StartedAt: c.now()}
	if err = c.seal(filepath.Join(c.home, "recovery", id+".sealed"), prior); err != nil {
		return Plan{}, wrap("checkpoint_persistence", err)
	}
	if err = c.seal(filepath.Join(c.home, "inflight.sealed"), marker); err != nil {
		return Plan{}, wrap("run_persistence", err)
	}
	r.Clearance.Consumed = true
	r.Status = "applying"
	if err = c.writePlan(r); err != nil {
		return Plan{}, wrap("run_persistence", err)
	}
	if err = c.emit(Event{Type: "apply.started", PlanID: id, Message: "Clearance consumed; native apply started"}); err != nil {
		return Plan{}, err
	}
	var sinkErr error
	var sinkMu sync.Mutex
	checkpoint := func(b []byte) error {
		sinkMu.Lock()
		defer sinkMu.Unlock()
		// Always try to preserve state even when the event journal has failed.
		if err := c.seal(filepath.Join(c.home, "recovery", id+".sealed"), b); err != nil {
			return wrap("checkpoint_persistence", err)
		}
		return sinkErr
	}
	sink := func(e core.Event) {
		if err := c.emit(Event{Type: e.Type, PlanID: id, Message: e.Status, Resource: e.Address, Action: e.Action}); err != nil {
			sinkMu.Lock()
			sinkErr = err
			sinkMu.Unlock()
		}
	}
	result, applyErr := core.ApplyWithOptions(ctx, r.Bytes, core.ApplyOptions{EventSink: sink, Checkpoint: checkpoint})
	r.Diagnostics = result.Diagnostics
	if applyErr != nil {
		r.Diagnostics = append(r.Diagnostics, core.Diagnostic{Severity: "error", Summary: "Native apply could not complete. Inspect protected diagnostics.", Detail: applyErr.Error()})
	}
	r.PrivateDiagnostics = core.PrivateDiagnostics(r.Diagnostics)
	if err = preserveResult(result.State, checkpoint, func() error {
		if err := c.writePlan(r); err != nil {
			return wrap("diagnostic_persistence", err)
		}
		return nil
	}); err != nil {
		return r.Plan, err
	}
	if len(result.State) == 0 {
		return r.Plan, fault("recovery_required", "Apply returned no final state. The persisted checkpoint must be recovered.")
	}
	meta, err := core.InspectState(result.State)
	if err != nil {
		return r.Plan, wrap("state_invalid", err)
	}
	if _, err = c.commitState(r.State, result.State, meta.Lineage, meta.Serial); err != nil {
		return r.Plan, err
	}
	if r.Diagnostics == nil {
		r.Diagnostics = []core.Diagnostic{}
	}
	r.Status = "applied"
	r.Message = "Saved native plan applied; state persisted and read back."
	if applyErr != nil || result.Partial {
		r.Status = "failed"
		r.Message = "Apply stopped with partial state preserved. Create a fresh plan to reconcile."
	}
	r.CanApply = false
	if err = c.writePlan(r); err != nil {
		return r.Plan, wrap("run_persistence", err)
	}
	if err = c.emit(Event{Type: "apply." + r.Status, PlanID: id, Message: r.Message}); err != nil {
		return r.Plan, err
	}
	if err = c.removeMarker(); err != nil {
		return r.Plan, wrap("recovery_required", err)
	}
	return r.Plan, nil
}

// The final native state can contain outputs/check results added after the last
// resource checkpoint. An unrelated metadata failure must not discard it.
// Both persistence attempts run; either failure leaves the in-flight hold.
func preserveResult(state []byte, checkpoint func([]byte) error, diagnostics func() error) error {
	var stateErr error
	if len(state) > 0 {
		stateErr = checkpoint(state)
	}
	diagnosticErr := diagnostics()
	if stateErr != nil {
		return stateErr
	}
	return diagnosticErr
}

// Recover commits the latest durable checkpoint of an interrupted state-only
// run and invalidates its clearance. It neither retries external effects nor
// asserts that a remote provider was fenced. External providers are unsupported.
func (c *Controller) Recover(reason string) (Plan, error) {
	l, err := c.lock()
	if err != nil {
		return Plan{}, err
	}
	defer unlock(l)
	if !validReason(reason) {
		return Plan{}, fault("reason_required", "A recovery reason of 3–1,000 characters is required.")
	}
	if !c.recoveryRequired() {
		return Plan{}, fault("no_recovery", "There is no interrupted apply to recover.")
	}
	var marker runMarker
	if err = c.open(filepath.Join(c.home, "inflight.sealed"), &marker); err != nil {
		return Plan{}, wrap("recovery_marker_invalid", err)
	}
	if marker.Policy != PolicyVersion || marker.Engine != c.identity {
		return Plan{}, fault("recovery_engine_mismatch", "Recover with the original engine build and capability policy.")
	}
	r, err := c.readPlan(marker.PlanID)
	if err != nil {
		return Plan{}, err
	}
	var state []byte
	if err = c.open(filepath.Join(c.home, "recovery", marker.PlanID+".sealed"), &state); err != nil {
		return Plan{}, wrap("recovery_checkpoint_invalid", err)
	}
	meta, err := core.InspectState(state)
	if err != nil {
		return Plan{}, wrap("recovery_state_invalid", err)
	}
	h, _, err := c.head()
	if err != nil {
		return Plan{}, err
	}
	if !sameHead(h, marker.Base) && !(h.SHA256 == digest(state) && h.Lineage == marker.Base.Lineage && h.Generation == marker.Base.Generation+1) {
		return Plan{}, fault("recovery_conflict", "State changed outside this interrupted run; automatic local recovery is unsafe.")
	}
	if sameHead(h, marker.Base) {
		if _, err = c.commitState(h, state, meta.Lineage, meta.Serial); err != nil {
			return Plan{}, err
		}
	}
	r.Status = "recovered"
	r.CanApply = false
	r.Message = "Latest durable checkpoint committed; a fresh plan and clearance are required."
	if r.Clearance != nil {
		r.Clearance.Consumed = true
	}
	if err = c.writePlan(r); err != nil {
		return Plan{}, err
	}
	if err = c.seal(filepath.Join(c.home, "recovery", marker.PlanID+"-receipt.sealed"), map[string]any{"reason": reason, "recovered_at": c.now(), "checkpoint_sha256": digest(state), "engine": c.identity}); err != nil {
		return Plan{}, err
	}
	if err = c.emit(Event{Type: "apply.recovered", PlanID: r.ID, Message: r.Message}); err != nil {
		return Plan{}, err
	}
	if err = c.removeMarker(); err != nil {
		return Plan{}, err
	}
	return r.Plan, nil
}

// A local bearer capability, not a remote identity or multiuser authorization
// system. Never expose this development service to a customer network.
func (c *Controller) Token() (string, error) {
	l, err := c.lock()
	if err != nil {
		return "", err
	}
	defer unlock(l)
	p := filepath.Join(c.home, "api-token.sealed")
	var token string
	if err = c.open(p, &token); err == nil {
		return token, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	token, err = randomID()
	if err != nil {
		return "", err
	}
	return token, c.seal(p, token)
}
