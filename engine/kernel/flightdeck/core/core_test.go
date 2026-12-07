// Copyright (c) 2026 Flightdeck contributors
// SPDX-License-Identifier: MPL-2.0

package core

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/opentofu/opentofu/internal/encryption"
	"github.com/opentofu/opentofu/internal/plans/planfile"
	"github.com/zclconf/go-cty/cty"
)

func TestMain(m *testing.M) {
	// Upstream trace logs are not safe event output. The executable performs the
	// same suppression before accepting any configuration.
	log.SetOutput(io.Discard)
	os.Exit(m.Run())
}

const lifecycleConfig = `
variable "value" {
  type = string
  default = "alpha"
}
variable "revision" {
  type = number
  default = 1
}
resource "terraform_data" "item" {
  input = var.value
  triggers_replace = var.revision
  lifecycle {
    create_before_destroy = true
  }
}
output "value" {
  value = terraform_data.item.output
}
output "id" {
  value = terraform_data.item.id
}
`

func TestNativeLifecycle(t *testing.T) {
	dir := t.TempDir()
	writeConfig(t, dir, lifecycleConfig)
	state := emptyState(t)
	plan := mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: state})
	assertAction(t, plan, "terraform_data.item", []string{"create"})
	var checkpoints [][]byte
	applied, err := ApplyWithOptions(t.Context(), plan.Plan, ApplyOptions{Checkpoint: func(raw []byte) error {
		checkpoints = append(checkpoints, append([]byte(nil), raw...))
		return nil
	}})
	if err != nil || applied.Partial || len(applied.State) == 0 {
		t.Fatalf("native create: err=%v partial=%v diagnostics=%s", err, applied.Partial, PrivateDiagnostics(applied.Diagnostics))
	}
	if len(checkpoints) == 0 {
		t.Fatal("native apply did not checkpoint resource state")
	}
	for _, checkpoint := range checkpoints {
		meta, err := InspectState(checkpoint)
		if err != nil || meta.Lineage != "test-lineage" || meta.Serial != 1 {
			t.Fatalf("invalid checkpoint identity: %+v %v", meta, err)
		}
	}
	state = applied.State
	if got := outputString(t, state, "value"); got != "alpha" {
		t.Fatalf("created output = %q", got)
	}
	id := outputString(t, state, "id")
	plan = mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: state})
	assertAction(t, plan, "terraform_data.item", []string{"no-op"})

	vars := map[string]json.RawMessage{"value": json.RawMessage(`"bravo"`)}
	plan = mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: state, Variables: vars})
	assertAction(t, plan, "terraform_data.item", []string{"update"})
	state = mustApply(t, plan)
	if got := outputString(t, state, "value"); got != "bravo" {
		t.Fatalf("updated output = %q", got)
	}
	if outputString(t, state, "id") != id {
		t.Fatal("in-place update replaced identity")
	}

	vars["revision"] = json.RawMessage("2")
	plan = mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: state, Variables: vars})
	assertAction(t, plan, "terraform_data.item", []string{"create", "delete"})
	state = mustApply(t, plan)
	if outputString(t, state, "id") == id {
		t.Fatal("replacement preserved old identity")
	}
	meta, err := InspectState(state)
	if err != nil || meta.Serial != 3 || meta.Resources != 1 {
		t.Fatalf("state after replacement: %+v %v", meta, err)
	}

	plan = mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: state, Variables: vars, Mode: "refresh-only"})
	state = mustApply(t, plan)
	plan = mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: state, Variables: vars, Mode: "destroy"})
	assertAction(t, plan, "terraform_data.item", []string{"delete"})
	state = mustApply(t, plan)
	meta, err = InspectState(state)
	if err != nil || meta.Resources != 0 || meta.Serial != 5 || meta.Lineage != "test-lineage" {
		t.Fatalf("destroy state: %+v %v", meta, err)
	}
}

