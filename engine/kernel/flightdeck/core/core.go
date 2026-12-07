// Copyright (c) 2026 Flightdeck contributors
// SPDX-License-Identifier: MPL-2.0

package core

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"math"
	"os"
	"path/filepath"
	"sort"

	"github.com/hashicorp/hcl/v2"
	"github.com/opentofu/opentofu/internal/addrs"
	"github.com/opentofu/opentofu/internal/builtin/providers/tf"
	"github.com/opentofu/opentofu/internal/configs"
	"github.com/opentofu/opentofu/internal/configs/configschema"
	"github.com/opentofu/opentofu/internal/depsfile"
	"github.com/opentofu/opentofu/internal/encryption"
	"github.com/opentofu/opentofu/internal/plans"
	"github.com/opentofu/opentofu/internal/plans/planfile"
	"github.com/opentofu/opentofu/internal/plugins"
	"github.com/opentofu/opentofu/internal/providers"
	"github.com/opentofu/opentofu/internal/states"
	"github.com/opentofu/opentofu/internal/states/statefile"
	"github.com/opentofu/opentofu/internal/tfdiags"
	"github.com/opentofu/opentofu/internal/tofu"
	"github.com/zclconf/go-cty/cty"
)

var builtinProvider = addrs.NewBuiltInProvider("terraform")

// NewState creates an empty, versioned statefile. The owning controller must
// persist this identity before issuing any plans for that workspace.
func NewState(lineage string) ([]byte, error) {
	if lineage == "" || len(lineage) > 256 {
		return nil, errors.New("state lineage must contain 1 to 256 bytes")
	}
	return encodeState(statefile.New(states.NewState(), lineage, 0))
}

func InspectState(raw []byte) (StateMetadata, error) {
	sf, err := decodeState(raw)
	if err != nil {
		return StateMetadata{}, err
	}
	return stateMetadata(sf), nil
}

// Plan evaluates a sealed, confined configuration snapshot with the native
// stable core. Invalid configurations produce diagnostics and no executable
// artifact. Variable values are explicit JSON; ambient TF_VAR and tfvars are
// deliberately not loaded.
func Plan(ctx context.Context, req PlanRequest) (PlanResult, error) {
	result := PlanResult{Changes: []Change{}, Diagnostics: []Diagnostic{}}
	if err := stableRuntime(); err != nil {
		return result, err
	}
	if err := ctx.Err(); err != nil {
		return result, err
	}
	prior, err := decodeState(req.PriorState)
	if err != nil {
		return result, err
	}
	if prior.Serial == math.MaxUint64 {
		return result, errors.New("state serial exhausted")
	}
	result.PriorStateMetadata = stateMetadata(prior)
	if err := supportedState(prior.State); err != nil {
		return result, err
	}
	mode := plans.NormalMode
	switch req.Mode {
	case "", "normal":
	case "destroy":
		mode = plans.DestroyMode
	case "refresh-only":
		mode = plans.RefreshOnlyMode
	default:
		return result, errors.New("unsupported plan mode")
	}
	hook := newOperationHook(req.EventSink, nil, prior)
	hook.emit(Event{Type: "plan", Status: "running"})
	config, snapshot, vars, diags := loadConfiguration(ctx, req.ConfigurationDir, req.Variables)
	result.Diagnostics = publicDiagnostics(diags)
	if diags.HasErrors() {
		hook.emit(Event{Type: "plan", Status: "failed"})
		return result, nil
	}
	runtime, more := newRuntime(hook)
	diags = diags.Append(more)
	if more.HasErrors() {
		result.Diagnostics = publicDiagnostics(diags)
		return result, nil
	}
	plan, more := runtime.Plan(ctx, config, prior.State, &tofu.PlanOpts{Mode: mode, SetVariables: vars})
	diags = diags.Append(more)
	result.Diagnostics = publicDiagnostics(diags)
	if plan != nil {
		result.Changes = summarizeChanges(plan)
	}
	if diags.HasErrors() || plan == nil || plan.Errored || ctx.Err() != nil {
		hook.emit(Event{Type: "plan", Status: "failed"})
		return result, nil
	}
	if err := validateSnapshot(snapshot); err != nil {
		return result, err
	}
	backend, err := plans.NewBackend(BackendType, cty.EmptyObjectVal, &configschema.Block{}, "default")
	if err != nil {
		return result, errors.New("cannot encode engine backend binding")
	}
	plan.Backend = *backend
	schemas, more := runtime.Schemas(ctx, config, plan.PriorState)
	diags = diags.Append(more)
	result.Diagnostics = publicDiagnostics(diags)
	if more.HasErrors() {
		return result, nil
	}
	dir, err := os.MkdirTemp("", "flightdeck-plan-")
	if err != nil {
		return result, errors.New("cannot create private plan staging directory")
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "plan")
	err = planfile.Create(path, planfile.CreateArgs{
		ConfigSnapshot:       snapshot,
		Plan:                 plan,
		Config:               config,
		PreviousRunStateFile: statefile.New(plan.PrevRunState, prior.Lineage, prior.Serial),
		StateFile:            statefile.New(plan.PriorState, prior.Lineage, prior.Serial),
		DependencyLocks:      depsfile.NewLocks(),
		Schemas:              schemas.Providers,
	}, encryption.PlanEncryptionDisabled())
	if err != nil {
		return result, errors.New("cannot encode native saved plan")
	}
	result.Plan, err = os.ReadFile(path)
	if err != nil {
		return result, errors.New("cannot read native saved plan")
	}
	if err := validateArchive(result.Plan); err != nil {
		result.Plan = nil
		return result, err
	}
	result.CanApply = true
	hook.emit(Event{Type: "plan", Status: "succeeded"})
	return result, nil
}

