/* Durable orchestration domain. No Cloudflare or Node imports: run the same code in tests and Workers. */
export class DomainError extends Error {
  constructor(code, message, status = 400, details = {}) {
    super(message);
    this.name = "DomainError";
    Object.assign(this, { code, status, details });
  }
}
export const DIGEST = /^sha256:[a-f0-9]{64}$/;
const GIT_OID = /^[a-f0-9]{40}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const MAX_EVENTS = 300;
export const LEASE_MS = 60_000;
export const CLAIM_MS = 30_000;
export const POLL_MS = 2_000;
export const PLUGINS = Object.freeze(
  ["bep", "profile", "junit", "artifact-manifest"].map((id) => ({
    id,
    version: "1",
    kind: "evidence-collector",
  })),
);
export const PROFILES = Object.freeze([
  {
    id: "fast-feedback",
    label: "Fast feedback",
    command: "test",
    bazelVersion: "9.3.3",
    options: { compilationMode: "fastbuild", remoteDownloadOutputs: "minimal", keepGoing: true },
    limits: { timeoutSeconds: 900, maxAttempts: 1 },
  },
  {
    id: "balanced",
    label: "Balanced",
    command: "test",
    bazelVersion: "9.3.3",
    options: { compilationMode: "fastbuild", remoteDownloadOutputs: "toplevel", keepGoing: true },
    limits: { timeoutSeconds: 1800, maxAttempts: 2 },
  },
  {
    id: "release",
    label: "Release",
    command: "test",
    bazelVersion: "9.3.3",
    options: { compilationMode: "opt", remoteDownloadOutputs: "toplevel", keepGoing: false },
    limits: { timeoutSeconds: 3600, maxAttempts: 1 },
  },
]);
export const defaults = () => ({
  schemaVersion: 1,
  profileId: "balanced",
  command: "test",
  profiles: PROFILES,
  plugins: PLUGINS,
  mandatoryEvidence: ["complete-bep", "registered-artifact-manifest"],
  sourceLimits: {
    files: 512,
    totalBytes: 4 * 1024 * 1024,
    fileBytes: 256 * 1024,
    utf8Only: true,
    requireComplete: true,
  },
});
const fail = (message, code = "INVALID_INPUT", status = 400) => {
  throw new DomainError(code, message, status);
};
export function record(value, name) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    fail(`${name} must be a JSON object`);
  return value;
}
export function exact(value, keys, name) {
  record(value, name);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.join("|") !== expected.join("|"))
    fail(`${name} must contain exactly: ${keys.join(", ")}`);
  return value;
}
export function identifier(value, name = "id") {
  if (typeof value !== "string" || !ID.test(value)) fail(`${name} is invalid`);
  return value;
}
export function executorId(value, name = "id") {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,255}$/.test(value))
    fail(`${name} is invalid`);
  return value;
}
function string(value, name, max = 512) {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > max ||
    [...value].some((character) => character.charCodeAt(0) < 32)
  )
    fail(`${name} is invalid`);
  return value;
}
function integer(value, name, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(`${name} is out of range`);
  return value;
}
export function digest(value, name = "digest") {
  if (!DIGEST.test(value)) fail(`${name} must be a lowercase SHA-256 digest`);
  return value;
}
function choice(value, options, name) {
  if (!options.includes(value)) fail(`${name} is invalid`);
  return value;
}
function list(value, name, max = 128) {
  if (!Array.isArray(value) || value.length > max) fail(`${name} must be a bounded array`);
  return value;
}
function unique(values, name) {
  if (new Set(values).size !== values.length) fail(`${name} must not contain duplicates`);
}