func TestNoOpApplyKeepsIdentityAndAdvancesStateSerial(t *testing.T) {
	dir := t.TempDir()
	writeConfig(t, dir, lifecycleConfig)
	state := mustApply(t, mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: emptyState(t)}))
	id := outputString(t, state, "id")
	plan := mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: state})
	assertAction(t, plan, "terraform_data.item", []string{"no-op"})
	state = mustApply(t, plan)
	meta, err := InspectState(state)
	if err != nil || meta.Serial != 2 || meta.Resources != 1 || outputString(t, state, "id") != id {
		t.Fatalf("no-op apply changed identity or failed to commit a generation: %+v %v", meta, err)
	}
}

func TestSavedPlanUsesCapturedConfigurationAndVariables(t *testing.T) {
	dir := t.TempDir()
	writeConfig(t, dir, lifecycleConfig)
	plan := mustPlan(t, PlanRequest{
		ConfigurationDir: dir,
		PriorState:       emptyState(t),
		Variables:        map[string]json.RawMessage{"value": json.RawMessage(`"captured"`)},
	})
	writeConfig(t, dir, "this is no longer valid HCL")
	state := mustApply(t, plan)
	if got := outputString(t, state, "value"); got != "captured" {
		t.Fatalf("saved plan used changed source or lost variable: %q", got)
	}
}

func TestLocalModuleForEachAndCount(t *testing.T) {
	dir := t.TempDir()
	writeConfig(t, dir, `
module "workers" {
  source = "./worker"
  for_each = toset(["api", "scheduler"])
  role = each.key
}
resource "terraform_data" "batch" {
  count = 2
  input = count.index
}
output "roles" {
  value = { for key, worker in module.workers : key => worker.role }
}
`)
	child := filepath.Join(dir, "worker")
	if err := os.Mkdir(child, 0700); err != nil {
		t.Fatal(err)
	}
	writeConfig(t, child, `
variable "role" { type = string }
resource "terraform_data" "worker" { input = var.role }
output "role" { value = terraform_data.worker.output }
`)
	plan := mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: emptyState(t)})
	if len(plan.Changes) != 4 {
		t.Fatalf("expanded graph has %d resources, want 4", len(plan.Changes))
	}
	if err := os.RemoveAll(child); err != nil {
		t.Fatal(err)
	}
	state := mustApply(t, plan)
	meta, err := InspectState(state)
	if err != nil || meta.Resources != 4 {
		t.Fatalf("sealed module graph did not apply: %+v %v", meta, err)
	}
	sf, err := decodeState(state)
	if err != nil {
		t.Fatal(err)
	}
	roles := sf.State.RootModule().OutputValues["roles"].Value
	if roles.GetAttr("api").AsString() != "api" || roles.GetAttr("scheduler").AsString() != "scheduler" {
		t.Fatal("module expansion outputs do not match input keys")
	}
}

func TestMovedBlockPreservesIdentity(t *testing.T) {
	dir := t.TempDir()
	writeConfig(t, dir, `
resource "terraform_data" "old" { input = "keep" }
output "id" { value = terraform_data.old.id }
`)
	state := mustApply(t, mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: emptyState(t)}))
	id := outputString(t, state, "id")
	writeConfig(t, dir, `
resource "terraform_data" "new" { input = "keep" }
moved {
  from = terraform_data.old
  to = terraform_data.new
}
output "id" { value = terraform_data.new.id }
`)
	plan := mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: state})
	assertAction(t, plan, "terraform_data.new", []string{"no-op"})
	if plan.Changes[0].PreviousAddress != "terraform_data.old" {
		t.Fatalf("move provenance missing: %+v", plan.Changes)
	}
	if outputString(t, mustApply(t, plan), "id") != id {
		t.Fatal("move replaced identity")
	}
}