func Apply(ctx context.Context, savedPlan []byte, sink EventSink) (ApplyResult, error) {
	return ApplyWithOptions(ctx, savedPlan, ApplyOptions{EventSink: sink})
}

// ApplyWithOptions executes only the exact saved plan/configuration. The caller
// MUST validate its authorization, digest, build identity and current state
// lineage/serial under an exclusive mutation lock before calling this function.
// Every returned state (including Partial) must be durably captured before
// releasing that authority. Apply is not a transactional rollback mechanism.
func ApplyWithOptions(ctx context.Context, savedPlan []byte, opts ApplyOptions) (ApplyResult, error) {
	result := ApplyResult{Diagnostics: []Diagnostic{}}
	if err := stableRuntime(); err != nil {
		return result, err
	}
	if err := ctx.Err(); err != nil {
		return result, err
	}
	if err := validateArchive(savedPlan); err != nil {
		return result, err
	}
	dir, err := os.MkdirTemp("", "flightdeck-apply-")
	if err != nil {
		return result, errors.New("cannot create private apply staging directory")
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "plan")
	if err := os.WriteFile(path, savedPlan, 0600); err != nil {
		return result, errors.New("cannot stage saved plan")
	}
	reader, err := planfile.Open(path, encryption.PlanEncryptionDisabled())
	if err != nil {
		return result, errors.New("invalid native saved plan")
	}
	plan, err := reader.ReadPlan()
	if err != nil || plan == nil || plan.Errored {
		return result, errors.New("native saved plan is invalid or incomplete")
	}
	if plan.Backend.Type != BackendType || plan.Backend.Workspace != "default" {
		return result, errors.New("saved plan belongs to a different engine backend")
	}
	if len(plan.TargetAddrs) != 0 || len(plan.ExcludeAddrs) != 0 || len(plan.ForceReplaceAddrs) != 0 {
		return result, errors.New("saved plan requests unsupported execution capabilities")
	}
	for _, ephemeral := range plan.EphemeralVariables {
		if ephemeral {
			return result, errors.New("saved plan requests unsupported ephemeral variables")
		}
	}
	if plan.UIMode != plans.NormalMode && plan.UIMode != plans.DestroyMode && plan.UIMode != plans.RefreshOnlyMode {
		return result, errors.New("saved plan requests an unsupported planning mode")
	}
	for _, change := range plan.Changes.Resources {
		if change.Addr.Resource.Resource.Type != "terraform_data" || change.ProviderAddr.Provider != builtinProvider || change.Importing != nil || change.Action == plans.Forget || change.Action == plans.ForgetThenCreate {
			return result, errors.New("saved plan contains an unsupported resource operation")
		}
	}
	prior, err := reader.ReadStateFile()
	if err != nil || prior.Lineage == "" || prior.Serial == math.MaxUint64 {
		return result, errors.New("invalid saved state identity")
	}
	if err := supportedState(prior.State); err != nil {
		return result, err
	}
	if err := supportedState(plan.PrevRunState); err != nil {
		return result, err
	}
	snapshot, err := reader.ReadConfigSnapshot()
	if err != nil {
		return result, errors.New("invalid saved configuration snapshot")
	}
	if err := validateSnapshot(snapshot); err != nil {
		return result, err
	}
	root := snapshot.Modules[""]
	config, diags := reader.ReadConfig(ctx, configs.NewStaticModuleCall(addrs.RootModule, hcl.Range{}, plan.VariableMapper(), root.Dir, "default"))
	if !diags.HasErrors() {
		diags = diags.Append(validateConfig(config))
	}
	locks, more := reader.ReadDependencyLocks()
	diags = diags.Append(more)
	if locks == nil || !locks.Equal(depsfile.NewLocks()) {
		return result, errors.New("saved plan contains unsupported dependency selections")
	}
	result.Diagnostics = publicDiagnostics(diags)
	if diags.HasErrors() {
		return result, nil
	}
	hook := newOperationHook(opts.EventSink, opts.Checkpoint, prior)
	runtime, more := newRuntime(hook)
	diags = diags.Append(more)
	if more.HasErrors() {
		result.Diagnostics = publicDiagnostics(diags)
		return result, nil
	}
	hook.emit(Event{Type: "apply", Status: "running"})
	state, more := runtime.Apply(ctx, plan, config, &tofu.ApplyOpts{BackupStateForPanic: hook.backupPanic})
	diags = diags.Append(more)
	result.Diagnostics = publicDiagnostics(diags)
	result.Partial = diags.HasErrors() || ctx.Err() != nil || hook.failed()
	if state == nil {
		state = hook.copyState()
		result.Partial = true
	}
	result.State, err = encodeState(statefile.New(state, prior.Lineage, prior.Serial+1))
	if err != nil {
		return result, err
	}
	status := "succeeded"
	if result.Partial {
		status = "partial"
	}
	hook.emit(Event{Type: "apply", Status: status})
	return result, nil
}

