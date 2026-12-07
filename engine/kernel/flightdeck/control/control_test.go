// SPDX-License-Identifier: MPL-2.0
package control

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/opentofu/opentofu/flightdeck/core"
)

func newTestController(t *testing.T) *Controller {
	t.Helper()
	c, err := New(filepath.Join(t.TempDir(), "home"), Identity{Version: "test", UpstreamCommit: "pinned", SourceManifestSHA256: "test-build"})
	if err != nil {
		t.Fatal(err)
	}
	return c
}
func configuration(t *testing.T, input string) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "main.tf"), []byte(input), 0600); err != nil {
		t.Fatal(err)
	}
	return dir
}
func makePlan(t *testing.T, c *Controller, dir string) Plan {
	t.Helper()
	p, err := c.Plan(context.Background(), PlanRequest{ConfigurationDir: dir})
	if err != nil {
		t.Fatal(err)
	}
	if !p.CanApply {
		t.Fatalf("valid fixture was blocked: %+v", p.Diagnostics)
	}
	return p
}
func expectCode(t *testing.T, err error, code string) {
	t.Helper()
	var e *Error
	if !errors.As(err, &e) || e.Code != code {
		t.Fatalf("want %s, got %v", code, err)
	}
}

const fixture = `resource "terraform_data" "service" {
  input = "FIRST-SENSITIVE-VALUE"
}
`

