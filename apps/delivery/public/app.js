const $ = (selector) => document.querySelector(selector);
const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
  );
const short = (value, size = 12) =>
  value
    ? `${String(value)
        .replace(/^sha256:/, "")
        .slice(0, size)}…`
    : "Not registered";
const date = (value) =>
  value ? new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—";
const badge = (status) => `<span class="badge ${escape(status)}">${escape(status)}</span>`;
const state = {
  workspace: "",
  plans: [],
  runs: [],
  selected: null,
  legId: null,
  binding: null,
  actor: null,
  canWrite: false,
  loading: false,
  fleet: null,
  fleetError: null,
  fleetEvents: null,
  proofDrafts: new Map(),
  pendingWrites: new Map(),
};
function notice(message, error = false) {
  const node = $("#notice");
  node.hidden = !message;
  node.textContent = message;
  node.classList.toggle("error", error);
  const dialog = document.querySelector("dialog[open]");
  if (dialog && error) {
    let alert = dialog.querySelector(".form-error");
    if (!alert) {
      alert = document.createElement("div");
      alert.className = "notice error form-error";
      alert.setAttribute("role", "alert");
      dialog.querySelector("form").prepend(alert);
    }
    alert.textContent = message;
  }
}
async function api(path, body) {
  const options = { credentials: "same-origin", headers: { accept: "application/json" } };
  let signature;
  if (body !== undefined) {
    signature = path + JSON.stringify(body);
    if (!state.pendingWrites.has(signature))
      state.pendingWrites.set(signature, crypto.randomUUID());
    options.method = "POST";
    options.headers["content-type"] = "application/json";
    options.headers["idempotency-key"] = state.pendingWrites.get(signature);
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error(
      "The response was interrupted. Retry the same action to reuse its command identity.",
    );
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("The server response could not be read. Retry the same action.");
  }
  if (!response.ok) {
    if (response.status === 401) {
      notice("Your authorization session needs to be renewed. Sign in again to continue.", true);
      setTimeout(() => {
        location.href = "/login";
      }, 1800);
    }
    throw new Error(result.error?.message || `The request was refused (${response.status}).`);
  }
  if (signature) state.pendingWrites.delete(signature);
  return result;
}
const base = () => `/api/v1/workspaces/${encodeURIComponent(state.workspace)}`;
const runPath = (runId) => `${base()}/flights/${encodeURIComponent(runId)}`;
function selectedRun() {
  return state.runs.find((run) => run.id === state.selected);
}
function rememberProofs() {
  if (!state.selected || !state.legId) return;
  const verdict = $("#verdict-id");
  const approvals = $("#approval-ids");
  if (verdict || approvals)
    state.proofDrafts.set(`${state.selected}:${state.legId}`, {
      verdictId: verdict?.value || "",
      approvalIds: approvals?.value || "",
    });
}
async function busy(button, operation) {
  if (button) button.disabled = true;
  try {
    await operation();
  } catch (error) {
    notice(error.message, true);
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}
let catalogFetch = 0;
function resetCatalog() {
  catalogFetch++;
  $("#catalog-view").replaceChildren();
}
async function refreshCatalog() {
  const host = $("#catalog-view");
  const request = ++catalogFetch;
  const workspace = state.workspace;
  host.textContent = workspace
    ? "Loading the migration inventory…"
    : "Open a workspace to see its migration inventory.";
  if (!workspace) return;
  let response;
  try {
    response = await api(`${base()}/migration/catalog`);
  } catch (error) {
    if (request === catalogFetch) host.textContent = error.message;
    return;
  }
  if (request !== catalogFetch || workspace !== state.workspace) return;
  const { catalog, receipt } = response;
  const { counts } = receipt;
  host.innerHTML = `
    <div class="runner-overview">${[
      ["Products", counts.products],
      ["Systems", counts.systems],
      ["Components", counts.components],
      ["Repositories", counts.repositories],
      ["Workloads", counts.workloads],
    ]
      .map(([name, count]) => `<div><strong>${escape(count)}</strong><span>${name}</span></div>`)
      .join("")}</div>
    <div class="catalog-heading"><div><h2>Atlas inventory</h2>
    <p>Imported ${escape(date(receipt.importedAt))} · ${escape(counts.projects)} Kanbanger projects · ${escape(counts.schedules)} schedules</p></div>
    <a href="${escape(base())}/migration/catalog" class="quiet">View receipt and JSON ↗</a></div>
    <p class="muted">Forgejo snapshots show candidate repositories. Importing them leaves delivery writers and execution unchanged.</p>
    <div class="catalog-heading"><input id="catalog-search" type="search" aria-label="Search migration inventory" placeholder="Search products, projects, repos, Workers or IDs">
    <label><input id="catalog-review" type="checkbox"> Needs review</label>
    <span class="muted" id="catalog-result" role="status"></span></div><div id="catalog-products"></div>`;
  const repos = new Map(catalog.repositories.map((repo) => [repo.repositoryId, repo]));
  const products = catalog.products.map((product) => {
    let flagged = false;
    const sections = product.systems
      .map((system) => {
        const rows = [];
        const add = (kind, label, description, problem) => {
          if (problem) flagged = true;
          rows.push(
            `<li><span class="muted">${escape(kind)}</span><strong>${escape(label)}</strong><span>${escape(description)}${problem ? `<span class="catalog-problem">${escape(problem)}</span>` : ""}</span></li>`,
          );
        };
        add(
          "System",
          system.ref,
          system.projectId ? `${system.projectName ?? "Kanbanger"} · ${system.projectId}` : "",
          system.projectId ? "" : "Missing planning link",
        );
        for (const c of catalog.components.filter((c) => c.system === system.ref)) {
          const source = repos.get(c.repositoryId);
          add(
            "Component",
            c.component,
            `${source?.legacyPath ?? ""} · ${c.id}`,
            source ? "" : "Missing repository link",
          );
        }
        for (const r of catalog.repositories.filter((r) => r.system === system.ref)) {
          add(
            "Repository",
            r.candidate?.path ?? r.legacyPath,
            `${r.requestedBranch} · ${r.candidate?.head ?? "No head"} · ${r.repositoryId}`,
            r.blockers.join(", "),
          );
        }
        for (const w of catalog.workloads.filter((w) => w.system === system.ref)) {
          const name = w.script ?? w.hostService ?? w.name;
          const cadence =
            w.type === "schedule"
              ? ` · ${w.schedule} (${w.active ? "active" : "inactive"} at source)`
              : "";
          add(
            w.type,
            name,
            `${w.component} · ${w.stage}${cadence} · ${w.id}`,
            w.needsHostReview
              ? "Check host service identity"
              : w.needsScriptReview
                ? "Check Worker identity"
                : "",
          );
        }
        return `<ul>${rows.join("")}</ul>`;
      })
      .join("");
    const item = document.createElement("details");
    item.innerHTML = `<summary>${escape(product.name)} <small>${escape(product.domain)}</small>${flagged ? '<span class="catalog-problem">Needs review</span>' : ""}</summary>${sections}`;
    $("#catalog-products").append(item);
    return { item, flagged, search: item.textContent.toLowerCase() };
  });
  function filter() {
    const query = $("#catalog-search").value.trim().toLowerCase();
    const review = $("#catalog-review").checked;
    let visible = 0;
    for (const { item, flagged, search } of products) {
      item.hidden = (review && !flagged) || !search.includes(query);
      if (!item.hidden) visible++;
    }
    $("#catalog-result").textContent = `${visible} of ${products.length} products`;
  }
  $("#catalog-search").addEventListener("input", filter);
  $("#catalog-review").addEventListener("change", filter);
  filter();
}
async function refresh(quiet = false) {
  if (!state.workspace || state.loading) return;
  rememberProofs();
  state.loading = true;
  try {
    const [plans, runs, status, providers] = await Promise.all([
      api(`${base()}/plans`),
      api(`${base()}/flights`),
      api(`${base()}/status`),
      api(`${base()}/execution/providers`).catch(() => ({
        providers: [],
        configuration: "unavailable",
        dispatchEnabled: false,
        reason: "Build providers could not be loaded. Refresh to check their configuration.",
      })),
    ]);
    const prior = selectedRun();
    state.plans = plans;
    state.runs = runs;
    if (!runs.some((run) => run.id === state.selected)) {
      state.selected = runs[0]?.id ?? null;
      state.legId = null;
      state.binding = null;
    }
    if (prior && selectedRun()?.version !== prior.version) state.binding = null;
    render();
    renderIntegrations(status);
    if (!$("#runners-view").hidden) await refreshFleet(true);
    renderExecutionProviders(providers);
    $("#updated").textContent =
      `Updated ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
    $("#connection").textContent =
      `${state.workspace} · Authorized records · Up to 50 recent flights`;
    $("#refresh").disabled = false;
    $("#new-plan").disabled = !state.canWrite;
    $("#new-flight").disabled = !state.canWrite || !plans.length;
    if (!quiet) notice("");
  } catch (error) {
    if (!quiet) notice(error.message, true);
    else $("#connection").textContent = `Refresh paused: ${error.message}`;
  } finally {
    state.loading = false;
  }
}
function render() {
  const counts = [
    state.runs.length,
    state.runs.filter((run) => run.status === "running").length,
    state.runs.filter((run) => ["held", "cancelling"].includes(run.status)).length,
    state.runs.filter((run) => run.status === "succeeded").length,
  ];
  $("#metrics")
    .querySelectorAll("strong")
    .forEach((node, index) => {
      node.textContent = counts[index];
    });
  $("#flight-list").innerHTML = state.runs.length
    ? state.runs
        .map(
          (run) =>
            `<button class="flight-card ${run.id === state.selected ? "selected" : ""}" data-select-run="${escape(run.id)}"><div class="flight-card-top"><div><h3>${escape(run.plan.name)}</h3><p>${escape(run.id)}</p></div>${badge(run.status)}</div><div class="flight-card-meta"><span class="mini-legs" aria-label="Leg states">${run.legs.map((leg) => `<i class="${escape(leg.current.status)}" title="${escape(leg.id)}: ${escape(leg.current.status)}"></i>`).join("")}</span><span class="muted">v${run.version}</span></div><p>${escape(date(run.updatedAt))}</p></button>`,
        )
        .join("")
    : `<div class="empty"><span class="empty-icon">↗</span><h2>No flights yet.</h2><p>Publish a Flight Plan, then create a flight with its exact specification, source and artifact inputs.</p></div>`;
  renderDetail();
  $("#plan-list").innerHTML = state.plans.length
    ? state.plans
        .map(
          (plan) =>
            `<article class="plan-card"><p class="eyebrow">PUBLISHED REVISION</p><h2>${escape(plan.name)}</h2><p>${escape(plan.id)} · ${plan.maxConcurrentLegs} concurrent ${plan.maxConcurrentLegs === 1 ? "leg" : "legs"}</p><code title="${escape(plan.revision)}">${escape(plan.revision)}</code><ol>${plan.legs.map((leg) => `<li>${escape(leg.name)} <span>· ${escape(leg.kind)} · ${escape(leg.clearance.mode)}</span></li>`).join("")}</ol><details><summary>Plan definition</summary><pre>${escape(JSON.stringify(plan, null, 2))}</pre></details></article>`,
        )
        .join("")
    : `<div class="empty"><h2>Your first Flight Plan starts here.</h2><p>Plan revisions are immutable. Each flight records exactly which revision it follows.</p></div>`;
}
function actionButton(type, label, enabled) {
  return `<button class="${type === "cancel" ? "danger" : "secondary"}" data-command="${type}" ${enabled && state.canWrite ? "" : "disabled"}>${label}</button>`;
}
function renderDetail() {
  const run = selectedRun();
  if (!run) {
    $("#flight-detail").innerHTML =
      '<div class="empty"><span class="empty-icon">⌘</span><h2>Select a flight.</h2><p>Clearance, execution receipts and event history appear here.</p></div>';
    return;
  }
  if (!run.legs.some((leg) => leg.id === state.legId))
    state.legId =
      run.legs.find((leg) => ["ready", "running", "unknown"].includes(leg.current.status))?.id ??
      run.legs[0]?.id;
  const leg = run.legs.find((leg) => leg.id === state.legId);
  const definition = run.plan.legs.find((candidate) => candidate.id === state.legId);
  const facts = [
    [
      "Specification",
      `${run.inputs.specification.authority}:${run.inputs.specification.id}@${run.inputs.specification.revision}`,
    ],
    ["Repository", run.inputs.candidate.repositoryId],
    ["Head commit", run.inputs.candidate.headRevision],
    ["Tree digest", run.inputs.candidate.treeDigest],
    ["Artifact", run.inputs.artifact?.digest ?? "Waiting for a registered build artifact"],
    ["Configuration", run.inputs.configurationDigest],
    ["Plan revision", run.plan.revision],
    ["Started by", `${run.initiatedBy.issuer} · ${run.initiatedBy.subject}`],
  ];
  $("#flight-detail").innerHTML =
    `<div class="detail-head"><div><p class="eyebrow">FLIGHT · VERSION ${run.version}</p><h2>${escape(run.plan.name)}</h2><p>${escape(run.id)} · Started ${escape(date(run.createdAt))}</p></div>${badge(run.status)}</div><div class="run-actions">${actionButton("hold", "Hold flight", run.status === "running")}${actionButton("resume", "Resume", run.status === "held")}${actionButton("cancel", "Cancel remaining work", !["succeeded", "cancelled", "cancelling"].includes(run.status))}</div><h3 class="section-label">Legs · ${run.legs.filter((leg) => leg.current.status === "succeeded").length}/${run.legs.length} observed complete</h3><div class="leg-list">${run.plan.legs
      .map((spec, index) => {
        const attempt = run.legs.find((leg) => leg.id === spec.id).current;
        return `<button class="leg-row ${spec.id === state.legId ? "selected" : ""}" data-select-leg="${escape(spec.id)}"><span class="leg-number">${String(index + 1).padStart(2, "0")}</span><span><span class="leg-name">${escape(spec.name)}</span><span class="leg-sub">${escape(spec.kind)}${spec.environmentId ? ` · ${escape(spec.environmentId)}` : ""} · Attempt ${attempt.attempt}${spec.dependsOn.length ? ` · After ${escape(spec.dependsOn.join(", "))}` : ""}</span></span>${badge(attempt.status)}</button>`;
      })
      .join(
        "",
      )}</div>${leg ? renderLeg(run, leg, definition) : ""}<details><summary>Exact flight inputs</summary><dl class="facts">${facts.map(([key, value]) => `<dt>${escape(key)}</dt><dd><code>${escape(value)}</code></dd>`).join("")}</dl></details><h3 class="section-label">Audit history · durable event sequence</h3><ol class="events">${[
      ...run.events,
    ]
      .reverse()
      .map(
        (event) =>
          `<li><span class="sequence">${event.sequence}</span><span>${escape(event.type.replaceAll(".", " "))}${event.legId ? ` · ${escape(event.legId)}` : ""}<small>${escape(event.actor.subject)}${event.references.length ? ` · ${escape(event.references.map((reference) => (reference.length > 60 ? short(reference, 26) : reference)).join(" · "))}` : ""}</small></span><time datetime="${new Date(event.occurredAt).toISOString()}">${escape(date(event.occurredAt))}</time></li>`,
      )
      .join("")}</ol>`;
}
function renderLeg(run, leg, spec) {
  const current = leg.current;
  const clearance = current.clearance;
  const draft = state.proofDrafts.get(`${run.id}:${leg.id}`) ?? {
    verdictId: clearance?.verdictId ?? "",
    approvalIds: clearance?.approvalIds.join(", ") ?? "",
  };
  const binding =
    state.binding?.subject.leg.id === leg.id
      ? state.binding
      : clearance
        ? { subject: clearance.subject, subjectDigest: clearance.subjectDigest }
        : null;
  const waiting = ["waiting", "ready"].includes(current.status);
  const fresh = clearance?.status === "granted" && clearance.expiresAt > Date.now();
  const receipt = current.receipt;
  const actions = waiting
    ? `<button type="button" class="secondary" id="resolve-binding">Resolve current binding</button>${actionButton("grant", "Grant clearance", run.status === "running" && !!binding && (!clearance || clearance.status === "revoked"))}${actionButton("dispatch", "Dispatch leg", run.status === "running" && fresh)}${actionButton("revoke", "Revoke clearance", clearance?.status === "granted")}`
    : current.status === "failed"
      ? actionButton(
          "retry",
          "Retry as a new attempt",
          receipt?.effects === "none" && current.attempt < spec.maxAttempts,
        )
      : "";
  return `<section class="leg-panel"><div class="leg-panel-header"><h3>${escape(spec.name)}</h3>${badge(clearance?.status ?? "no clearance")}</div><p>${escape(spec.adapter.id)} @ ${escape(spec.adapter.revision)} · ${spec.clearance.maxAgeSeconds}s proof freshness</p><div class="clearance-rule">${spec.clearance.mode === "manual" ? `${spec.clearance.requiredApprovals} distinct reviewer${spec.clearance.requiredApprovals === 1 ? "" : "s"} required` : "No manual approval requirement"} · ${spec.requiredChecks.length ? `Verify checks: ${escape(spec.requiredChecks.join(", "))}` : "No verification checks configured for this leg"}</div>${clearance ? `<p>Clearance expires ${escape(date(clearance.expiresAt))}${clearance.expiresAt <= Date.now() && clearance.status === "granted" ? " · Expired; revoke and evaluate again." : ""}</p>` : ""}${binding ? `<div class="binding-digest">${escape(binding.subjectDigest)}</div><details><summary>Bound input tuple</summary><pre>${escape(JSON.stringify(binding.subject, null, 2))}</pre><button class="quiet" id="copy-binding" type="button">Copy subject and digest</button></details>` : "<p>Resolve this leg’s binding after its dependencies have observed successful receipts.</p>"}${waiting ? `<div class="form-grid">${spec.requiredChecks.length ? `<label>Verify verdict ID<input id="verdict-id" placeholder="Immutable verdict reference" value="${escape(draft.verdictId)}" autocomplete="off"></label>` : ""}${spec.clearance.mode === "manual" ? `<label>OpenApproval receipt IDs<input id="approval-ids" placeholder="Comma-separated receipt IDs" value="${escape(draft.approvalIds)}" autocomplete="off"></label>` : ""}</div>` : ""}<div class="button-row">${actions}</div>${receipt ? `<div class="receipt"><h3>Observed execution receipt</h3><p>${badge(receipt.status)} · Effects: ${escape(receipt.effects)}</p><p>${escape(receipt.details)}</p><p class="code">${escape(receipt.externalReference)}</p><p class="hint">Observed ${escape(date(receipt.observedAt))} · ${escape(receipt.id)}</p><details><summary>Immutable receipt</summary><pre>${escape(JSON.stringify(receipt, null, 2))}</pre></details></div>` : current.status === "running" ? "<p>Execution is in progress. The bridge will reconcile the same operation identity until it has an authoritative outcome.</p>" : ""}${["unknown", "running"].includes(current.status) ? `<form id="receipt-form"><label>Reconcile a trusted executor receipt<input name="receiptId" placeholder="Immutable executor receipt ID" required></label><button class="secondary" ${state.canWrite ? "" : "disabled"}>Resolve and record receipt</button></form>` : ""}${current.status === "failed" && receipt?.effects !== "none" ? '<p class="hint">This attempt has external effects. Automatic retry and target reuse stay blocked; the executor needs an explicit recovery procedure.</p>' : ""}${leg.history.length || current.clearanceHistory.length ? `<details><summary>Prior attempts and clearances</summary><pre>${escape(JSON.stringify({ attempts: leg.history, clearances: current.clearanceHistory }, null, 2))}</pre></details>` : ""}</section>`;
}

const pct = (part, whole) =>
  whole > 0 ? Math.min(100, Math.max(0, Math.round((100 * part) / whole))) : 0;
const quantity = (value, unit = "MiB") =>
  Number.isFinite(value) ? `${Math.round(value).toLocaleString()} ${unit}` : "—";
function runnerMeter(label, used, total, detail) {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0)
    return `<div class="runner-meter"><div><span>${escape(label)}</span><span class="muted">No measurement</span></div></div>`;
  const usage = pct(used, total);
  return `<div class="runner-meter"><div><span>${escape(label)}</span><span class="muted">${usage}% · ${escape(detail)}</span></div><div class="runner-meter-track" role="progressbar" aria-label="${escape(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${usage}"><div class="${usage > 90 ? "critical" : usage > 75 ? "elevated" : ""}" style="width:${usage}%"></div></div></div>`;
}
async function refreshFleet(quiet = true) {
  if (!state.workspace) return;
  try {
    state.fleet = await api(`${base()}/fleet`);
    state.fleetError = null;
  } catch (error) {
    state.fleet = null;
    state.fleetError = error.message;
    if (!quiet) notice(error.message, true);
  }
  renderRunnerFleet();
}
function renderRunnerFleet() {
  const overview = $("#runner-overview");
  const list = $("#runner-list");
  const audit = $("#runner-audit");
  if (!overview || !list || !audit) return;
  if (!state.workspace) {
    overview.innerHTML =
      "<p class='muted'>Choose a workspace to inspect its physical compute and native test runners.</p>";
    list.replaceChildren();
    audit.replaceChildren();
    return;
  }
  if (!state.fleet) {
    overview.innerHTML = `<p class="muted">${escape(state.fleetError || "Fleet telemetry has not been loaded.")}</p>`;
    list.replaceChildren();
    audit.replaceChildren();
    return;
  }
  const hosts = state.fleet.runners;
  const healthy = hosts.filter((host) => host.status === "healthy").length;
  const unavailable = hosts.filter((host) => host.status !== "healthy").length;
  overview.innerHTML = `
    <div><strong>${hosts.length}</strong><span>Registered</span></div>
    <div><strong>${healthy}</strong><span>Schedulable</span></div>
    <div><strong>${unavailable}</strong><span>Degraded or offline</span></div>
    <div><strong>${state.fleet.activeReservations}</strong><span>Active reservations</span></div>
    <div><strong>${state.fleet.reconcilingReservations}</strong><span>Cleanup required</span></div>
  `;
  list.innerHTML = hosts.length
    ? hosts
        .map((host) => {
          const m = host.metrics;
          const c = host.capacity;
          const free = host.allocatable;
          return `<article class="runner-card">
          <div class="runner-card-top"><div><h3>${escape(host.id)}</h3><p class="muted">${escape(host.provider)} · ${escape(host.os)} ${escape(host.osVersion)} · ${escape(host.arch)} · ${escape(host.pool)}</p></div><span class="runner-status ${escape(host.status)}">${escape(host.status)}</span></div>
          ${host.reason ? `<p class="runner-reason">${escape(host.reason)}</p>` : ""}
          ${runnerMeter("CPU", m ? m.cpuUtilization * 100 : Number.NaN, 100, `${quantity(free.cpuMillicores, "mCPU")} allocatable`)}
          ${runnerMeter("Memory", m ? c.memoryMiB - m.memoryAvailableMiB : Number.NaN, c.memoryMiB, `${quantity(free.memoryMiB)} allocatable`)}
          ${runnerMeter("Scratch disk", m ? c.scratchMiB - m.scratchAvailableMiB : Number.NaN, c.scratchMiB, `${quantity(free.scratchMiB)} allocatable`)}
          <div class="runner-meta"><span>${host.outstanding} reservations</span><span>${m ? `Disk I/O ${pct(m.diskIoUtilization * 100, 100)}%` : "No disk I/O reading"}</span><span>${host.observedAt ? `Last seen ${escape(date(host.observedAt))}` : "Never reported"}</span></div>
          <div class="runner-capabilities">${host.capabilities.map((capability) => `<span>${escape(capability)}</span>`).join("")}</div>
          <button class="quiet runner-history" data-runner-history="${escape(host.id)}">Recent samples</button><div class="runner-history-results" data-runner-results="${escape(host.id)}"></div>
        </article>`;
        })
        .join("")
    : '<div class="empty"><span class="empty-icon">▦</span><h2>No enrolled runners.</h2><p>Provision a trusted machine identity and submit authenticated capacity telemetry before Runway can admit native compute.</p></div>';
  audit.innerHTML = `<div class="section-heading"><h2>Fleet event history</h2><button class="quiet" id="runner-audit-refresh">Load audited events</button></div><div id="runner-audit-results">${
    state.fleetEvents
      ? state.fleetEvents
          .map(
            (event) =>
              `<div class="runner-event"><span>${escape(event.type)}</span><span>${escape(event.runnerId)}</span><span class="muted">${escape(date(event.recordedAt))}</span></div>`,
          )
          .join("")
      : "<p class='muted'>Load recorded admission, reservation and cleanup transitions. Heartbeat samples are available per runner.</p>"
  }</div>`;
}

function renderExecutionProviders(catalog) {
  const node = $("#execution-status");
  node.hidden = false;
  const providers = catalog.providers || [];
  const summary =
    catalog.configuration === "unavailable"
      ? "Configuration unavailable"
      : `${providers.length} registered · ${catalog.dispatchEnabled ? "Dispatch enabled" : "Planning only"}`;
  node.innerHTML = `<strong>Build providers</strong><span>${summary}</span>${providers.map((provider) => `<div class="integration"><span>${escape(provider.id)}</span><span>${escape(provider.kind)}</span></div>${provider.fleet ? `<p>${escape(provider.fleet.hosting)} · ${escape(provider.fleet.nodeNetwork)} · ${escape(provider.fleet.lane)}<br>Scheduler: ${escape(provider.fleet.scheduler)} · ${escape(provider.fleet.admission)}<br>Registered profile; live inventory unconnected.</p><a href="${escape(base())}/execution/fleets/${encodeURIComponent(provider.id)}/adoption">Inspect fleet adoption plan</a>` : ""}`).join("")}<p>${escape(catalog.reason)}</p><a href="/prototype/execution.html">Explore Cloudflare Builds, private fleet and migration</a> · <a href="/prototype/execution.html#fleet">Hetzner fleet</a>`;
}
function renderIntegrations(status) {
  $("#integration-status").hidden = false;
  $("#integration-status").innerHTML = `<strong>Service bindings</strong>${[
    ["Kanbanger", status.kanbangerConfigured],
    ["Verify", status.verificationConnected],
    ["OpenApproval", status.approvalConnected],
    ["Executor", status.executorConnected],
    ["Bazel executor", status.bazelExecutorConnected],
    ["Event sink", status.eventSinkConnected],
  ]
    .map(
      ([name, configured]) =>
        `<div class="integration ${configured ? "configured" : ""}"><i></i>${name}<span>${configured ? "Configured" : "Not connected"}</span></div>`,
    )
    .join(
      "",
    )}<span>${status.activeOperations} active operations · ${status.pendingEvents}${status.pendingEvents === 100 ? "+" : ""} pending events</span>`;
}
async function command(type, button) {
  rememberProofs();
  const run = selectedRun();
  if (!run) return;
  const leg = run.legs.find((leg) => leg.id === state.legId);
  if (
    type === "cancel" &&
    !confirm(
      "Cancel unstarted work? Active operations will remain tracked until their actual outcomes are known. Completed effects are retained.",
    )
  )
    return;
  const payload = { type, expectedVersion: run.version };
  if (["grant", "dispatch", "retry", "revoke"].includes(type)) payload.legId = leg.id;
  if (type === "retry") payload.expectedAttempt = leg.current.attempt;
  if (["grant", "dispatch"].includes(type)) {
    const binding =
      state.binding?.subject.leg.id === leg.id ? state.binding : leg.current.clearance;
    if (!binding) {
      notice("Resolve the current binding before requesting clearance.", true);
      return;
    }
    payload.subjectDigest = binding.subjectDigest;
    const draft = state.proofDrafts.get(`${run.id}:${leg.id}`);
    if (draft?.verdictId.trim()) payload.verdictId = draft.verdictId.trim();
    payload.approvalIds = (draft?.approvalIds ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  }
  await busy(button, async () => {
    const result = await api(`${runPath(run.id)}/commands`, payload);
    state.runs = state.runs.map((run) => (run.id === result.run.id ? result.run : run));
    state.binding = null;
    render();
    notice(
      `${type === "dispatch" ? "Dispatch admitted" : "Command recorded"} · Flight version ${result.run.version}${result.operationId ? ` · ${result.operationId}` : ""}`,
    );
    await refresh(true);
  });
}
function template(kind) {
  const policy = {
    mode: "auto",
    requiredApprovals: 0,
    policyRevision: "delivery-policy-v1",
    maxAgeSeconds: 900,
  };
  const leg = (id, name, kind, dependsOn, extra = {}) => ({
    id,
    name,
    kind,
    dependsOn,
    adapter: { id: "cloudflare-delivery", revision: "v1" },
    requiredChecks: [],
    clearance: { ...policy },
    maxAttempts: 2,
    ...extra,
  });
  return kind === "source"
    ? [leg("source", "Inspect source candidate", "source", [])]
    : [
        leg("build", "Build immutable artifact", "build", []),
        leg("verify", "Verify candidate", "verify", ["build"]),
        leg("deploy", "Promote to staging", "deploy", ["verify"], {
          environmentId: "staging",
          requiredChecks: ["unit", "security"],
          clearance: {
            ...policy,
            mode: "manual",
            requiredApprovals: 1,
            policyRevision: "REPLACE_WITH_PUBLISHED_VERIFY_POLICY_DIGEST",
          },
        }),
        leg("observe", "Observe staging health", "observe", ["deploy"], {
          environmentId: "staging",
        }),
      ];
}
function showDialog(id) {
  const dialog = $(id);
  dialog.querySelector(".form-error")?.remove();
  dialog.showModal();
}
$("#workspace-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  resetCatalog();
  state.workspace = $("#workspace").value.trim();
  if (!$("#catalog-view").hidden) await refreshCatalog();
  state.selected = null;
  state.binding = null;
  state.fleet = null;
  state.fleetError = null;
  state.fleetEvents = null;
  const url = new URL(location.href);
  url.searchParams.set("workspace", state.workspace);
  history.replaceState(null, "", url);
  await refresh();
});
$("#refresh").addEventListener("click", () => {
  if (!$("#catalog-view").hidden) refreshCatalog();
  refresh();
});
$("#new-plan").addEventListener("click", () => {
  $("#plan-legs").value = JSON.stringify(template($("#plan-template").value), null, 2);
  showDialog("#plan-dialog");
});
$("#plan-template").addEventListener("change", () => {
  $("#plan-legs").value = JSON.stringify(template($("#plan-template").value), null, 2);
});
$("#new-flight").addEventListener("click", () => {
  $("#start-plan").innerHTML = state.plans
    .map(
      (plan, index) =>
        `<option value="${index}">${escape(plan.name)} · ${escape(short(plan.revision))}</option>`,
    )
    .join("");
  $("#start-id").value = `flight-${crypto.randomUUID()}`;
  $("#start-specification").value = JSON.stringify(
    {
      workspaceId: state.workspace,
      authority: "kanbanger",
      kind: "specification",
      id: "",
      revision: "",
    },
    null,
    2,
  );
  showDialog("#start-dialog");
});
$("#plan-form").addEventListener("submit", (event) => {
  event.preventDefault();
  busy(event.submitter, async () => {
    const fields = new FormData(event.target);
    const legs = JSON.parse(fields.get("legs"));
    for (const leg of legs)
      if (leg.clearance?.policyRevision === "REPLACE_WITH_PUBLISHED_VERIFY_POLICY_DIGEST") {
        const revision = fields.get("verifyPolicyRevision").trim();
        if (!/^sha256:[a-f0-9]{64}$/.test(revision))
          throw new Error(
            "Choose the exact published Verify policy digest for this template's required checks.",
          );
        leg.clearance.policyRevision = revision;
      }
    const plan = await api(`${base()}/plans`, {
      workspaceId: state.workspace,
      id: fields.get("planId").trim(),
      name: fields.get("name").trim(),
      maxConcurrentLegs: Number(fields.get("concurrency")),
      legs,
    });
    $("#plan-dialog").close();
    await refresh();
    notice(`Published ${plan.name} · ${plan.revision}`);
  });
});
$("#start-form").addEventListener("submit", (event) => {
  event.preventDefault();
  busy(event.submitter, async () => {
    const fields = new FormData(event.target);
    const plan = state.plans[Number(fields.get("plan"))];
    const result = await api(`${base()}/flights`, {
      planId: plan.id,
      planRevision: plan.revision,
      runId: fields.get("runId").trim(),
      inputs: {
        specification: JSON.parse(fields.get("specification")),
        candidate: {
          repositoryId: fields.get("repositoryId").trim(),
          baseRevision: fields.get("baseRevision").trim(),
          headRevision: fields.get("headRevision").trim(),
          treeDigest: fields.get("treeDigest").trim(),
        },
        configurationDigest: fields.get("configurationDigest").trim(),
        artifact: JSON.parse(fields.get("artifact")),
      },
    });
    $("#start-dialog").close();
    state.selected = result.run.id;
    await refresh();
    notice(`Flight created · ${result.run.id}. Its legs are waiting for clearance.`);
  });
});
document.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.close) $(`#${button.dataset.close}`).close();
  if (button.dataset.selectRun) {
    rememberProofs();
    state.selected = button.dataset.selectRun;
    state.legId = null;
    state.binding = null;
    render();
    if (matchMedia("(max-width:720px)").matches)
      $("#flight-detail").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  if (button.dataset.selectLeg) {
    rememberProofs();
    state.legId = button.dataset.selectLeg;
    state.binding = null;
    renderDetail();
  }
  if (button.id === "runner-audit-refresh")
    await busy(button, async () => {
      state.fleetEvents = await api(`${base()}/fleet/events?after=0`);
      renderRunnerFleet();
    });
  if (button.dataset.runnerHistory)
    await busy(button, async () => {
      const hostId = button.dataset.runnerHistory;
      const samples = await api(
        `${base()}/fleet/runners/${encodeURIComponent(hostId)}/samples?limit=20`,
      );
      const panel = [...document.querySelectorAll("[data-runner-results]")].find(
        (element) => element.dataset.runnerResults === hostId,
      );
      if (panel)
        panel.innerHTML = samples.length
          ? samples
              .map(
                (sample) =>
                  `<p><strong>${escape(date(sample.observedAt))}</strong>   CPU ${pct(sample.metrics.cpuUtilization * 100, 100)}%   RAM available ${quantity(sample.metrics.memoryAvailableMiB)}   Disk free ${quantity(sample.metrics.scratchAvailableMiB)}</p>`,
              )
              .join("")
          : "<p class='muted'>No sampled telemetry.</p>";
    });
  if (button.dataset.command) await command(button.dataset.command, button);
  if (button.id === "resolve-binding")
    await busy(button, async () => {
      rememberProofs();
      state.binding = await api(
        `${runPath(state.selected)}/legs/${encodeURIComponent(state.legId)}/binding`,
      );
      renderDetail();
      notice(
        "Current input tuple resolved. Obtain Verify and approval receipts for this exact digest.",
      );
    });
  if (button.id === "copy-binding")
    await busy(button, async () => {
      const run = selectedRun();
      const clearance = run.legs.find((leg) => leg.id === state.legId).current.clearance;
      const binding = state.binding ?? {
        subject: clearance.subject,
        subjectDigest: clearance.subjectDigest,
      };
      await navigator.clipboard.writeText(JSON.stringify(binding, null, 2));
      notice("Subject and digest copied.");
    });
});
document.addEventListener("submit", (event) => {
  if (event.target.id !== "receipt-form") return;
  event.preventDefault();
  busy(event.submitter, async () => {
    const run = selectedRun();
    await api(`${runPath(run.id)}/receipts`, {
      legId: state.legId,
      receiptId: new FormData(event.target).get("receiptId").trim(),
      expectedVersion: run.version,
    });
    await refresh();
    notice("Authoritative executor receipt recorded.");
  });
});
for (const tab of ["flights", "plans", "runners", "catalog"])
  $(`#${tab}-tab`).addEventListener("click", async () => {
    for (const item of ["flights", "plans", "runners", "catalog"]) {
      $(`#${item}-tab`).setAttribute("aria-selected", String(item === tab));
      $(`#${item}-view`).hidden = item !== tab;
    }
    if (tab === "runners") await refreshFleet(false);
    if (tab === "catalog") await refreshCatalog();
  });
try {
  const profile = await api("/api/me");
  state.actor = profile.actor;
  state.canWrite = profile.scopes.includes("flightdeck:write");
  $("#identity").textContent = profile.actor.subject;
  $("#session-expiry").textContent = `Session expires ${date(profile.expiresAt)}`;
  const workspace = new URLSearchParams(location.search).get("workspace");
  if (workspace) {
    $("#workspace").value = workspace;
    state.workspace = workspace;
    await refresh();
  }
} catch (error) {
  notice(error.message, true);
}
setInterval(() => {
  if (!document.hidden && !document.querySelector("dialog[open]")) refresh(true);
}, 5000);