func newRuntime(hook *operationHook) (*tofu.Context, tfdiags.Diagnostics) {
	return tofu.NewContext(&tofu.ContextOpts{
		Meta:        &tofu.ContextMeta{Env: "default"},
		Parallelism: 1,
		Hooks:       []tofu.Hook{hook},
		Encryption:  encryption.Disabled(),
		Plugins: plugins.NewLibrary(plugins.ProviderFactories{
			builtinProvider: func() (providers.Interface, error) { return tf.NewProvider(), nil },
		}, plugins.ProvisionerFactories{}),
	})
}

func stableRuntime() error {
	if os.Getenv("TOFU_X_EXPERIMENTAL_RUNTIME") != "" {
		return errors.New("experimental OpenTofu runtime is unsupported by Flightdeck")
	}
	return nil
}

func decodeState(raw []byte) (*statefile.File, error) {
	if len(raw) == 0 || len(raw) > MaxStateBytes {
		return nil, errors.New("state is missing or exceeds the engine size limit")
	}
	sf, err := statefile.Read(bytes.NewReader(raw), encryption.StateEncryptionDisabled())
	if err != nil || sf == nil || sf.State == nil || sf.Lineage == "" {
		return nil, errors.New("invalid statefile or missing lineage")
	}
	return sf, nil
}

