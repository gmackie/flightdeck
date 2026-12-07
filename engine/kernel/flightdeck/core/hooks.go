// Copyright (c) 2026 Flightdeck contributors
// SPDX-License-Identifier: MPL-2.0

package core

import (
	"errors"
	"strings"
	"sync"

	"github.com/opentofu/opentofu/internal/addrs"
	"github.com/opentofu/opentofu/internal/plans"
	"github.com/opentofu/opentofu/internal/states"
	"github.com/opentofu/opentofu/internal/states/statefile"
	"github.com/opentofu/opentofu/internal/tofu"
	"github.com/zclconf/go-cty/cty"
)

type operationHook struct {
	tofu.NilHook
	mu               sync.Mutex
	eventMu          sync.Mutex
	sink             EventSink
	checkpoint       func([]byte) error
	state            *states.State
	lineage          string
	serial           uint64
	checkpointFailed bool
}

func newOperationHook(sink EventSink, checkpoint func([]byte) error, prior *statefile.File) *operationHook {
	return &operationHook{
		sink:       sink,
		checkpoint: checkpoint,
		state:      prior.State.DeepCopy(),
		lineage:    prior.Lineage,
		serial:     prior.Serial + 1,
	}
}

func (h *operationHook) emit(event Event) {
	h.eventMu.Lock()
	defer h.eventMu.Unlock()
	if h.sink != nil {
		h.sink(event)
	}
}

func (h *operationHook) PreDiff(addr addrs.AbsResourceInstance, _ states.Generation, _, _ cty.Value) (tofu.HookAction, error) {
	h.emit(Event{Type: "resource.plan", Address: addr.String(), Status: "running"})
	return tofu.HookActionContinue, nil
}

func (h *operationHook) PostDiff(addr addrs.AbsResourceInstance, _ states.Generation, action plans.Action, _, _ cty.Value) (tofu.HookAction, error) {
	h.emit(Event{Type: "resource.plan", Address: addr.String(), Action: strings.Join(actionNames(action), "/"), Status: "succeeded"})
	return tofu.HookActionContinue, nil
}

func (h *operationHook) PreApply(addr addrs.AbsResourceInstance, _ states.Generation, action plans.Action, _, _ cty.Value) (tofu.HookAction, error) {
	if h.failed() {
		return tofu.HookActionHalt, errors.New("state checkpoint failed; further execution is held")
	}
	h.emit(Event{Type: "resource.apply", Address: addr.String(), Action: strings.Join(actionNames(action), "/"), Status: "running"})
	return tofu.HookActionContinue, nil
}

func (h *operationHook) PostApply(addr addrs.AbsResourceInstance, _ states.Generation, _ cty.Value, err error) (tofu.HookAction, error) {
	status := "succeeded"
	if err != nil {
		status = "failed"
	}
	h.emit(Event{Type: "resource.apply", Address: addr.String(), Status: status})
	return tofu.HookActionContinue, nil
}

func (h *operationHook) PostStateUpdate(mutate func(*states.SyncState)) (tofu.HookAction, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	mutate(h.state.SyncWrapper())
	if h.checkpoint != nil {
		raw, err := encodeState(statefile.New(h.state, h.lineage, h.serial))
		if err == nil {
			err = h.checkpoint(raw)
		}
		if err != nil {
			h.checkpointFailed = true
			return tofu.HookActionHalt, errors.New("state checkpoint persistence failed; recovery is required")
		}
	}
	return tofu.HookActionContinue, nil
}

func (h *operationHook) failed() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.checkpointFailed
}

func (h *operationHook) copyState() *states.State {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.state.DeepCopy()
}

func (h *operationHook) backupPanic(state *states.State) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if state == nil {
		return
	}
	h.state = state.DeepCopy()
	if h.checkpoint != nil {
		raw, err := encodeState(statefile.New(state, h.lineage, h.serial))
		if err == nil {
			err = h.checkpoint(raw)
		}
		if err != nil {
			h.checkpointFailed = true
		}
	}
}