export function canonical(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail("Non-finite numbers are not JSON");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length)
      fail("Sparse or decorated arrays are not canonical JSON");
    return "[" + value.map(canonical).join(",") + "]";
  }
  record(value, "canonical value");
  return (
    "{" +
    Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",") +
    "}"
  );
}
export async function sha256(value) {
  const bytes = typeof value === "string" ? value : canonical(value);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bytes));
  return "sha256:" + [...new Uint8Array(hash)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export async function scopedId(prefix, workspaceId, key) {
  identifier(workspaceId, "workspaceId");
  (prefix === "op_" ? executorId : identifier)(key, "idempotencyKey");
  return prefix + (await sha256({ workspaceId, key })).slice(7, 39);
}

export function validateSpec(spec) {
  exact(
    spec,
    [
      "schemaVersion",
      "source",
      "command",
      "targets",
      "profileId",
      "bazelVersion",
      "toolchainImageDigest",
      "recipeDigest",
      "configurationDigest",
      "plugins",
      "options",
      "limits",
    ],
    "BuildSpec",
  );
  if (spec.schemaVersion !== 1) fail("Unsupported BuildSpec version");
  exact(
    spec.source,
    [
      "repositoryId",
      "revision",
      "treeOid",
      "manifestDigest",
      "complete",
      "fileCount",
      "totalBytes",
    ],
    "source",
  );
  identifier(spec.source.repositoryId, "source.repositoryId");
  for (const k of ["revision", "treeOid"])
    if (!GIT_OID.test(spec.source[k])) fail(`source.${k} must be the pinned Git SHA-1 OID`);
  digest(spec.source.manifestDigest, "source.manifestDigest");
  if (spec.source.complete !== true)
    fail(
      "A complete Source snapshot is required; unresolved or partial plans cannot run",
      "INCOMPLETE_SOURCE",
    );
  integer(spec.source.fileCount, "source.fileCount", 1, 512);
  integer(spec.source.totalBytes, "source.totalBytes", 1, 4 * 1024 * 1024);
  choice(spec.command, ["build", "test"], "command");
  list(spec.targets, "targets", 64);
  if (!spec.targets.length) fail("At least one Bazel target is required");
  for (const target of spec.targets)
    if (
      typeof target !== "string" ||
      target.length > 512 ||
      !/^(?:@[A-Za-z0-9_.+-]+)?\/\/[A-Za-z0-9_./:+*=-]+$/.test(target) ||
      target.split("/").some((part) => part === "." || part === "..")
    )
      fail("Invalid Bazel target; flags, traversal, and shell expressions are not targets");
  unique(spec.targets, "targets");
  choice(
    spec.profileId,
    PROFILES.map((x) => x.id),
    "profileId",
  );
  if (typeof spec.bazelVersion !== "string" || !/^\d+\.\d+\.\d+$/.test(spec.bazelVersion))
    fail("bazelVersion must be an exact release");
  for (const k of ["toolchainImageDigest", "recipeDigest", "configurationDigest"])
    digest(spec[k], k);
  list(spec.plugins, "plugins", PLUGINS.length);
  for (const plugin of spec.plugins) {
    exact(plugin, ["id", "version"], "plugin");
    if (!PLUGINS.some((x) => x.id === plugin.id && x.version === plugin.version))
      fail("Plugin revision is not registered");
  }
  unique(
    spec.plugins.map((x) => x.id),
    "plugins",
  );
  exact(spec.options, ["compilationMode", "remoteDownloadOutputs", "keepGoing"], "options");
  choice(spec.options.compilationMode, ["fastbuild", "opt", "dbg"], "compilationMode");
  choice(
    spec.options.remoteDownloadOutputs,
    ["minimal", "toplevel", "all"],
    "remoteDownloadOutputs",
  );
  if (typeof spec.options.keepGoing !== "boolean") fail("keepGoing must be boolean");
  exact(spec.limits, ["timeoutSeconds", "maxAttempts"], "limits");
  integer(spec.limits.timeoutSeconds, "timeoutSeconds", 30, 7200);
  integer(spec.limits.maxAttempts, "maxAttempts", 1, 5);
  canonical(spec);
  return spec;
}

export function validateDraft(input) {
  record(input, "requestedSpec");
  if (Object.keys(input).some((k) => !["source", "targets", "profileId", "plugins"].includes(k)))
    fail("Planning only accepts source, targets, profileId, plugins");
  record(input.source, "source");
  if (
    Object.keys(input.source).some(
      (k) => !["repositoryId", "revision", "treeOid", "manifestDigest"].includes(k),
    )
  )
    fail("Unexpected source field");
  identifier(input.source.repositoryId, "repositoryId");
  string(input.source.revision, "revision", 160);
  if (input.source.treeOid !== undefined && !GIT_OID.test(input.source.treeOid))
    fail("treeOid must be a Git SHA-1 OID");
  if (input.source.manifestDigest !== undefined)
    digest(input.source.manifestDigest, "manifestDigest");
  choice(
    input.profileId,
    PROFILES.map((x) => x.id),
    "profileId",
  );
  list(input.targets, "targets", 64);
  if (!input.targets.length) fail("At least one target is required");
  for (const target of input.targets) {
    string(target, "target", 512);
    if (
      !/^(?:@[A-Za-z0-9_.+-]+)?\/\/[A-Za-z0-9_./:+*=-]+$/.test(target) ||
      target.split("/").some((part) => part === "." || part === "..")
    )
      fail("Targets must be Bazel labels without traversal");
  }
  list(input.plugins, "plugins", PLUGINS.length);
  for (const p of input.plugins) {
    if (typeof p === "string") {
      if (!PLUGINS.some((x) => x.id === p)) fail("Unknown plugin");
    } else {
      exact(p, ["id", "version"], "plugin");
      if (!PLUGINS.some((x) => x.id === p.id && x.version === p.version))
        fail("Unknown plugin revision");
    }
  }
  unique(
    input.plugins.map((p) => (typeof p === "string" ? p : p.id)),
    "plugins",
  );
  return JSON.parse(canonical(input));
}

export function objectRef(ref, workspaceId, name = "ObjectRef") {
  exact(ref, ["workspaceId", "authority", "kind", "id", "revision"], name);
  for (const k of ["workspaceId", "authority", "kind", "id"]) executorId(ref[k], `${name}.${k}`);
  string(ref.revision, `${name}.revision`, 256);
  if (ref.workspaceId !== workspaceId) fail("Cross-workspace ObjectRef", "WORKSPACE_MISMATCH", 403);
  return ref;
}
export function artifact(value, workspaceId) {
  exact(value, ["digest", "buildRecipeDigest", "sourceTreeDigest", "manifestRef"], "artifact");
  for (const k of ["digest", "buildRecipeDigest", "sourceTreeDigest"])
    digest(value[k], `artifact.${k}`);
  objectRef(value.manifestRef, workspaceId, "artifact.manifestRef");
  return value;
}
export function validateSubject(s, workspaceId, registry) {
  exact(
    s,
    [
      "schemaVersion",
      "workspaceId",
      "runId",
      "plan",
      "leg",
      "specification",
      "candidate",
      "artifact",
      "configurationDigest",
      "environment",
      "predecessors",
      "policy",
      "requiredChecks",
    ],
    "ClearanceSubject",
  );
  if (s.schemaVersion !== 1 || s.workspaceId !== workspaceId)
    fail("Invalid subject workspace or version", "WORKSPACE_MISMATCH", 403);
  executorId(s.runId, "runId");
  executorId(s.workspaceId, "workspaceId");
  exact(s.plan, ["id", "revision"], "plan");
  executorId(s.plan.id, "plan.id");
  digest(s.plan.revision, "plan.revision");
  exact(s.leg, ["id", "attempt", "kind", "adapter"], "leg");
  executorId(s.leg.id, "leg.id");
  integer(s.leg.attempt, "leg.attempt", 1, 10);
  choice(
    s.leg.kind,
    ["source", "build", "release", "preview", "verify", "deploy", "observe", "publish"],
    "leg.kind",
  );
  exact(s.leg.adapter, ["id", "revision"], "adapter");
  executorId(s.leg.adapter.id, "adapter.id");
  string(s.leg.adapter.revision, "adapter.revision", 256);
  if (s.leg.kind !== "build")
    fail("This executor implements only build legs (including bazel test)", "UNSUPPORTED_LEG", 422);
  if (
    !registry.some(
      (x) =>
        x.id === s.leg.adapter.id &&
        x.revision === s.leg.adapter.revision &&
        x.kinds.includes("build"),
    )
  )
    fail("Adapter revision is not registered", "ADAPTER_NOT_REGISTERED", 422);
  objectRef(s.specification, workspaceId, "specification");
  if (s.specification.authority !== "kanbanger")
    fail(
      "Native Flightdeck specifications must use the kanbanger authority",
      "UNSUPPORTED_SPECIFICATION",
      422,
    );
  exact(s.candidate, ["repositoryId", "baseRevision", "headRevision", "treeDigest"], "candidate");
  identifier(s.candidate.repositoryId, "candidate.repositoryId");
  for (const k of ["baseRevision", "headRevision"])
    if (!GIT_OID.test(s.candidate[k])) fail(`candidate.${k} must be a pinned Source revision`);
  digest(s.candidate.treeDigest, "candidate.treeDigest");
  digest(s.configurationDigest, "configurationDigest");
  if (s.artifact !== null) artifact(s.artifact, workspaceId);
  if (s.environment !== null) {
    exact(s.environment, ["id", "epoch"], "environment");
    identifier(s.environment.id, "environment.id");
    integer(s.environment.epoch, "environment.epoch");
    fail(
      "Build executor does not own environment mutation or fencing; use environment:null",
      "UNSUPPORTED_ENVIRONMENT",
      422,
    );
  }
  list(s.predecessors, "predecessors", 64);
  for (const p of s.predecessors) {
    exact(p, ["legId", "attempt", "receiptDigest"], "predecessor");
    executorId(p.legId, "predecessor.legId");
    integer(p.attempt, "predecessor.attempt", 1, 10);
    digest(p.receiptDigest, "predecessor.receiptDigest");
  }
  unique(
    s.predecessors.map((x) => `${x.legId}:${x.attempt}`),
    "predecessors",
  );
  exact(s.policy, ["mode", "requiredApprovals", "policyRevision", "maxAgeSeconds"], "policy");
  choice(s.policy.mode, ["auto", "manual"], "policy.mode");
  integer(s.policy.requiredApprovals, "requiredApprovals", 0, 5);
  executorId(s.policy.policyRevision, "policyRevision");
  integer(s.policy.maxAgeSeconds, "maxAgeSeconds", 10, 86400);
  if (
    (s.policy.mode === "auto" && s.policy.requiredApprovals !== 0) ||
    (s.policy.mode === "manual" && s.policy.requiredApprovals < 1)
  )
    fail("Clearance policy approval count does not match mode");
  list(s.requiredChecks, "requiredChecks", 128);
  for (const check of s.requiredChecks) executorId(check, "requiredCheck");
  unique(s.requiredChecks, "requiredChecks");
  if (s.requiredChecks.length) digest(s.policy.policyRevision, "policyRevision");
  canonical(s);
  return s;
}
export async function validateExecute(body, workspaceId, registry) {
  exact(
    body,
    ["schemaVersion", "operationId", "workspaceId", "subjectDigest", "subject"],
    "Execute",
  );
  if (body.schemaVersion !== 1 || body.workspaceId !== workspaceId)
    fail("Invalid executor workspace or version", "WORKSPACE_MISMATCH", 403);
  executorId(body.operationId, "operationId");
  digest(body.subjectDigest, "subjectDigest");
  validateSubject(body.subject, workspaceId, registry);
  if ((await sha256(body.subject)) !== body.subjectDigest)
    fail(
      "Subject digest does not match canonical ClearanceSubject",
      "SUBJECT_DIGEST_MISMATCH",
      409,
    );
  return body;
}
export function validateResolvedOperation(result, operation) {
  exact(result, ["spec", "binding"], "resolved operation");
  validateSpec(result.spec);
  exact(
    result.binding,
    [
      "subjectDigest",
      "specification",
      "buildRecipeDigest",
      "configurationDigest",
      "sourceManifestDigest",
      "immutable",
    ],
    "binding",
  );
  const s = operation.subject,
    b = result.binding,
    spec = result.spec;
  if (
    b.immutable !== true ||
    b.subjectDigest !== operation.subjectDigest ||
    canonical(b.specification) !== canonical(s.specification) ||
    b.buildRecipeDigest !== spec.recipeDigest ||
    b.configurationDigest !== spec.configurationDigest ||
    b.sourceManifestDigest !== spec.source.manifestDigest ||
    spec.configurationDigest !== s.configurationDigest ||
    spec.source.manifestDigest !== s.candidate.treeDigest ||
    spec.source.repositoryId !== s.candidate.repositoryId ||
    spec.source.revision !== s.candidate.headRevision
  )
    fail(
      "Immutable recipe/source/configuration binding does not match admitted subject",
      "BINDING_MISMATCH",
      409,
    );
  if (s.artifact !== null)
    fail(
      "Build legs with input artifacts require an adapter implementing their exact semantics",
      "UNSUPPORTED_ARTIFACT_INPUT",
      422,
    );
  return result.spec;
}

function emit(state, type, now, data = {}) {
  state.revision++;
  state.updatedAt = now;
  state.latestSequence++;
  state.events.push({
    id: `${state.id}:${state.latestSequence}`,
    sequence: state.latestSequence,
    buildId: state.id,
    workspaceId: state.workspaceId,
    revision: state.revision,
    type,
    occurredAt: now,
    data,
  });
  if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
  state.projectionPending = true;
}
function enqueue(state, kind, now, attempt = null) {
  const id = `${state.id}:effect:${++state.effectSequence}`;
  state.outbox.push({
    id,
    kind,
    attemptId: attempt?.id ?? null,
    fence: attempt?.fence ?? null,
    generation: state.fence,
    status: "pending",
    tries: 0,
    nextAt: now,
    claimUntil: null,
    lastError: null,
  });
  return id;
}
function baseState({
  id,
  workspaceId,
  requestDigest,
  now,
  spec = null,
  specDigest = null,
  operation = null,
}) {
  return {
    schemaVersion: 1,
    id,
    workspaceId,
    requestDigest,
    revision: 0,
    spec: structuredClone(spec),
    specDigest,
    operation: structuredClone(operation),
    createdAt: now,
    updatedAt: now,
    finishedAt: null,
    phase: "queued",
    outcome: null,
    attempts: [],
    fence: 0,
    cleanup: { status: "not_required" },
    verification: { status: "not_requested" },
    release: { status: "not_evaluated" },
    latestSequence: 0,
    events: [],
    outbox: [],
    effectSequence: 0,
    commands: {},
    receipt: null,
    receipts: [],
    projectionPending: true,
    error: null,
  };
}
export function createBuild(input) {
  validateSpec(input.spec);
  const state = baseState(input);
  emit(state, "build.created", input.now);
  startAttempt(state, input.now);
  return state;
}
export function createOperation(input) {
  const state = baseState(input);
  state.phase = "preparing";
  emit(state, "operation.admitted", input.now, {
    operationId: input.operation.operationId,
    subjectDigest: input.operation.subjectDigest,
  });
  enqueue(state, "resolve_operation", input.now);
  return state;
}
export function ensureSameRequest(state, requestDigest) {
  if (state.requestDigest !== requestDigest)
    fail("Idempotency key already names different immutable inputs", "IDEMPOTENCY_CONFLICT", 409);
}
function active(state) {
  return state.attempts.at(-1);
}
function startAttempt(state, now) {
  const number = state.attempts.length + 1;
  const attempt = {
    id: `${state.id}:attempt:${number}`,
    number,
    fence: ++state.fence,
    leaseId: `${state.id}:lease:${number}`,
    leaseExpiresAt: now + LEASE_MS,
    deadlineAt: now + state.spec.limits.timeoutSeconds * 1000,
    startedAt: now,
    finishedAt: null,
    status: "preparing",
    providerReference: null,
    sourceValidated: false,
    snapshotHandle: null,
    exitCode: null,
    bepComplete: false,
    artifact: null,
    outcomeKnown: false,
    safeToRetry: false,
    cleanup: "not_required",
  };
  state.attempts.push(attempt);
  state.phase = "preparing";
  state.outcome = null;
  state.finishedAt = null;
  state.cleanup = { status: "not_required" };
  state.error = null;
  enqueue(state, "validate_source", now, attempt);
  emit(state, "attempt.created", now, { attemptId: attempt.id, fence: attempt.fence });
}
function finish(state, outcome, now, data = {}) {
  state.phase = "finished";
  state.outcome = outcome;
  state.finishedAt = now;
  const a = active(state);
  if (a) {
    a.status = outcome;
    a.finishedAt = now;
  }
  emit(state, `build.${outcome}`, now, data);
  if (state.operation && !state.outbox.some((e) => e.kind === "receipt"))
    enqueue(state, "receipt", now);
}
function revoke(state, outcome, now, reason) {
  const a = active(state);
  state.fence++;
  state.outbox = state.outbox.filter((e) => e.kind === "cancel");
  if (a) {
    // Cancellation is an independent durable effect, even if submission was in flight.
    // The runner MUST remember the lease tombstone and reject a later submission.
    a.cleanup = "pending";
    state.cleanup = { status: "pending", attemptId: a.id };
    enqueue(state, "cancel", now, a);
  }
  finish(state, outcome, now, { reason });
  if (state.operation && a) enqueue(state, "reconcile", now + POLL_MS, a);
}
export function cancelBuild(state, key, reason, now) {
  identifier(key, "idempotencyKey");
  string(reason, "reason", 256);
  const command = canonical({ kind: "cancel", reason });
  if (Object.hasOwn(state.commands, key) && state.commands[key] !== command)
    fail("Command idempotency conflict", "IDEMPOTENCY_CONFLICT", 409);
  if (Object.hasOwn(state.commands, key)) return state;
  if (state.operation)
    fail(
      "Flightdeck operation lifecycle is owned by its controller; no generic v1 cancel RPC",
      "OPERATION_OWNED",
      409,
    );
  if (state.outcome !== null) return state;
  state.commands[key] = command;
  revoke(state, "cancelled", now, reason);
  return state;
}
export function retryBuild(state, key, now) {
  identifier(key, "idempotencyKey");
  const command = canonical({ kind: "retry" });
  if (Object.hasOwn(state.commands, key) && state.commands[key] !== command)
    fail("Command idempotency conflict", "IDEMPOTENCY_CONFLICT", 409);
  if (Object.hasOwn(state.commands, key)) return state;
  if (state.operation)
    fail("Retry requires a new Flightdeck leg attempt and operation ID", "OPERATION_OWNED", 409);
  const a = active(state);
  if (
    !state.outcome ||
    state.outcome === "succeeded" ||
    !a?.safeToRetry ||
    !["not_required", "confirmed"].includes(state.cleanup.status)
  )
    fail("Retry requires a known stopped, safe terminal attempt", "RETRY_UNSAFE", 409);
  if (state.attempts.length >= state.spec.limits.maxAttempts)
    fail("Attempt budget exhausted", "ATTEMPTS_EXHAUSTED", 409);
  state.commands[key] = command;
  startAttempt(state, now);
  return state;
}
export function tick(state, now) {
  const a = active(state);
  if (!state.outcome && a && !a.outcomeKnown && now >= a.deadlineAt)
    revoke(state, "timed_out", now, "Build deadline reached; runner cleanup is tracked separately");
  else if (!state.outcome && !a?.outcomeKnown && a?.providerReference && now >= a.leaseExpiresAt) {
    state.error = {
      code: "LEASE_LOST",
      message: "Runner lease expired before an authoritative result",
    };
    revoke(state, "infra_error", now, "Runner lease lost; outcome requires reconciliation");
  }
  for (const effect of state.outbox)
    if (effect.status === "claimed" && effect.claimUntil <= now) {
      effect.status = "pending";
      effect.nextAt = now;
      effect.claimUntil = null;
    }
  return state;
}
export function claimEffect(state, now) {
  tick(state, now);
  const effect = state.outbox.find((e) => e.status === "pending" && e.nextAt <= now);
  if (!effect) return null;
  effect.status = "claimed";
  effect.tries++;
  effect.claimUntil = now + CLAIM_MS;
  const a = active(state);
  if (["submit", "poll"].includes(effect.kind) && a?.id === effect.attemptId)
    a.leaseExpiresAt = Math.min(now + LEASE_MS, a.deadlineAt);
  return structuredClone(effect);
}
export function nextAlarm(state, now) {
  const times = state.outbox.map((e) => (e.status === "claimed" ? e.claimUntil : e.nextAt));
  if (!state.outcome && active(state) && !active(state).outcomeKnown) {
    times.push(active(state).deadlineAt);
    if (active(state).providerReference) times.push(active(state).leaseExpiresAt);
  }
  if (state.projectionPending) times.push(now + 5000);
  return times.length ? Math.max(now + 50, Math.min(...times)) : null;
}
function currentEffect(state, claimed) {
  return state.outbox.find(
    (e) => e.id === claimed.id && e.status === "claimed" && e.tries === claimed.tries,
  );
}
function drop(state, id) {
  state.outbox = state.outbox.filter((e) => e.id !== id);
}
export function effectFailed(state, claimed, error, now) {
  tick(state, now);
  const effect = currentEffect(state, claimed);
  if (!effect) return false;
  effect.status = "pending";
  effect.claimUntil = null;
  effect.lastError = {
    code: error?.code || "ADAPTER_ERROR",
    message: String(error?.message || "Adapter unavailable").slice(0, 240),
  };
  effect.nextAt = now + Math.min(60_000, 1000 * 2 ** Math.min(effect.tries, 6));
  if (effect.kind === "cancel") {
    state.cleanup.status = "unconfirmed";
    const a = state.attempts.find((x) => x.id === effect.attemptId);
    if (a) a.cleanup = "unconfirmed";
  }
  if (effect.tries === 1 || effect.tries % 10 === 0)
    emit(state, "adapter.unavailable", now, { kind: effect.kind, code: effect.lastError.code });
  return true;
}
export function validateSnapshot(result, spec) {
  exact(result, ["verified", "snapshot", "snapshotHandle"], "snapshot validation");
  if (result.verified !== true || canonical(result.snapshot) !== canonical(spec.source))
    fail("Source adapter did not verify the exact complete snapshot", "SOURCE_MISMATCH", 409);
  string(result.snapshotHandle, "snapshotHandle", 1024);
  return result;
}
export function validateRunnerResult(result, a) {
  record(result, "runner result");
  for (const k of ["leaseId", "attemptId", "fence", "status", "providerReference"])
    if (!(k in result)) fail(`Runner result missing ${k}`);
  if (result.leaseId !== a.leaseId || result.attemptId !== a.id || result.fence !== a.fence)
    fail("Runner result has a stale or mismatched fencing token", "FENCE_MISMATCH", 409);
  string(result.providerReference, "providerReference", 512);
  choice(
    result.status,
    ["preparing", "running", "succeeded", "failed", "unknown"],
    "runner.status",
  );
  if (a.providerReference && a.providerReference !== result.providerReference)
    fail("Runner changed the provider identity", "PROVIDER_ID_MISMATCH", 409);
  if (["succeeded", "failed"].includes(result.status)) {
    integer(result.exitCode, "exitCode", 0, 255);
    if (typeof result.bepComplete !== "boolean" || result.processStopped !== true)
      fail("Runner terminal result requires stopped process and BEP completeness");
  }
  if (
    result.status === "succeeded" &&
    (result.exitCode !== 0 ||
      result.bepComplete !== true ||
      typeof result.manifestHandle !== "string" ||
      !result.manifestHandle)
  )
    fail(
      "Successful runner result needs exit 0, complete BEP, and manifest handle",
      "INCOMPLETE_EVIDENCE",
      409,
    );
  if (result.status === "failed" && result.exitCode === 0)
    fail("Failed runner result cannot have exit code zero");
  return result;
}
function observeRunner(state, a, result, now) {
  validateRunnerResult(result, a);
  a.providerReference = result.providerReference;
  if (result.status === "unknown") {
    enqueue(state, "poll", now + POLL_MS, a);
    emit(state, "runner.unknown", now, { attemptId: a.id });
    return;
  }
  if (result.status === "preparing" || result.status === "running") {
    if (state.phase !== result.status) {
      state.phase = result.status;
      a.status = result.status;
      emit(state, `runner.${result.status}`, now, { attemptId: a.id });
    }
    enqueue(state, "poll", now + POLL_MS, a);
    return;
  }
  a.exitCode = result.exitCode;
  a.bepComplete = result.bepComplete;
  a.outcomeKnown = true;
  a.cleanup = "confirmed";
  state.cleanup = { status: "confirmed", attemptId: a.id };
  if (result.status === "failed") {
    a.safeToRetry = true;
    finish(state, "failed", now, { exitCode: result.exitCode, bepComplete: result.bepComplete });
    return;
  }
  a.manifestHandle = result.manifestHandle;
  state.phase = "collecting";
  a.status = "collecting";
  enqueue(state, "finalize_artifact", now, a);
  emit(state, "artifact.collecting", now, { attemptId: a.id });
}
export function applyEffect(state, claimed, result, now) {
  tick(state, now);
  const effect = currentEffect(state, claimed);
  if (!effect) return false;
  const a = state.attempts.find((x) => x.id === effect.attemptId);
  if (
    !["cancel", "reconcile"].includes(effect.kind) &&
    effect.attemptId &&
    (state.outcome || active(state)?.id !== a?.id || state.fence !== effect.generation)
  ) {
    drop(state, effect.id);
    return false;
  }
  if (effect.kind === "resolve_operation") {
    if (state.outcome || state.fence !== effect.generation) {
      drop(state, effect.id);
      return false;
    }
    const spec = validateResolvedOperation(
      { spec: result.spec, binding: result.binding },
      state.operation,
    );
    if (!DIGEST.test(result.specDigest || ""))
      fail("Resolver output must carry locally computed specDigest");
    state.spec = structuredClone(spec);
    state.specDigest = result.specDigest;
    drop(state, effect.id);
    startAttempt(state, now);
    return true;
  }
  if (effect.kind === "validate_source") {
    validateSnapshot(result, state.spec);
    a.sourceValidated = true;
    a.snapshotHandle = result.snapshotHandle;
    drop(state, effect.id);
    enqueue(state, "submit", now, a);
    emit(state, "source.verified", now, { manifestDigest: state.spec.source.manifestDigest });
    return true;
  }
  if (effect.kind === "submit" || effect.kind === "poll") {
    validateRunnerResult(result, a);
    drop(state, effect.id);
    observeRunner(state, a, result, now);
    return true;
  }
  if (effect.kind === "reconcile") {
    if (!state.operation || active(state)?.id !== a?.id || state.fence !== effect.generation) {
      drop(state, effect.id);
      return false;
    }
    validateRunnerResult(result, a);
    drop(state, effect.id);
    if (["succeeded", "failed"].includes(result.status)) {
      // Readback of the SAME provider job can establish an outcome after a lost lease.
      // It never submits a replacement. Previously emitted receipts remain immutable.
      state.outcome = null;
      state.finishedAt = null;
      state.error = null;
      emit(state, "operation.reconciled", now, { providerReference: result.providerReference });
      observeRunner(state, a, result, now);
    } else {
      a.providerReference = result.providerReference;
      enqueue(state, "reconcile", now + 5000, a);
    }
    return true;
  }
  if (effect.kind === "cancel") {
    exact(
      result,
      [
        "leaseId",
        "fence",
        "revoked",
        "processStopped",
        "safeToRetry",
        "providerReference",
        ...(Object.hasOwn(result, "instanceStopped") ? ["instanceStopped"] : []),
      ],
      "cancel result",
    );
    if (
      result.leaseId !== a.leaseId ||
      result.fence !== a.fence ||
      result.revoked !== true ||
      result.processStopped !== true ||
      typeof result.safeToRetry !== "boolean" ||
      (Object.hasOwn(result, "instanceStopped") && typeof result.instanceStopped !== "boolean")
    )
      fail(
        "Runner did not confirm durable revocation and stopped process",
        "CLEANUP_UNCONFIRMED",
        409,
      );
    if (result.providerReference !== null)
      string(result.providerReference, "providerReference", 512);
    if (a.providerReference && result.providerReference !== a.providerReference)
      fail("Cancellation provider mismatch", "PROVIDER_ID_MISMATCH", 409);
    a.providerReference ??= result.providerReference;
    a.cleanup = "confirmed";
    a.safeToRetry = result.safeToRetry;
    a.snapshotHandle = null;
    state.cleanup = { status: "confirmed", attemptId: a.id };
    drop(state, effect.id);
    emit(state, "runner.cleanup_confirmed", now, { attemptId: a.id });
    return true;
  }
  if (effect.kind === "finalize_artifact") {
    exact(
      result,
      ["registered", "buildId", "attemptId", "specDigest", "artifact"],
      "artifact registration",
    );
    artifact(result.artifact, state.workspaceId);
    if (
      result.registered !== true ||
      result.buildId !== state.id ||
      result.attemptId !== a.id ||
      result.specDigest !== state.specDigest ||
      result.artifact.sourceTreeDigest !== state.spec.source.manifestDigest ||
      result.artifact.buildRecipeDigest !== state.spec.recipeDigest
    )
      fail(
        "Artifact registry did not retain the exact build/source/recipe manifest",
        "ARTIFACT_MISMATCH",
        409,
      );
    a.artifact = result.artifact;
    a.snapshotHandle = null;
    a.manifestHandle = null;
    drop(state, effect.id);
    finish(state, "succeeded", now, { artifactDigest: result.artifact.digest });
    return true;
  }
  if (effect.kind === "receipt") {
    // Hashing is asynchronous; reject an older observation after more certain readback.
    const expected =
      state.outcome === "succeeded"
        ? "succeeded"
        : state.outcome === "failed" && active(state)?.outcomeKnown
          ? "failed"
          : "unknown";
    if (!state.outcome || result.status !== expected) {
      drop(state, effect.id);
      if (state.outcome) enqueue(state, "receipt", now);
      return false;
    }
    const existing = state.receipts.find((r) => r.id === result.id);
    if (existing && existing.digest !== result.digest)
      fail("Receipt ID cannot be overwritten", "RECEIPT_CONFLICT", 409);
    if (!existing) state.receipts.push(result);
    state.receipt = result;
    drop(state, effect.id);
    emit(state, "operation.receipt_registered", now, {
      receiptId: result.id,
      digest: result.digest,
    });
    return true;
  }
  fail("Unknown durable effect", "INTERNAL_ERROR", 500);
}
export async function makeReceipt(state, now) {
  if (!state.operation || !state.outcome) fail("Receipt requires a terminal operation");
  const s = state.operation.subject,
    a = active(state),
    succeeded = state.outcome === "succeeded";
  if (!a?.providerReference)
    fail(
      "No actual runner provider reference has been observed; operation requires readback",
      "PROVIDER_NOT_OBSERVED",
      503,
    );
  const knownFailure = state.outcome === "failed" && a?.outcomeKnown;
  const receiptId =
    "receipt:" +
    (
      await sha256({ operationId: state.operation.operationId, ordinal: state.receipts.length + 1 })
    ).slice(7);
  const body = {
    id: receiptId,
    operationId: state.operation.operationId,
    workspaceId: state.workspaceId,
    runId: s.runId,
    legId: s.leg.id,
    attempt: s.leg.attempt,
    subjectDigest: state.operation.subjectDigest,
    adapter: s.leg.adapter,
    status: succeeded ? "succeeded" : knownFailure ? "failed" : "unknown",
    observedAt: now,
    artifact: succeeded ? a.artifact : null,
    environmentEpoch: null,
    externalReference: a.providerReference,
    details: succeeded
      ? "Runner exited successfully with complete BEP and an immutable registered artifact."
      : knownFailure
        ? `Runner exited with code ${a.exitCode}.`
        : "Executor outcome is not established. Reconcile this operation; do not substitute a new operation.",
    effects: succeeded ? "applied" : knownFailure ? "none" : "unknown",
  };
  return { ...body, digest: await sha256(body) };
}
export function publicBuild(state) {
  const {
    outbox: _outbox,
    events: _events,
    commands: _commands,
    requestDigest: _requestDigest,
    effectSequence: _effectSequence,
    projectionPending: _projectionPending,
    operation,
    receipt: _receipt,
    receipts: _receipts,
    fence: _fence,
    ...build
  } = state;
  build.status = state.outcome || state.phase;
  build.operationId = operation?.operationId ?? null;
  build.attempts = state.attempts.map(
    ({ snapshotHandle: _snapshotHandle, manifestHandle: _manifestHandle, ...attempt }) => attempt,
  );
  return structuredClone(build);
}
export function eventPage(state, after = 0, limit = 100) {
  integer(after, "after");
  integer(limit, "limit", 1, 100);
  const events = state.events.filter((e) => e.sequence > after).slice(0, limit),
    earliestSequence = state.events[0]?.sequence ?? 0,
    cursorExpired = after < earliestSequence - 1;
  return {
    events,
    earliestSequence,
    latestSequence: state.latestSequence,
    nextSequence: events.at(-1)?.sequence ?? after,
    cursorExpired,
    resyncRequired: cursorExpired,
  };
}
export function operationView(state) {
  if (!state.operation) fail("Operation not found", "NOT_FOUND", 404);
  return state.receipt
    ? {
        operationId: state.operation.operationId,
        status: state.receipt.status,
        receipt: state.receipt,
      }
    : { operationId: state.operation.operationId, status: "running" };
}
