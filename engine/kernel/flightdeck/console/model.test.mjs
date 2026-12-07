// Copyright (c) 2026 Flightdeck contributors
// SPDX-License-Identifier: MPL-2.0

import assert from "node:assert/strict";
import test from "node:test";
import {
  actionCounts,
  hasClearance,
  mergeEvents,
  orderedPlans,
  planStatus,
  safeVariables,
} from "./model.js";

test("expired, absent, and malformed clearances never enable execution", () => {
  const now = Date.parse("2026-12-07T18:00:00Z");
  const base = { status: "planned", can_apply: true };
  for (const clearance of [
    undefined,
    { id: "c", consumed: false },
    { id: "c", expires_at: "invalid", consumed: false },
    { id: "c", expires_at: "2026-12-07T18:00:00Z", consumed: false },
  ]) {
    assert.equal(hasClearance({ ...base, clearance }, now), false);
    assert.equal(planStatus({ ...base, clearance }, now).kind, "clearance");
  }
  const cleared = {
    ...base,
    clearance: { id: "c", expires_at: "2026-12-07T18:00:01Z", consumed: false },
  };
  assert.equal(planStatus(cleared, now).kind, "ready");
  assert.equal(planStatus({ ...cleared, can_apply: false }, now).kind, "attention");
  assert.equal(planStatus({ ...cleared, recovery_required: true }, now).kind, "attention");
});
test("replacement counts remain destructive regardless of native action ordering", () => {
  const counts = actionCounts({
    changes: [
      { actions: ["delete", "create"] },
      { actions: ["create", "delete"] },
      { actions: ["create"] },
      { actions: ["delete"] },
      { actions: ["future-action"] },
    ],
  });
  assert.equal(counts.replace, 2);
  assert.equal(counts.create, 1);
  assert.equal(counts.delete, 1);
  assert.equal(counts.unknown, 1);
});
test("attention is ranked before completion and unknown status is not success", () => {
  const plans = [
    { id: "done", status: "applied" },
    { id: "hold", status: "recovery_required" },
    { id: "unknown", status: "new-status" },
  ];
  assert.deepEqual(
    orderedPlans(plans).map((p) => p.id),
    ["hold", "unknown", "done"],
  );
  assert.deepEqual(
    orderedPlans(plans, "action").map((p) => p.id),
    ["hold"],
  );
  assert.equal(planStatus(plans[2]).kind, "unknown");
});
test("replayed events deduplicate by sequence and invalid cursors cannot corrupt ordering", () => {
  const events = mergeEvents(
    [{ sequence: 1, message: "first" }, { sequence: 2 }],
    [{ sequence: 2 }, { sequence: 4 }, { sequence: 3 }, { sequence: "99" }, { sequence: -1 }],
    3,
  );
  assert.deepEqual(
    events.map((e) => e.sequence),
    [2, 3, 4],
  );
});
test("variable editor refuses non-object JSON without reflecting input values", () => {
  for (const input of ["[]", "null", '"secret-value"', "1", "secret-value"]) {
    assert.throws(
      () => safeVariables(input),
      (error) => !error.message.includes("secret-value"),
    );
  }
  assert.deepEqual(safeVariables(""), {});
  assert.deepEqual(safeVariables('{"count":2}'), { count: 2 });
});

test("known state changes invalidate clearance in the UI without inventing freshness", () => {
  const now = Date.parse("2026-12-07T18:00:00Z");
  const current = { generation: 4, serial: 3, lineage: "lineage-a", sha256: "digest-a" };
  const plan = {
    id: "stale",
    status: "planned",
    can_apply: true,
    state: { ...current },
    clearance: { id: "c", expires_at: "2026-12-07T18:01:00Z", consumed: false },
  };
  assert.equal(planStatus(plan, now, current).kind, "ready");
  for (const delta of [
    { generation: 5 },
    { serial: 4 },
    { lineage: "lineage-b" },
    { sha256: "digest-b" },
  ]) {
    assert.equal(planStatus(plan, now, { ...current, ...delta }).reason, "state_changed");
  }
  assert.equal(
    planStatus({ ...plan, status: "applied" }, now, { ...current, generation: 5 }).kind,
    "completed",
  );
  assert.equal(planStatus(plan, now, undefined).reason, undefined);
  assert.equal(orderedPlans([plan], "action", now, { ...current, generation: 5 })[0].id, "stale");
});

test("consumed clearance and recovered checkpoints never represent a successful new apply", () => {
  const now = Date.parse("2026-12-07T18:00:00Z");
  const base = {
    status: "cleared",
    can_apply: true,
    clearance: { id: "c", expires_at: "2026-12-07T18:01:00Z", consumed: false },
  };
  assert.equal(hasClearance(base, now), true);
  for (const consumed of [true, undefined, "false"]) {
    assert.equal(hasClearance({ ...base, clearance: { ...base.clearance, consumed } }, now), false);
  }
  assert.equal(
    planStatus({ ...base, clearance: { ...base.clearance, consumed: true } }, now).kind,
    "attention",
  );
  assert.equal(planStatus({ ...base, status: "recovered" }, now).reason, "recovered");
});