func TestExactClearanceStateAndSavedSource(t *testing.T) {
	c := newTestController(t)
	dir := configuration(t, fixture)
	p := makePlan(t, c, dir)
	stale := makePlan(t, c, dir)
	_, err := c.Apply(context.Background(), p.ID, "")
	expectCode(t, err, "clearance_invalid")
	clear, err := c.Clear(p.ID, "reviewed exact plan", 15*time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	// Saved plan configuration must win even if the original checkout changes.
	if err = os.WriteFile(filepath.Join(dir, "main.tf"), []byte(strings.ReplaceAll(fixture, "FIRST-SENSITIVE-VALUE", "SECOND-SENSITIVE-VALUE")), 0600); err != nil {
		t.Fatal(err)
	}
	applied, err := c.Apply(context.Background(), p.ID, clear.ID)
	if err != nil || applied.Status != "applied" {
		t.Fatalf("apply: %+v %v", applied, err)
	}
	head, state, err := c.head()
	if err != nil || head.Generation != 1 || head.Serial != 1 {
		t.Fatalf("head %+v %v", head, err)
	}
	if !bytes.Contains(state, []byte("FIRST-SENSITIVE-VALUE")) || bytes.Contains(state, []byte("SECOND-SENSITIVE-VALUE")) {
		t.Fatal("apply did not use sealed source")
	}
	_, err = c.Clear(stale.ID, "stale review", 15*time.Minute)
	expectCode(t, err, "stale_plan")
	_, err = c.Apply(context.Background(), p.ID, clear.ID)
	expectCode(t, err, "plan_not_executable")
	if c.recoveryRequired() {
		t.Fatal("successful apply left recovery hold")
	}
	events, err := c.Events(0)
	if err != nil || len(events) == 0 {
		t.Fatalf("events %v", err)
	}
	public, _ := json.Marshal([]any{p, applied, events})
	if bytes.Contains(public, []byte("SENSITIVE-VALUE")) {
		t.Fatal("values leaked through public contract")
	}
	for _, e := range events {
		if e.Sequence == 0 {
			t.Fatal("event sequence absent")
		}
	}
}

func TestClearanceExpiryReplacementAndBuildBinding(t *testing.T) {
	c := newTestController(t)
	p := makePlan(t, c, configuration(t, fixture))
	first, err := c.Clear(p.ID, "first review", 15*time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	second, err := c.Clear(p.ID, "revised review", 15*time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	_, err = c.Apply(context.Background(), p.ID, first.ID)
	expectCode(t, err, "clearance_invalid")
	c.now = func() time.Time { return second.ExpiresAt }
	_, err = c.Apply(context.Background(), p.ID, second.ID)
	expectCode(t, err, "clearance_invalid")
	c.identity.SourceManifestSHA256 = "different-build"
	_, err = c.Clear(p.ID, "new build review", time.Minute)
	expectCode(t, err, "engine_changed")
	h, err := c.State()
	if err != nil || h.Generation != 0 {
		t.Fatal("denial mutated state")
	}
}

func TestAuthenticatedArtifactTamperingAndSubstitution(t *testing.T) {
	c := newTestController(t)
	p := makePlan(t, c, configuration(t, fixture))
	q := makePlan(t, c, configuration(t, fixture))
	path, _ := c.planPath(p.ID)
	other, _ := c.planPath(q.ID)
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(b, []byte("SENSITIVE-VALUE")) {
		t.Fatal("plan file is plaintext")
	}
	if err := os.WriteFile(other, b, 0600); err != nil {
		t.Fatal(err)
	}
	_, err = c.Inspect(q.ID)
	expectCode(t, err, "plan_integrity")
	b[len(b)-1] ^= 1
	if err := os.WriteFile(path, b, 0600); err != nil {
		t.Fatal(err)
	}
	_, err = c.Inspect(p.ID)
	expectCode(t, err, "plan_integrity")
	_, err = c.Inspect("../../key")
	expectCode(t, err, "invalid_plan_id")
}

func TestInterruptedRunRecoveryCommitsCheckpointAndRequiresNewPlan(t *testing.T) {
	c := newTestController(t)
	dir := configuration(t, fixture)
	p := makePlan(t, c, dir)
	clear, err := c.Clear(p.ID, "reviewed before interruption", 15*time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	r, err := c.readPlan(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	// Simulate the exact persisted boundary after native apply returned state
	// and checkpointed, but before the authoritative pointer was committed.
	native, err := core.Apply(context.Background(), r.Bytes, nil)
	if err != nil || native.Partial {
		t.Fatalf("fixture apply failed: %v", err)
	}
	m := runMarker{PlanID: p.ID, Base: p.State, Engine: c.identity, Policy: PolicyVersion, StartedAt: c.now()}
	if err := c.seal(filepath.Join(c.home, "recovery", p.ID+".sealed"), native.State); err != nil {
		t.Fatal(err)
	}
	if err := c.seal(filepath.Join(c.home, "inflight.sealed"), m); err != nil {
		t.Fatal(err)
	}
	_, err = c.Plan(context.Background(), PlanRequest{ConfigurationDir: dir})
	expectCode(t, err, "recovery_required")
	_, err = c.Apply(context.Background(), p.ID, clear.ID)
	expectCode(t, err, "recovery_required")
	recovered, err := c.Recover("reconcile interrupted checkpoint")
	if err != nil || recovered.Status != "recovered" {
		t.Fatalf("recovery: %+v %v", recovered, err)
	}
	h, state, err := c.head()
	if err != nil || h.Generation != 1 || !bytes.Equal(state, native.State) {
		t.Fatal("recovery did not commit exact checkpoint")
	}
	_, err = c.Apply(context.Background(), p.ID, clear.ID)
	expectCode(t, err, "plan_not_executable")
	next := makePlan(t, c, dir)
	for _, change := range next.Changes {
		for _, action := range change.Actions {
			if action != "no-op" && action != "no_op" {
				t.Fatalf("recovery state not reconciled: %+v", next.Changes)
			}
		}
	}
}

func TestUnusableCheckpointRemainsHeld(t *testing.T) {
	c := newTestController(t)
	p := makePlan(t, c, configuration(t, fixture))
	m := runMarker{PlanID: p.ID, Base: p.State, Engine: c.identity, Policy: PolicyVersion}
	if err := c.seal(filepath.Join(c.home, "inflight.sealed"), m); err != nil {
		t.Fatal(err)
	}
	_, err := c.Recover("missing checkpoint diagnosis")
	expectCode(t, err, "recovery_checkpoint_invalid")
	if !c.Status().RecoveryRequired {
		t.Fatal("failed recovery silently released hold")
	}
	h, err := c.State()
	if err != nil || h.Generation != 0 {
		t.Fatal("failed recovery changed state")
	}
}

func TestAuthorityExclusionAndConditionalCommit(t *testing.T) {
	c := newTestController(t)
	second, err := New(c.home, c.identity)
	if err != nil {
		t.Fatal(err)
	}
	lock, err := c.lock()
	if err != nil {
		t.Fatal(err)
	}
	_, err = second.Plan(context.Background(), PlanRequest{ConfigurationDir: configuration(t, fixture)})
	expectCode(t, err, "authority_busy")
	unlock(lock)
	h, b, err := c.head()
	if err != nil {
		t.Fatal(err)
	}
	stale := h
	stale.Generation++
	_, err = c.commitState(stale, b, h.Lineage, h.Serial)
	expectCode(t, err, "state_conflict")
	_, err = c.commitState(h, b, "foreign-lineage", h.Serial)
	expectCode(t, err, "state_identity")
	after, _ := c.State()
	if after != h {
		t.Fatal("rejected state commit moved head")
	}
}

func TestLossOfKeyOrHeadNeverResetsWorkspace(t *testing.T) {
	for _, name := range []string{"key", "state/head.sealed"} {
		t.Run(name, func(t *testing.T) {
			c := newTestController(t)
			if err := os.Remove(filepath.Join(c.home, name)); err != nil {
				t.Fatal(err)
			}
			_, err := New(c.home, c.identity)
			if err == nil {
				t.Fatal("corrupt workspace was silently initialized")
			}
			if _, err := os.Stat(filepath.Join(c.home, name)); !errors.Is(err, os.ErrNotExist) {
				t.Fatal("missing authority data was replaced")
			}
		})
	}
}

func TestPrivateDiagnosticsSurviveWithoutPublicDisclosure(t *testing.T) {
	c := newTestController(t)
	dir := configuration(t, "resource \"terraform_data\" \"service\" { input = var.DIAGNOSTIC_PRIVATE_SENTINEL }\n")
	p, err := c.Plan(context.Background(), PlanRequest{ConfigurationDir: dir})
	if err != nil || p.CanApply || p.Status != "blocked" {
		t.Fatalf("invalid config must be retained as blocked: %+v %v", p, err)
	}
	details, err := c.Diagnostics(p.ID)
	if err != nil || !strings.Contains(details, "DIAGNOSTIC_PRIVATE_SENTINEL") {
		t.Fatalf("original protected diagnostic was lost: %v", err)
	}
	public, err := c.Inspect(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(public)
	if bytes.Contains(b, []byte("DIAGNOSTIC_PRIVATE_SENTINEL")) {
		t.Fatal("private diagnostic leaked to public plan")
	}
}

func TestDecodedStateMustMatchAuthenticatedHead(t *testing.T) {
	c := newTestController(t)
	h, err := c.State()
	if err != nil {
		t.Fatal(err)
	}
	h.Serial++
	if err := c.seal(filepath.Join(c.home, "state", "head.sealed"), h); err != nil {
		t.Fatal(err)
	}
	_, err = c.State()
	expectCode(t, err, "state_integrity")
}

func TestMetadataFailureDoesNotDiscardFinalState(t *testing.T) {
	final := []byte("final native state including late outputs")
	var saved []byte
	metadataFailure := errors.New("metadata disk write failed")
	err := preserveResult(final, func(state []byte) error {
		saved = append([]byte(nil), state...)
		return nil
	}, func() error { return metadataFailure })
	if !errors.Is(err, metadataFailure) || !bytes.Equal(saved, final) {
		t.Fatal("metadata failure prevented final state capture")
	}
	diagnosticsAttempted := false
	stateFailure := errors.New("checkpoint disk write failed")
	err = preserveResult(final, func([]byte) error { return stateFailure }, func() error {
		diagnosticsAttempted = true
		return nil
	})
	if !errors.Is(err, stateFailure) || !diagnosticsAttempted {
		t.Fatal("checkpoint failure discarded independent diagnostic evidence")
	}
}

func TestEventPaginationAndExpiredCursor(t *testing.T) {
	c := newTestController(t)
	var b bytes.Buffer
	for i := uint64(100); i < 1200; i++ {
		_ = json.NewEncoder(&b).Encode(Event{Sequence: i, Type: "fixture", Message: "safe"})
	}
	if err := atomicFile(filepath.Join(c.home, "events.jsonl"), b.Bytes()); err != nil {
		t.Fatal(err)
	}
	_, err := c.Events(1)
	expectCode(t, err, "cursor_expired")
	first, err := c.Events(0)
	if err != nil || len(first) != 1000 || first[0].Sequence != 100 {
		t.Fatalf("snapshot %v %d", err, len(first))
	}
	next, err := c.Events(first[len(first)-1].Sequence)
	if err != nil || len(next) != 100 || next[0].Sequence != 1100 {
		t.Fatal("event paging omitted or duplicated events")
	}
}