func TestCheckpointFailurePreservesPartialState(t *testing.T) {
	dir := t.TempDir()
	writeConfig(t, dir, `
resource "terraform_data" "first" { input = "first" }
resource "terraform_data" "second" {
  input = terraform_data.first.output
}
`)
	plan := mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: emptyState(t)})
	var captured []byte
	result, err := ApplyWithOptions(t.Context(), plan.Plan, ApplyOptions{Checkpoint: func(raw []byte) error {
		captured = append([]byte(nil), raw...)
		return errors.New("injected checkpoint persistence failure")
	}})
	if err != nil || !result.Partial || len(captured) == 0 || len(result.State) == 0 {
		t.Fatalf("failed checkpoint lost recovery state: err=%v partial=%v captured=%d final=%d", err, result.Partial, len(captured), len(result.State))
	}
	meta, err := InspectState(result.State)
	if err != nil || meta.Resources == 0 || meta.Serial != 1 {
		t.Fatalf("partial state identity/resources lost: %+v %v", meta, err)
	}
	sf, err := decodeState(result.State)
	if err != nil {
		t.Fatal(err)
	}
	if sf.State.RootModule().Resources["terraform_data.first"] == nil {
		t.Fatal("completed first resource is missing from partial state")
	}
	if second := sf.State.RootModule().Resources["terraform_data.second"]; second != nil && len(second.Instances) != 0 {
		t.Fatal("dependent resource ran after checkpoint persistence failed")
	}
}

func TestCapabilityRefusalsBeforeNativeExecution(t *testing.T) {
	fixtures := map[string]string{
		"external_provider": `resource "aws_s3_bucket" "bucket" {}`,
		"external_requirements": `terraform {
  required_providers {
    random = { source = "hashicorp/random" }
  }
}`,
		"backend": `terraform {
  backend "local" {}
}`,
		"cloud": `terraform {
  cloud {}
}`,
		"remote_state": `data "terraform_remote_state" "secret" {
  backend = "local"
  config = { path = "/not-allowed" }
}`,
		"provisioner": `resource "terraform_data" "unsafe" {
  provisioner "local-exec" { command = "exit 0" }
}`,
		"ephemeral_variable": `variable "secret" {
  type = string
  ephemeral = true
}`,
		"remote_module":          `module "remote" { source = "github.com/example/module" }`,
		"filesystem_function":    `output "secret" { value = file("/not-allowed") }`,
		"filesystem_alias":       `output "secret" { value = core::file("/not-allowed") }`,
		"dynamic_template":       `output "secret" { value = templatestring("ignored", {}) }`,
		"dynamic_template_alias": `output "secret" { value = core::templatestring("ignored", {}) }`,
		"host_cwd":               `output "secret" { value = path.cwd }`,
	}
	for name, config := range fixtures {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			writeConfig(t, dir, config)
			events := []Event{}
			result, err := Plan(t.Context(), PlanRequest{ConfigurationDir: dir, PriorState: emptyState(t), EventSink: func(event Event) { events = append(events, event) }})
			if err == nil && (result.CanApply || len(result.Diagnostics) == 0) {
				t.Fatalf("unsupported configuration was accepted: %+v", result)
			}
			if len(result.Plan) != 0 {
				t.Fatal("unsupported configuration produced executable bytes")
			}
			for _, event := range events {
				if strings.HasPrefix(event.Type, "resource.") {
					t.Fatal("unsupported configuration reached provider planning")
				}
			}
		})
	}
}