func encodeState(sf *statefile.File) ([]byte, error) {
	var buf bytes.Buffer
	if err := statefile.Write(sf, &buf, encryption.StateEncryptionDisabled()); err != nil {
		return nil, errors.New("cannot encode native state snapshot")
	}
	if buf.Len() > MaxStateBytes {
		return nil, errors.New("state exceeds the engine size limit")
	}
	return buf.Bytes(), nil
}

func stateMetadata(sf *statefile.File) StateMetadata {
	meta := StateMetadata{Lineage: sf.Lineage, Serial: sf.Serial, Outputs: []string{}}
	for _, mod := range sf.State.Modules {
		for _, res := range mod.Resources {
			meta.Resources += len(res.Instances)
		}
	}
	for name := range sf.State.RootModule().OutputValues {
		meta.Outputs = append(meta.Outputs, name)
	}
	sort.Strings(meta.Outputs)
	return meta
}

func supportedState(state *states.State) error {
	if state == nil {
		return errors.New("native state snapshot is missing")
	}
	for _, mod := range state.Modules {
		for _, res := range mod.Resources {
			if res.Addr.Resource.Mode != addrs.ManagedResourceMode || res.Addr.Resource.Type != "terraform_data" || res.ProviderConfig.Provider != builtinProvider {
				return errors.New("state contains resources outside the current engine capability boundary")
			}
		}
	}
	return nil
}

func publicDiagnostics(diags tfdiags.Diagnostics) []Diagnostic {
	result := make([]Diagnostic, 0, len(diags))
	for _, diag := range diags {
		severity := "warning"
		if diag.Severity() == tfdiags.Error {
			severity = "error"
		}
		desc := diag.Description()
		result = append(result, Diagnostic{
			Severity: severity,
			Summary:  "Engine " + severity + "; inspect the protected diagnostic artifact",
			Detail:   desc.Summary + "\n" + desc.Detail,
		})
	}
	return result
}

func summarizeChanges(plan *plans.Plan) []Change {
	result := []Change{}
	for _, change := range plan.Changes.Resources {
		previous := ""
		if !change.PrevRunAddr.Equal(change.Addr) {
			previous = change.PrevRunAddr.String()
		}
		result = append(result, Change{
			Address:         change.Addr.String(),
			PreviousAddress: previous,
			Provider:        change.ProviderAddr.String(),
			Actions:         actionNames(change.Action),
		})
	}
	sort.Slice(result, func(i, j int) bool { return result[i].Address < result[j].Address })
	return result
}

func actionNames(action plans.Action) []string {
	switch action {
	case plans.NoOp:
		return []string{"no-op"}
	case plans.Create:
		return []string{"create"}
	case plans.Update:
		return []string{"update"}
	case plans.Delete:
		return []string{"delete"}
	case plans.Read:
		return []string{"read"}
	case plans.CreateThenDelete:
		return []string{"create", "delete"}
	case plans.DeleteThenCreate:
		return []string{"delete", "create"}
	case plans.Forget:
		return []string{"forget"}
	case plans.ForgetThenCreate:
		return []string{"forget", "create"}
	default:
		return []string{"unsupported"}
	}
}

func validateArchive(raw []byte) error {
	if len(raw) == 0 || len(raw) > MaxPlanBytes {
		return errors.New("plan is missing or exceeds the engine size limit")
	}
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return errors.New("invalid saved plan archive")
	}
	if len(zr.File) > 1024 {
		return errors.New("saved plan contains too many entries")
	}
	var total uint64
	seen := map[string]bool{}
	for _, file := range zr.File {
		if seen[file.Name] || file.UncompressedSize64 > 64<<20 || total > (128<<20)-file.UncompressedSize64 {
			return errors.New("saved plan violates archive bounds")
		}
		seen[file.Name] = true
		total += file.UncompressedSize64
	}
	return nil
}
