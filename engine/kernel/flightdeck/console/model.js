// Copyright (c) 2026 Flightdeck contributors
// SPDX-License-Identifier: MPL-2.0
const FINISHED = new Set(["applied", "completed", "succeeded"]);
const FAILED = new Set([
  "failed",
  "error",
  "blocked",
  "held",
  "recovery_required",
  "recovery-required",
]);
const ACTIVE = new Set(["planning", "applying", "running"]);

export function planID(plan) {
  return String(plan?.id ?? "");
}
export function planName(plan) {
  const path = String(plan?.configuration_dir ?? "").replace(/[\\/]+$/, "");
  return path.split(/[\\/]/).pop() || "Native resource plan";
}
export function hasClearance(plan, now = Date.now()) {
  const clearance = plan?.clearance;
  const expiry = Date.parse(clearance?.expires_at ?? "");
  return (
    typeof clearance?.id === "string" &&
    clearance.id.length > 0 &&
    clearance.consumed === false &&
    Number.isFinite(expiry) &&
    expiry > now
  );
}
export function stateMismatch(plan, current) {
  const prior = plan?.state;
  if (!prior || !current) return false;
  return ["generation", "lineage", "serial", "sha256"].some((field) => {
    const expected = prior[field];
    const observed = current[field];
    const comparable = (value) =>
      typeof value === "string" || (typeof value === "number" && Number.isFinite(value));
    return comparable(expected) && comparable(observed) && expected !== observed;
  });
}
export function planStatus(plan, now = Date.now(), currentState) {
  const status = String(plan?.status ?? "unknown").toLowerCase();
  if (status === "recovered")
    return { label: "Replan required", tone: "warning", kind: "attention", reason: "recovered" };
  if (plan?.recovery_required || status.includes("recovery"))
    return { label: "Recovery hold", tone: "error", kind: "attention" };
  if (FAILED.has(status))
    return {
      label: status === "blocked" ? "Blocked" : "Execution held",
      tone: "error",
      kind: "attention",
    };
  if (ACTIVE.has(status))
    return {
      label: status === "planning" ? "Planning" : "Executing",
      tone: "active",
      kind: "active",
    };
  if (FINISHED.has(status)) return { label: "Completed", tone: "success", kind: "completed" };
  if (["planned", "ready", "approved", "cleared"].includes(status)) {
    if (stateMismatch(plan, currentState))
      return { label: "Stale plan", tone: "warning", kind: "attention", reason: "state_changed" };
    if (plan.can_apply !== true)
      return { label: "Not executable", tone: "warning", kind: "attention" };
    if (plan.clearance?.consumed === true)
      return { label: "Clearance consumed", tone: "warning", kind: "attention" };
    if (hasClearance(plan, now)) return { label: "Cleared", tone: "ready", kind: "ready" };
    if (plan.clearance?.id)
      return { label: "Clearance unavailable", tone: "warning", kind: "clearance" };
    return { label: "Needs clearance", tone: "warning", kind: "clearance" };
  }
  return { label: status.replaceAll("_", " ").slice(0, 35), tone: "neutral", kind: "unknown" };
}
export function actionKind(change) {
  const actions = Array.isArray(change?.actions) ? change.actions : [change?.action ?? "unknown"];
  if (actions.includes("create") && actions.includes("delete")) return "replace";
  return actions.find((action) => action !== "no-op") ?? "no-op";
}
export function actionCounts(plan) {
  const counts = { create: 0, update: 0, replace: 0, delete: 0, read: 0, "no-op": 0, unknown: 0 };
  for (const change of Array.isArray(plan?.changes) ? plan.changes : []) {
    const action = actionKind(change);
    counts[Object.hasOwn(counts, action) ? action : "unknown"] += 1;
  }
  return counts;
}
export function orderedPlans(plans, filter = "all", now = Date.now(), currentState) {
  const rank = { attention: 0, active: 1, clearance: 2, ready: 3, unknown: 4, completed: 5 };
  return plans
    .filter((plan) => {
      const kind = planStatus(plan, now, currentState).kind;
      if (filter === "completed") return kind === "completed";
      if (filter === "action") return ["attention", "clearance", "ready"].includes(kind);
      return true;
    })
    .sort((a, b) => {
      const priority =
        rank[planStatus(a, now, currentState).kind] - rank[planStatus(b, now, currentState).kind];
      return (
        priority ||
        (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) ||
        planID(a).localeCompare(planID(b))
      );
    });
}
export function mergeEvents(existing, incoming, limit = 500) {
  const records = new Map();
  for (const event of [...existing, ...incoming]) {
    if (!Number.isSafeInteger(event?.sequence) || event.sequence < 1) continue;
    records.set(event.sequence, event);
  }
  return [...records.values()].sort((a, b) => a.sequence - b.sequence).slice(-limit);
}
export function safeVariables(value) {
  if (!value.trim()) return {};
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("Variables must be a valid JSON object.");
  }
  if (parsed === null || Array.isArray(parsed) || typeof parsed !== "object")
    throw new Error("Variables must be an object of input names and values.");
  return parsed;
}
export function relativeTime(value, now = Date.now()) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "Time unavailable";
  const seconds = Math.max(0, Math.floor((now - time) / 1000));
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return Math.floor(seconds / 60) + "m ago";
  if (seconds < 86400) return Math.floor(seconds / 3600) + "h ago";
  return new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
export function digest(value) {
  if (typeof value !== "string" || value.length === 0) return "Not reported";
  return value.length > 30 ? value.slice(0, 16) + "…" + value.slice(-10) : value;
}