func TestModuleAndFileConfinement(t *testing.T) {
	parent := t.TempDir()
	root := filepath.Join(parent, "root")
	outside := filepath.Join(parent, "outside")
	for _, dir := range []string{root, outside} {
		if err := os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	writeConfig(t, outside, `resource "terraform_data" "outside" {}`)
	writeConfig(t, root, `module "escape" { source = "../outside" }`)
	result, err := Plan(t.Context(), PlanRequest{ConfigurationDir: root, PriorState: emptyState(t)})
	if err == nil && result.CanApply {
		t.Fatal("parent module escape was accepted")
	}
	if err := os.Symlink(outside, filepath.Join(root, "link")); err != nil {
		t.Fatal(err)
	}
	writeConfig(t, root, `module "escape" { source = "./link" }`)
	result, err = Plan(t.Context(), PlanRequest{ConfigurationDir: root, PriorState: emptyState(t)})
	if err == nil && result.CanApply {
		t.Fatal("symlink module escape was accepted")
	}
	if err := os.Remove(filepath.Join(root, "main.tf")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(outside, "main.tf"), filepath.Join(root, "main.tf")); err != nil {
		t.Fatal(err)
	}
	result, err = Plan(t.Context(), PlanRequest{ConfigurationDir: root, PriorState: emptyState(t)})
	if err == nil && result.CanApply {
		t.Fatal("symlink configuration was accepted")
	}
}

func TestDiagnosticsAndEventsDoNotPublishValues(t *testing.T) {
	const secret = "private-value-that-must-not-be-in-events"
	dir := t.TempDir()
	writeConfig(t, dir, `
variable "secret" {
  type = string
  sensitive = true
}
resource "terraform_data" "item" { input = var.secret }
`)
	events := []Event{}
	input, _ := json.Marshal(secret)
	result := mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: emptyState(t), Variables: map[string]json.RawMessage{"secret": input}, EventSink: func(event Event) { events = append(events, event) }})
	public, err := json.Marshal(struct {
		Plan   PlanResult
		Events []Event
	}{result, events})
	if err != nil || bytes.Contains(public, []byte(secret)) {
		t.Fatal("public plan or event output disclosed a resource value")
	}
	diag := Diagnostic{Severity: "error", Summary: "private diagnostic available", Detail: secret}
	public, err = json.Marshal(diag)
	if err != nil || bytes.Contains(public, []byte(secret)) || !bytes.Contains(PrivateDiagnostics([]Diagnostic{diag}), []byte(secret)) {
		t.Fatal("diagnostic private/public separation failed")
	}
}

func TestInvalidVariablesDoNotProducePlan(t *testing.T) {
	dir := t.TempDir()
	writeConfig(t, dir, lifecycleConfig)
	for _, vars := range []map[string]json.RawMessage{
		{"revision": json.RawMessage(`"not-a-number"`)},
		{"unknown": json.RawMessage("1")},
		{"value": json.RawMessage("invalid-json")},
	} {
		result, err := Plan(t.Context(), PlanRequest{ConfigurationDir: dir, PriorState: emptyState(t), Variables: vars})
		if err == nil && result.CanApply {
			t.Fatal("invalid variables produced an executable plan")
		}
		if len(result.Plan) != 0 {
			t.Fatal("invalid variables returned saved plan bytes")
		}
	}
}

