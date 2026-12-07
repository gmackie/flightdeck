// Copyright (c) 2026 Flightdeck contributors
// SPDX-License-Identifier: MPL-2.0
import {
  actionCounts,
  actionKind,
  digest,
  hasClearance,
  mergeEvents,
  orderedPlans,
  planID,
  planName,
  planStatus,
  relativeTime,
  safeVariables,
} from "./model.js";

const $ = (id) => document.getElementById(id);
const SESSION_KEY = "flightdeck.local.console.token";
const state = {
  token: "",
  generation: 0,
  status: null,
  plans: [],
  selected: "",
  detail: null,
  snapshot: null,
  events: [],
  cursor: 0,
  filter: "all",
  tab: "changes",
  pending: new Set(),
  timer: null,
  failures: 0,
  confirmedPlan: null,
  polling: false,
  historyGap: false,
};
const requests = new Set();
let toastTimer;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined && value !== null) node.textContent = String(value);
  return node;
}
function text(id, value) {
  $(id).textContent = value === undefined || value === null ? "Not reported" : String(value);
}
function show(id, visible) {
  $(id).hidden = !visible;
}
function rememberToken(value) {
  try {
    if (value) sessionStorage.setItem(SESSION_KEY, value);
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* In-memory authentication works when storage is disabled. */
  }
}
function rememberedToken() {
  try {
    return sessionStorage.getItem(SESSION_KEY) || "";
  } catch {
    return "";
  }
}
function connection(label, tone = "") {
  $("connection").className = "connection" + (tone ? " is-" + tone : "");
  text("connection-text", label);
}
function toast(message) {
  clearTimeout(toastTimer);
  text("toast", message);
  show("toast", true);
  toastTimer = setTimeout(() => show("toast", false), 5000);
}
function notice(message, error = false) {
  const box = $("notice");
  box.replaceChildren();
  box.className = "notice" + (error ? " is-error" : "");
  if (!message) {
    box.hidden = true;
    return;
  }
  box.append(element("span", "", message));
  const close = element("button", "button button-quiet", "Dismiss");
  close.type = "button";
  close.addEventListener("click", () => {
    box.hidden = true;
  });
  box.append(close);
  box.hidden = false;
}
class APIError extends Error {
  constructor(message, status, code = "", data = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}
async function api(path, body) {
  const controller = new AbortController();
  const token = state.token;
  requests.add(controller);
  const timer = setTimeout(() => controller.abort("timeout"), body === undefined ? 15000 : 120000);
  try {
    const response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Accept: "application/json",
        Authorization: "Bearer " + token,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
    let data;
    try {
      data = await response.json();
    } catch {
      throw new APIError(
        "The engine returned an unreadable response. Check the local server.",
        response.status,
      );
    }
    if (!response.ok) {
      const message =
        typeof data?.error === "string" ? data.error : (data?.error?.message ?? data?.message);
      const code = data?.error?.code ?? data?.code ?? "";
      throw new APIError(
        typeof message === "string"
          ? message.slice(0, 700)
          : "The engine rejected this request (" + response.status + ").",
        response.status,
        code,
        data,
      );
    }
    return data;
  } catch (error) {
    if (controller.signal.aborted && controller.signal.reason === "timeout")
      throw new APIError(
        body === undefined
          ? "The engine did not respond in time."
          : "The request timed out before its outcome was confirmed. Inspect state and flight events before retrying.",
        0,
      );
    if (error instanceof APIError || controller.signal.aborted) throw error;
    throw new APIError("Cannot reach the local engine. Keep the server running and reconnect.", 0);
  } finally {
    clearTimeout(timer);
    requests.delete(controller);
  }
}
function lock(message = "") {
  state.generation++;
  clearTimeout(state.timer);
  for (const request of requests) request.abort("locked");
  state.token = "";
  state.status = null;
  state.plans = [];
  state.detail = null;
  state.selected = "";
  state.events = [];
  state.cursor = 0;
  state.snapshot = null;
  state.polling = false;
  state.historyGap = false;
  state.confirmedPlan = null;
  state.pending.clear();
  rememberToken("");
  for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
  $("token").value = "";
  $("plan-variables").value = "";
  $("clearance-reason").value = "";
  $("recovery-reason").value = "";
  $("cockpit").classList.remove("is-detail");
  render();
  show("workspace", false);
  show("auth-panel", true);
  show("lock", false);
  connection("Locked");
  text("auth-error", message);
}
async function connect(token) {
  const generation = ++state.generation;
  clearTimeout(state.timer);
  state.token = token.trim();
  if (!state.token) return;
  connection("Connecting", "busy");
  text("auth-error", "");
  const submit = $("auth-form").querySelector("button");
  submit.disabled = true;
  try {
    const status = await api("/api/status");
    if (generation !== state.generation) return;
    state.status = status;
    rememberToken(state.token);
    $("token").value = "";
    show("auth-panel", false);
    show("workspace", true);
    show("lock", true);
    state.failures = 0;
    notice("");
    await refresh(generation);
    schedule(generation);
  } catch (error) {
    if (generation !== state.generation) return;
    lock(
      error.status === 401 || error.status === 403
        ? "The console token was not accepted. Use the token printed by this engine server."
        : error.message,
    );
  } finally {
    submit.disabled = false;
  }
}
function schedule(generation = state.generation) {
  clearTimeout(state.timer);
  if (!state.token || generation !== state.generation) return;
  const delay = document.hidden ? 10000 : Math.min(2000 * 2 ** state.failures, 20000);
  state.timer = setTimeout(async () => {
    await refresh(generation);
    schedule(generation);
  }, delay);
}
async function refresh(generation = state.generation) {
  if (!state.token || generation !== state.generation || state.polling) return;
  state.polling = true;
  const selected = state.selected;
  try {
    const endpoints = [
      "/api/status",
      "/api/plans",
      "/api/state",
      "/api/events?after=" + state.cursor,
    ];
    if (selected) endpoints.push("/api/plans/" + encodeURIComponent(selected));
    const results = await Promise.allSettled(endpoints.map((path) => api(path)));
    if (generation !== state.generation) return;
    const eventResult = results[3];
    if (
      eventResult.status === "rejected" &&
      (eventResult.reason.code === "cursor_expired" ||
        eventResult.reason.message === "cursor_expired")
    ) {
      state.events = [];
      state.cursor = 0;
      state.historyGap = true;
      results[3] = await api("/api/events?after=0").then(
        (value) => ({ status: "fulfilled", value }),
        (reason) => ({ status: "rejected", reason }),
      );
      if (generation !== state.generation) return;
      notice(
        "The retained event window changed. The timeline restarted from retained events and plan/state snapshots were refreshed. Older events are not present in this view.",
      );
    }
    const errors = results
      .filter((result) => result.status === "rejected")
      .map((result) => result.reason);
    if (errors.some((error) => error.status === 401 || error.status === 403)) {
      lock("The engine rejected the console session. Connect again with the current token.");
      return;
    }
    if (results[0].status === "fulfilled") state.status = results[0].value;
    if (results[1].status === "fulfilled")
      state.plans = Array.isArray(results[1].value)
        ? results[1].value
        : (results[1].value.plans ?? []);
    if (results[2].status === "fulfilled") state.snapshot = results[2].value;
    if (results[3].status === "fulfilled") {
      const incoming = Array.isArray(results[3].value)
        ? results[3].value
        : (results[3].value.events ?? []);
      state.events = mergeEvents(state.events, incoming);
      if (state.events.length) state.cursor = state.events.at(-1).sequence;
    }
    if (selected && selected === state.selected && results[4]?.status === "fulfilled")
      state.detail = results[4].value.plan ?? results[4].value;
    if (!state.selected && state.plans.length && window.matchMedia("(min-width:651px)").matches) {
      const first = orderedPlans(
        state.plans,
        "all",
        Date.now(),
        state.snapshot?.state ?? state.snapshot,
      )[0];
      state.selected = planID(first);
      state.detail = first;
    }
    if (errors.length) {
      state.failures++;
      connection("Updates delayed", "stale");
      notice(
        "Live updates are delayed. The last observed state is shown; execution controls are held until updates recover.",
      );
    } else {
      state.failures = 0;
      connection(
        state.pending.size ? "Request in progress" : "Connected",
        state.pending.size ? "busy" : "live",
      );
    }
    render();
  } finally {
    if (generation === state.generation) state.polling = false;
  }
}
function observedStatus(plan) {
  return planStatus(plan, Date.now(), state.snapshot?.state ?? state.snapshot);
}
function render() {
  const counts = { clearance: 0, ready: 0, attention: 0 };
  for (const plan of state.plans) {
    const kind = observedStatus(plan).kind;
    if (Object.hasOwn(counts, kind)) counts[kind]++;
  }
  for (const key of Object.keys(counts)) text("count-" + key, counts[key]);
  $("count-attention").parentElement.classList.toggle(
    "is-attention",
    counts.attention > 0 || state.status?.recovery_required === true,
  );
  const snapshot = state.snapshot?.state ?? state.snapshot;
  text("state-serial", snapshot?.serial ?? "—");
  text("plan-count", state.plans.length);
  const engine = state.status?.engine;
  text(
    "engine-version",
    engine
      ? (engine.version ?? "Native engine") +
          " · core " +
          (String(engine.upstream_commit ?? "").slice(0, 10) || "unreported")
      : "Engine status unavailable",
  );
  renderPlans();
  renderState();
  renderDetail();
}
function badge(status) {
  const node = element("span", "badge", status.label);
  node.dataset.tone = status.tone;
  return node;
}
function renderPlans() {
  const list = $("plan-list");
  list.replaceChildren();
  const plans = orderedPlans(
    state.plans,
    state.filter,
    Date.now(),
    state.snapshot?.state ?? state.snapshot,
  );
  if (!plans.length) {
    list.append(
      element(
        "p",
        "empty",
        state.plans.length
          ? "No plans match this view."
          : "No flight plans yet. Create a plan to inspect the first resource changes.",
      ),
    );
    return;
  }
  for (const plan of plans) {
    const id = planID(plan);
    const status = observedStatus(plan);
    const row = element("button", "plan-row" + (id === state.selected ? " is-selected" : ""));
    row.type = "button";
    row.setAttribute("aria-label", planName(plan) + " · " + status.label);
    row.setAttribute("aria-current", id === state.selected ? "true" : "false");
    const top = element("div", "plan-row-top");
    top.append(element("span", "plan-row-name", planName(plan)), badge(status));
    row.append(
      top,
      element("div", "plan-row-id monospace", id.length > 28 ? id.slice(0, 24) + "…" : id),
    );
    const bottom = element("div", "plan-row-bottom");
    const actions = actionCounts(plan);
    const total = Object.values(actions).reduce((a, b) => a + b, 0) - actions["no-op"];
    bottom.append(
      element(
        "span",
        "plan-row-changes",
        (plan.mode ?? "normal") + " · " + total + " resource action" + (total === 1 ? "" : "s"),
      ),
      element("span", "plan-row-time", relativeTime(plan.created_at)),
    );
    row.append(bottom);
    row.addEventListener("click", () => selectPlan(id));
    list.append(row);
  }
}
async function selectPlan(id) {
  const generation = state.generation;
  state.selected = id;
  state.detail = state.plans.find((plan) => planID(plan) === id) ?? null;
  $("clearance-reason").value = "";
  $("cockpit").classList.add("is-detail");
  activateTab("changes");
  render();
  try {
    const plan = await api("/api/plans/" + encodeURIComponent(id));
    if (generation !== state.generation || id !== state.selected) return;
    state.detail = plan.plan ?? plan;
    renderDetail();
    if (window.matchMedia("(max-width:650px)").matches)
      $("detail-title").focus({ preventScroll: false });
  } catch (error) {
    if (generation !== state.generation) return;
    if (error.status === 401 || error.status === 403)
      lock("The console session is no longer authorized.");
    else notice(error.message, true);
  }
}
function metadata(target, entries) {
  const node = $(target);
  node.replaceChildren();
  for (const [label, value, fullValue] of entries) {
    const dd = element("dd", "", value ?? "Not reported");
    if (fullValue) dd.title = String(fullValue);
    node.append(element("dt", "", label), dd);
  }
}
function renderState() {
  const snapshot = state.snapshot?.state ?? state.snapshot ?? {};
  metadata("state-metadata", [
    ["Lineage", snapshot.lineage ?? "No state lineage yet"],
    ["Serial", snapshot.serial ?? "No committed state"],
    ["Generation", snapshot.generation ?? "Not reported"],
    ["State digest", digest(snapshot.sha256), snapshot.sha256],
    [
      "Recovery",
      state.status?.recovery_required ? "Required · execution held" : "No recovery hold reported",
    ],
  ]);
  show("recovery-form", state.status?.recovery_required === true);
  $("recover-state").disabled = state.pending.has("recover") || state.failures > 0;
  $("recover-state").classList.toggle("is-loading", state.pending.has("recover"));
}
function renderDetail() {
  const plan = state.detail;
  show("detail-empty", !plan);
  show("detail", Boolean(plan));
  if (!plan) return;
  const status = observedStatus(plan);
  const applying = state.pending.has("apply:" + planID(plan));
  text("detail-id", planID(plan));
  text("detail-title", planName(plan));
  text("detail-description", (plan.mode ?? "normal") + " plan · " + relativeTime(plan.created_at));
  $("detail-status").replaceWith(Object.assign(badge(status), { id: "detail-status" }));
  const hold = state.status?.recovery_required === true || status.kind === "attention";
  show("detail-alert", hold || state.failures > 0);
  $("detail-alert").className = "detail-alert" + (hold ? " is-error" : "");
  text(
    "detail-alert",
    state.status?.recovery_required
      ? "Workspace recovery is required. Execution is held until a local checkpoint is reconciled. Inspect workspace state and flight events."
      : status.reason === "state_changed"
        ? "Workspace state has advanced since this plan was sealed. Create a fresh plan before granting clearance or executing."
        : hold
          ? "This plan cannot execute. Review its diagnostics and the execution timeline before preparing a new plan."
          : "Engine updates are delayed. Execution controls are held until a fresh observation succeeds.",
  );
  renderLegs(plan, status, applying);
  renderSummary("change-summary", plan);
  renderResources(plan);
  metadata("plan-metadata", [
    ["Plan digest", digest(plan.plan_sha256), plan.plan_sha256],
    ["Configuration", plan.configuration_dir],
    ["Plan mode", plan.mode ?? "normal"],
    ["State lineage", plan.state?.lineage ?? "Initial state"],
    ["State serial", plan.state?.serial ?? "Not reported"],
    ["State generation", plan.state?.generation ?? "Not reported"],
    ["State digest", digest(plan.state?.sha256), plan.state?.sha256],
    [
      "Core commit",
      digest(state.status?.engine?.upstream_commit),
      state.status?.engine?.upstream_commit,
    ],
  ]);
  const diagnostics = $("diagnostics");
  diagnostics.replaceChildren();
  for (const diagnostic of (plan.diagnostics ?? []).slice(0, 20)) {
    const node = element(
      "p",
      "diagnostic",
      diagnostic.summary ?? "Diagnostic recorded; inspect protected engine artifacts.",
    );
    node.dataset.severity = String(diagnostic.severity ?? "warning").toLowerCase();
    diagnostics.append(node);
  }
  const clearance = plan.clearance;
  const valid = hasClearance(plan);
  text(
    "clearance-status",
    status.kind === "completed"
      ? "Used for execution"
      : valid
        ? "Granted"
        : clearance?.id
          ? "Expired or invalid"
          : "Required",
  );
  text(
    "clearance-explanation",
    status.kind === "completed"
      ? "Historical clearance for this completed execution. A new resource change requires a new plan and clearance."
      : valid
        ? "Recorded for this exact plan; expires " +
          new Date(clearance.expires_at).toLocaleString() +
          ". " +
          (clearance.reason ?? "")
        : "Review the resource actions, then record clearance for these sealed inputs. The engine checks state freshness again when execution starts.",
  );
  show("clearance-form", status.kind === "clearance" && !state.status?.recovery_required);
  const clearing = state.pending.has("clearance:" + planID(plan));
  $("grant-clearance").disabled = clearing || state.failures > 0;
  $("grant-clearance").classList.toggle("is-loading", clearing);
  renderEvents();
  const execute = $("execute-plan");
  const canReview = status.kind === "clearance";
  const canExecute = status.kind === "ready" && valid && plan.can_apply === true;
  execute.disabled = !(canReview || canExecute) || hold || applying || state.failures > 0;
  execute.classList.toggle("is-loading", applying);
  execute.textContent = applying
    ? "Execution request in progress"
    : canReview
      ? "Review clearance →"
      : status.kind === "completed"
        ? "Execution complete"
        : hold
          ? "Execution held"
          : "Execute sealed plan ↗";
  text(
    "execution-hint",
    applying
      ? "The request is active. Follow the timeline for observed progress."
      : status.kind === "completed"
        ? "Recorded execution result. Create a new plan for further changes."
        : canReview
          ? "Resource changes need explicit clearance before execution."
          : canExecute
            ? "Execution will recheck the exact plan, clearance, and state."
            : "Execution remains unavailable until the engine reports an executable, cleared plan.",
  );
}
function renderLegs(plan, status, applying) {
  const done = status.kind === "completed";
  const cleared = hasClearance(plan);
  const active = status.kind === "active" || applying;
  const legs = [
    ["Source", "Configuration", "done"],
    ["Plan", plan.plan_sha256 ? "Sealed inputs" : "Recorded", "done"],
    [
      "Clearance",
      cleared || done ? "Granted" : "Review needed",
      cleared || done ? "done" : "current",
    ],
    [
      "Execute",
      done
        ? "Completed"
        : active
          ? "In progress"
          : status.kind === "attention"
            ? "Held"
            : "Not started",
      done ? "done" : active ? "current running" : status.kind === "attention" ? "error" : "",
    ],
    ["State", done ? "Committed" : "Awaiting result", done ? "done" : ""],
  ];
  const list = $("legs");
  list.replaceChildren();
  legs.forEach(([title, label, classes], index) => {
    const item = element(
      "li",
      "leg " +
        classes
          .split(" ")
          .filter(Boolean)
          .map((value) => "is-" + value)
          .join(" "),
    );
    item.append(
      element("span", "leg-icon", classes.includes("done") ? "✓" : index + 1),
      element("div", "leg-title", title),
      element("div", "leg-state", label),
    );
    list.append(item);
  });
}
const symbols = {
  create: "+",
  update: "~",
  replace: "↻",
  delete: "−",
  read: "↙",
  "no-op": "=",
  unknown: "?",
};
const labels = {
  create: "create",
  update: "update",
  replace: "replace",
  delete: "destroy",
  read: "read",
  "no-op": "unchanged",
  unknown: "unrecognized",
};
function renderSummary(target, plan) {
  const node = $(target);
  node.replaceChildren();
  const counts = actionCounts(plan);
  const keys = [
    "create",
    "update",
    "replace",
    "delete",
    ...(counts.read ? ["read"] : []),
    ...(counts.unknown ? ["unknown"] : []),
  ];
  for (const key of keys) {
    const item = element("span", "summary-action");
    const symbol = element("span", "summary-symbol", symbols[key]);
    symbol.dataset.action = key;
    item.append(symbol, element("strong", "", counts[key]), document.createTextNode(labels[key]));
    node.append(item);
  }
}
function renderResources(plan) {
  const node = $("resource-changes");
  node.replaceChildren();
  const changes = Array.isArray(plan.changes) ? plan.changes : [];
  if (!changes.length) {
    node.append(
      element(
        "p",
        "empty",
        "No resource actions in this plan. Output or state changes may still require execution.",
      ),
    );
    return;
  }
  for (const change of changes) {
    const kind = actionKind(change);
    const row = element("div", "resource-row");
    const icon = element("span", "resource-action-icon", symbols[kind] ?? "?");
    icon.dataset.action = kind;
    icon.setAttribute("aria-hidden", "true");
    const description = element("div");
    description.append(
      element(
        "div",
        "resource-address monospace",
        change.address ?? "Resource address unavailable",
      ),
      element(
        "div",
        "resource-provider",
        change.previous_address
          ? "Moved from " + change.previous_address
          : (change.provider ?? "Provider not reported"),
      ),
    );
    row.append(icon, description, element("span", "resource-action-label", labels[kind] ?? kind));
    node.append(row);
  }
}
function renderEvents() {
  const events = state.events.filter((event) => event.plan_id === state.selected || !event.plan_id);
  text("event-count", events.length);
  text(
    "event-freshness",
    events.length ? "Last event " + relativeTime(events.at(-1).time) : "No events observed",
  );
  const node = $("event-list");
  node.replaceChildren();
  if (state.historyGap)
    node.append(
      element("li", "small muted", "History gap: showing retained events after a cursor reset."),
    );
  if (!events.length) {
    node.append(
      element(
        "li",
        "empty",
        "No events observed for this plan. Events appear when the engine records activity.",
      ),
    );
    return;
  }
  if (events.length > 80)
    node.append(
      element(
        "li",
        "small muted",
        "Showing the latest 80 of " + events.length + " retained events.",
      ),
    );
  for (const event of events.slice(-80)) {
    const row = element("li", "event");
    row.dataset.tone = /fail|error|recovery/.test(event.type)
      ? "error"
      : /hold|reject|cancel/.test(event.type)
        ? "warning"
        : "normal";
    const when = new Date(event.time);
    const time = element(
      "time",
      "event-time",
      Number.isFinite(when.getTime())
        ? when.toLocaleTimeString(undefined, {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
          })
        : "—",
    );
    if (Number.isFinite(when.getTime())) time.dateTime = when.toISOString();
    const body = element("div", "event-body");
    body.append(
      element(
        "div",
        "event-type",
        (!event.plan_id ? "Workspace · " : "") +
          String(event.type ?? "Engine event")
            .replaceAll("_", " ")
            .replaceAll(".", " / "),
      ),
    );
    if (event.message)
      body.append(element("div", "event-message", String(event.message).slice(0, 700)));
    if (event.resource) body.append(element("div", "event-resource monospace", event.resource));
    row.append(time, body);
    node.append(row);
  }
}
function activateTab(name, focus = false) {
  state.tab = name;
  for (const button of document.querySelectorAll("[data-tab]")) {
    const active = button.dataset.tab === name;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    show("panel-" + button.dataset.tab, active);
    if (active && focus) button.focus();
  }
}
function createDialog() {
  text("create-error", "");
  $("create-dialog").showModal();
  $("configuration-dir").focus();
}
async function createPlan(event) {
  event.preventDefault();
  if (state.pending.has("create")) return;
  const generation = state.generation;
  let variables;
  try {
    variables = safeVariables($("plan-variables").value);
  } catch (error) {
    text("create-error", error.message);
    return;
  }
  text("create-error", "");
  state.pending.add("create");
  $("create-submit").disabled = true;
  $("create-submit").classList.add("is-loading");
  connection("Building native plan", "busy");
  const closeButton = $("create-dialog").querySelector(".dialog-actions [data-close]");
  closeButton.textContent = "Close window";
  try {
    const response = await api("/api/plans", {
      configuration_dir: $("configuration-dir").value.trim(),
      mode: $("plan-mode").value,
      variables,
    });
    if (generation !== state.generation) return;
    const plan = response.plan ?? response;
    $("create-dialog").close();
    $("plan-variables").value = "";
    await refresh(generation);
    if (planID(plan)) await selectPlan(planID(plan));
    toast("Native plan recorded. Review its resource actions and diagnostics.");
  } catch (error) {
    if (generation !== state.generation) return;
    if (error.status === 401 || error.status === 403)
      lock("The console session is no longer authorized.");
    else if ($("create-dialog").open) text("create-error", error.message);
    else notice(error.message, true);
  } finally {
    state.pending.delete("create");
    $("create-submit").disabled = false;
    $("create-submit").classList.remove("is-loading");
    closeButton.textContent = "Cancel";
    if (generation === state.generation && state.token) {
      await refresh(generation);
      schedule(generation);
    }
  }
}
async function grantClearance(event) {
  event.preventDefault();
  const plan = state.detail;
  if (!plan || observedStatus(plan).kind !== "clearance" || state.failures) return;
  const key = "clearance:" + planID(plan);
  if (state.pending.has(key)) return;
  const generation = state.generation;
  state.pending.add(key);
  renderDetail();
  try {
    await api("/api/plans/" + encodeURIComponent(planID(plan)) + "/clearance", {
      reason: $("clearance-reason").value.trim(),
    });
    if (generation !== state.generation) return;
    $("clearance-reason").value = "";
    await refresh(generation);
    toast("Clearance recorded for the sealed plan.");
  } catch (error) {
    if (generation !== state.generation) return;
    if (error.status === 401 || error.status === 403)
      lock("The console session is no longer authorized.");
    else notice(error.message, true);
  } finally {
    state.pending.delete(key);
    if (generation === state.generation) renderDetail();
  }
}
function reviewExecution() {
  const plan = state.detail;
  if (!plan || state.failures) return;
  if (observedStatus(plan).kind === "clearance") {
    activateTab("clearance");
    $("clearance-reason").focus();
    return;
  }
  if (observedStatus(plan).kind !== "ready") return;
  state.confirmedPlan = plan;
  text("execute-description", planName(plan) + " · " + planID(plan));
  text("execute-error", "");
  renderSummary("execute-summary", plan);
  $("execute-dialog").showModal();
}
async function executePlan() {
  const plan = state.confirmedPlan;
  if (!plan || state.failures || state.status?.recovery_required) return;
  if (observedStatus(plan).kind !== "ready" || !hasClearance(plan)) {
    text(
      "execute-error",
      "This plan is no longer executable with the observed state and clearance. Close this confirmation and review the latest plan status.",
    );
    return;
  }
  const key = "apply:" + planID(plan);
  if (state.pending.has(key)) return;
  const generation = state.generation;
  state.pending.add(key);
  $("execute-dialog").close();
  activateTab("events");
  renderDetail();
  connection("Execution request", "busy");
  try {
    await api("/api/plans/" + encodeURIComponent(planID(plan)) + "/apply", {
      clearance_id: plan.clearance.id,
    });
    if (generation !== state.generation) return;
    await refresh(generation);
    toast("Execution returned. Inspect the recorded result and state revision.");
  } catch (error) {
    if (generation !== state.generation) return;
    if (error.status === 401 || error.status === 403)
      lock("The console session is no longer authorized.");
    else notice(error.message, true);
  } finally {
    state.pending.delete(key);
    state.confirmedPlan = null;
    if (generation === state.generation && state.token) {
      await refresh(generation);
      schedule(generation);
    }
  }
}
async function recoverState(event) {
  event.preventDefault();
  if (state.status?.recovery_required !== true || state.pending.has("recover") || state.failures)
    return;
  const generation = state.generation;
  state.pending.add("recover");
  renderState();
  try {
    await api("/api/recover", { reason: $("recovery-reason").value.trim() });
    if (generation !== state.generation) return;
    $("recovery-reason").value = "";
    await refresh(generation);
    toast("Local reconciliation returned. Inspect the current state and recovery status.");
  } catch (error) {
    if (generation !== state.generation) return;
    if (error.status === 401 || error.status === 403)
      lock("The console session is no longer authorized.");
    else notice(error.message, true);
  } finally {
    state.pending.delete("recover");
    if (generation === state.generation) renderState();
  }
}
$("auth-form").addEventListener("submit", (event) => {
  event.preventDefault();
  connect($("token").value);
});
$("lock").addEventListener("click", () => lock());
$("new-plan").addEventListener("click", createDialog);
$("empty-create").addEventListener("click", createDialog);
$("create-form").addEventListener("submit", createPlan);
$("clearance-form").addEventListener("submit", grantClearance);
$("execute-plan").addEventListener("click", reviewExecution);
$("execute-confirm").addEventListener("click", executePlan);
$("recovery-form").addEventListener("submit", recoverState);
$("state-toggle").addEventListener("click", () => {
  const opening = $("state-panel").hidden;
  show("state-panel", opening);
  $("state-toggle").setAttribute("aria-expanded", String(opening));
});
$("state-close").addEventListener("click", () => {
  show("state-panel", false);
  $("state-toggle").setAttribute("aria-expanded", "false");
  $("state-toggle").focus();
});
$("back-to-plans").addEventListener("click", () => {
  $("cockpit").classList.remove("is-detail");
  $("plan-list").querySelector(".is-selected")?.focus();
});
for (const button of document.querySelectorAll("[data-close]"))
  button.addEventListener("click", () => $(button.dataset.close).close());
for (const button of document.querySelectorAll("[data-filter]"))
  button.addEventListener("click", () => {
    state.filter = button.dataset.filter;
    for (const sibling of document.querySelectorAll("[data-filter]")) {
      sibling.classList.toggle("is-active", sibling === button);
      sibling.setAttribute("aria-pressed", String(sibling === button));
    }
    renderPlans();
  });
for (const button of document.querySelectorAll("[data-tab]")) {
  button.addEventListener("click", () => activateTab(button.dataset.tab));
  button.addEventListener("keydown", (event) => {
    const tabs = ["changes", "clearance", "events"];
    const index = tabs.indexOf(button.dataset.tab);
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % tabs.length
        : event.key === "ArrowLeft"
          ? (index + tabs.length - 1) % tabs.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? tabs.length - 1
              : -1;
    if (next >= 0) {
      event.preventDefault();
      activateTab(tabs[next], true);
    }
  });
}
document.addEventListener("visibilitychange", () => {
  if (state.token) {
    schedule();
    if (!document.hidden) refresh();
  }
});
// Accept the bootstrap credential from the fragment only, and erase it before
// issuing any request. Tokens never enter links, diagnostics, or page text.
const fragment = new URLSearchParams(location.hash.slice(1));
const bootstrapToken = fragment.get("token") ?? "";
if (location.hash) history.replaceState(null, "", location.pathname + location.search);
const initialToken = bootstrapToken || rememberedToken();
if (initialToken) connect(initialToken);