func TestSavedPlanBackendBindingAndArchiveValidation(t *testing.T) {
	if _, err := Apply(t.Context(), []byte("not-a-plan"), nil); err == nil {
		t.Fatal("invalid plan accepted")
	}
	var duplicate bytes.Buffer
	zw := zip.NewWriter(&duplicate)
	for range 2 {
		writer, err := zw.Create("tfplan")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := writer.Write([]byte("duplicate")); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if validateArchive(duplicate.Bytes()) == nil {
		t.Fatal("duplicate saved plan entries accepted")
	}

	dir := t.TempDir()
	writeConfig(t, dir, lifecycleConfig)
	planned := mustPlan(t, PlanRequest{ConfigurationDir: dir, PriorState: emptyState(t)})
	planPath := filepath.Join(t.TempDir(), "plan")
	if err := os.WriteFile(planPath, planned.Plan, 0600); err != nil {
		t.Fatal(err)
	}
	reader, err := planfile.Open(planPath, encryption.PlanEncryptionDisabled())
	if err != nil {
		t.Fatal(err)
	}
	plan, err := reader.ReadPlan()
	if err != nil {
		t.Fatal(err)
	}
	plan.Backend.Type = "local"
	snapshot, err := reader.ReadConfigSnapshot()
	if err != nil {
		t.Fatal(err)
	}
	prior, err := reader.ReadStateFile()
	if err != nil {
		t.Fatal(err)
	}
	prev, err := reader.ReadPrevStateFile()
	if err != nil {
		t.Fatal(err)
	}
	locks, diags := reader.ReadDependencyLocks()
	if diags.HasErrors() {
		t.Fatal(diags.Err())
	}
	if err := planfile.Create(planPath, planfile.CreateArgs{ConfigSnapshot: snapshot, Plan: plan, StateFile: prior, PreviousRunStateFile: prev, DependencyLocks: locks}, encryption.PlanEncryptionDisabled()); err != nil {
		t.Fatal(err)
	}
	foreign, err := os.ReadFile(planPath)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Apply(t.Context(), foreign, nil); err == nil {
		t.Fatal("foreign backend plan accepted")
	}
}

func TestForeignStateAndExperimentalRuntimeAreRefused(t *testing.T) {
	dir := t.TempDir()
	writeConfig(t, dir, `resource "terraform_data" "item" {}`)
	foreign := []byte(`{"version":4,"terraform_version":"1.13.11","serial":0,"lineage":"test-lineage","outputs":{},"resources":[{"mode":"managed","type":"aws_s3_bucket","name":"foreign","provider":"provider[\"registry.opentofu.org/hashicorp/aws\"]","instances":[{"schema_version":0,"attributes":{"id":"fixture"},"sensitive_attributes":[]}]}]}`)
	meta, err := InspectState(foreign)
	if err != nil || meta.Resources != 1 {
		t.Fatalf("invalid test state fixture: %+v %v", meta, err)
	}
	if _, err := Plan(t.Context(), PlanRequest{ConfigurationDir: dir, PriorState: foreign}); err == nil {
		t.Fatal("foreign provider state accepted")
	}
	t.Setenv("TOFU_X_EXPERIMENTAL_RUNTIME", "1")
	if _, err := Plan(t.Context(), PlanRequest{ConfigurationDir: dir, PriorState: emptyState(t)}); err == nil {
		t.Fatal("experimental runtime opt-in accepted")
	}
}

func TestCanceledOperationDoesNotRun(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := Plan(ctx, PlanRequest{}); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled plan: %v", err)
	}
	if _, err := Apply(ctx, []byte("unused"), nil); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled apply: %v", err)
	}
}

func emptyState(t *testing.T) []byte {
	t.Helper()
	raw, err := NewState("test-lineage")
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func writeConfig(t *testing.T, dir, source string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, "main.tf"), []byte(source), 0600); err != nil {
		t.Fatal(err)
	}
}

func mustPlan(t *testing.T, req PlanRequest) PlanResult {
	t.Helper()
	result, err := Plan(t.Context(), req)
	if err != nil || !result.CanApply || len(result.Plan) == 0 {
		t.Fatalf("plan failed: err=%v diagnostics=%s", err, PrivateDiagnostics(result.Diagnostics))
	}
	return result
}

func mustApply(t *testing.T, plan PlanResult) []byte {
	t.Helper()
	result, err := Apply(t.Context(), plan.Plan, nil)
	if err != nil || result.Partial || len(result.State) == 0 {
		t.Fatalf("apply failed: err=%v partial=%v diagnostics=%s", err, result.Partial, PrivateDiagnostics(result.Diagnostics))
	}
	return result.State
}

func assertAction(t *testing.T, plan PlanResult, address string, want []string) {
	t.Helper()
	for _, change := range plan.Changes {
		if change.Address == address {
			if !reflect.DeepEqual(change.Actions, want) {
				t.Fatalf("%s actions=%v, want %v", address, change.Actions, want)
			}
			return
		}
	}
	t.Fatalf("missing planned resource %s", address)
}

func outputString(t *testing.T, state []byte, name string) string {
	t.Helper()
	sf, err := decodeState(state)
	if err != nil {
		t.Fatal(err)
	}
	value := sf.State.RootModule().OutputValues[name]
	if value == nil || value.Value.Type() != cty.String {
		t.Fatalf("missing string output %s", name)
	}
	return value.Value.AsString()
}
