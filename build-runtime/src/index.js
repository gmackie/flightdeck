import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import {
  applyEffect,
  cancelBuild,
  canonical,
  claimEffect,
  createBuild,
  createOperation,
  DomainError,
  defaults,
  effectFailed,
  ensureSameRequest,
  eventPage,
  exact,
  identifier,
  makeReceipt,
  nextAlarm,
  operationView,
  publicBuild,
  retryBuild,
  scopedId,
  sha256,
  validateDraft,
  validateExecute,
  validateResolvedOperation,
  validateSnapshot,
  validateSpec,
} from "./core.mjs";

const json = (value, status = 200) =>
  Response.json(value, {
    status,
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
const unavailable = (missingAdapters) =>
  new DomainError(
    "ADAPTER_UNAVAILABLE",
    "Execution adapters are not connected. No build was started.",
    503,
    { missingAdapters },
  );
function adapterConfigured(env, kind) {
  if (env[`${kind}_ADAPTER`]?.fetch) return true;
  try {
    const u = new URL(env[`${kind}_ADAPTER_URL`]);
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      !!env[`${kind}_ADAPTER_TOKEN`]
    );
  } catch {
    return false;
  }
}
function capabilities(env) {
  const missingAdapters = ["SOURCE", "RUNNER", "ARTIFACT"].filter(
    (k) => !adapterConfigured(env, k),
  );
  const adaptersConfigured = missingAdapters.length === 0,
    executionEnabled = env.ENABLE_EXECUTION === "true",
    qualificationMode = env.EXECUTION_MODE === "qualification",
    executionQualified = executionEnabled && !qualificationMode,
    available = adaptersConfigured && executionEnabled;
  return {
    schemaVersion: 1,
    workspaceId: env.WORKSPACE_ID,
    available,
    adaptersConfigured,
    executionEnabled,
    executionQualified,
    qualificationMode,
    missingAdapters,
    capabilities: {
      plan: true,
      start: available,
      prewarm: available && env.ENABLE_PREWARM === "true",
      cancel: true,
      retry: available,
      events: true,
      executorV1: available && executionQualified && env.EXECUTOR_V1_QUALIFIED === "true",
    },
  };
}
function requireAdapters(env) {
  const c = capabilities(env);
  if (!c.adaptersConfigured) throw unavailable(c.missingAdapters);
  if (!c.executionEnabled)
    throw new DomainError(
      "EXECUTION_NOT_ENABLED",
      "Execution is disabled until configured adapters pass conformance checks",
      503,
    );
}
function fixedWorkspace(env, value) {
  if (!env.WORKSPACE_ID)
    throw new DomainError("NOT_CONFIGURED", "WORKSPACE_ID is not configured", 503);
  identifier(env.WORKSPACE_ID, "WORKSPACE_ID");
  if (value !== env.WORKSPACE_ID)
    throw new DomainError("WORKSPACE_MISMATCH", "This runtime is bound to one workspace", 403);
  return value;
}
async function equalSecret(actual, expected) {
  if (
    typeof expected !== "string" ||
    expected.length < 32 ||
    typeof actual !== "string" ||
    actual.length > 4096
  )
    return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(expected),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(actual));
  return crypto.subtle.verify("HMAC", key, signature, new TextEncoder().encode(expected));
}
async function authorize(request, env, internal) {
  fixedWorkspace(env, env.WORKSPACE_ID);
  if (internal) return;
  if (!env.GATEWAY_TOKEN || env.GATEWAY_TOKEN.length < 32)
    throw new DomainError("NOT_CONFIGURED", "Gateway authentication is not configured", 503);
  const header = request.headers.get("authorization") || "";
  if (!header.startsWith("Bearer ") || !(await equalSecret(header.slice(7), env.GATEWAY_TOKEN)))
    throw new DomainError("UNAUTHORIZED", "A configured gateway credential is required", 401);
}
async function readJson(request, max = 128 * 1024) {
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json"))
    throw new DomainError("CONTENT_TYPE", "Expected application/json", 415);
  if (Number(request.headers.get("content-length")) > max)
    throw new DomainError("BODY_TOO_LARGE", "Request body exceeds the limit", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new DomainError("INVALID_JSON", "A JSON body is required");
  let total = 0;
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new DomainError("BODY_TOO_LARGE", "Request body exceeds the limit", 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new DomainError("INVALID_JSON", "Invalid JSON request");
  }
}
async function callAdapter(env, kind, path, body, idempotencyKey) {
  if (!adapterConfigured(env, kind)) throw unavailable([kind]);
  const service = env[`${kind}_ADAPTER`];
  const base = service
    ? `https://${kind.toLowerCase()}-adapter.internal`
    : env[`${kind}_ADAPTER_URL`].replace(/\/$/, "");
  const headers = { "content-type": "application/json", accept: "application/json" };
  if (!service) headers.authorization = `Bearer ${env[`${kind}_ADAPTER_TOKEN`]}`;
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
  const request = new Request(base + path, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
    // Workers supports follow/manual. Reject redirects without forwarding the
    // adapter credential; Node-only redirect:error fails in workerd.
    redirect: "manual",
  });
  const response = await (service ? service.fetch(request) : fetch(request));
  if (response.redirected || !response.ok) {
    await response.body?.cancel();
    throw new DomainError("ADAPTER_ERROR", `${kind} adapter returned HTTP ${response.status}`, 503);
  }
  return readJson(response, 512 * 1024);
}
function rpcStub(stub, methods) {
  return Object.fromEntries(
    methods.map((method) => [
      method,
      async (...args) => {
        const response = await stub.invoke(method, args);
        if (response.error)
          throw new DomainError(
            response.error.code,
            response.error.message,
            response.error.status,
            response.error.details,
          );
        return response.result;
      },
    ]),
  );
}
function buildStub(env, workspaceId, id) {
  identifier(id, "buildId");
  return rpcStub(env.BUILDS.getByName(`${workspaceId}:${id}`), [
    "create",
    "createExecutor",
    "read",
    "events",
    "operation",
    "receipt",
    "command",
  ]);
}
function runnerStub(env, workspaceId, id) {
  return rpcStub(env.RUNNERS.getByName(`${workspaceId}:${id}`), ["prepare", "read"]);
}
async function invokeResult(object, method, args, allowed) {
  try {
    if (!allowed.includes(method) || !Array.isArray(args))
      throw new DomainError("NOT_FOUND", "RPC method not found", 404);
    return { result: await object[method](...args) };
  } catch (e) {
    return {
      error: {
        code: e.code || "INTERNAL_ERROR",
        message: e instanceof DomainError ? e.message : "Durable operation failed",
        status: e.status || 500,
        details: e.details || {},
      },
    };
  }
}
function registry(env) {
  let rows;
  try {
    rows = JSON.parse(env.EXECUTOR_ADAPTERS || "[]");
  } catch {
    throw new DomainError("NOT_CONFIGURED", "Invalid adapter registry", 503);
  }
  if (
    !Array.isArray(rows) ||
    rows.some(
      (r) =>
        !r?.id ||
        !r.revision ||
        ["latest", "main", "master"].includes(r.revision) ||
        !Array.isArray(r.kinds),
    )
  )
    throw new DomainError(
      "NOT_CONFIGURED",
      "Adapter registry revisions must be immutable deployment revisions",
      503,
    );
  return rows;
}
function requireExecutor(env) {
  requireAdapters(env);
  if (!capabilities(env).capabilities.executorV1)
    throw new DomainError(
      "EXECUTOR_UNQUALIFIED",
      "PR69 bridge has not been qualified against deployed Source, Runner, and Artifact adapters",
      503,
    );
}

async function plan(env, workspaceId, requestedSpec) {
  validateDraft(requestedSpec);
  const c = capabilities(env),
    blockers = [],
    warnings = [];
  let spec = null,
    specDigest = null;
  if (!adapterConfigured(env, "SOURCE"))
    blockers.push({
      code: "SOURCE_UNAVAILABLE",
      message: "Source snapshot verification and immutable recipe resolution are not connected.",
    });
  else {
    try {
      const result = await callAdapter(env, "SOURCE", "/v1/build-specs/resolve", {
        workspaceId,
        requestedSpec,
      });
      exact(result, ["spec"], "resolved plan");
      validateSpec(result.spec);
      const wantedPlugins = requestedSpec.plugins.map((p) =>
        typeof p === "string" ? { id: p, version: "1" } : p,
      );
      if (
        result.spec.source.repositoryId !== requestedSpec.source.repositoryId ||
        (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(requestedSpec.source.revision) &&
          result.spec.source.revision !== requestedSpec.source.revision.toLowerCase()) ||
        result.spec.profileId !== requestedSpec.profileId ||
        canonical(result.spec.targets) !== canonical(requestedSpec.targets) ||
        canonical(result.spec.plugins) !== canonical(wantedPlugins) ||
        (requestedSpec.source.treeOid &&
          requestedSpec.source.treeOid !== result.spec.source.treeOid) ||
        (requestedSpec.source.manifestDigest &&
          requestedSpec.source.manifestDigest !== result.spec.source.manifestDigest)
      )
        throw new DomainError(
          "PLAN_MISMATCH",
          "Resolver changed requested source, targets, profile, or plugins",
          409,
        );
      const snapshot = await callAdapter(env, "SOURCE", "/v1/snapshots/validate", {
        workspaceId,
        source: result.spec.source,
      });
      validateSnapshot(snapshot, result.spec);
      spec = result.spec;
      specDigest = await sha256(spec);
    } catch (e) {
      blockers.push({
        code: e.code || "SOURCE_UNAVAILABLE",
        message: e instanceof DomainError ? e.message : "Source could not verify this plan.",
      });
    }
  }
  for (const adapter of c.missingAdapters.filter((a) => a !== "SOURCE"))
    blockers.push({
      code: `${adapter}_UNAVAILABLE`,
      message: `${adapter.toLowerCase()} adapter is not connected.`,
    });
  if (!c.executionQualified)
    blockers.push({
      code: "EXECUTION_NOT_ENABLED",
      message: "Execution is disabled until configured adapters pass conformance checks.",
    });
  return {
    schemaVersion: 1,
    ready: !!spec && !blockers.length,
    spec,
    specDigest,
    requestedSpec,
    blockers,
    warnings,
    capabilities: c.capabilities,
  };
}

async function verifyResolvedSpec(env, workspaceId, spec) {
  const requestedSpec = {
    source: {
      repositoryId: spec.source.repositoryId,
      revision: spec.source.revision,
      treeOid: spec.source.treeOid,
      manifestDigest: spec.source.manifestDigest,
    },
    targets: spec.targets,
    profileId: spec.profileId,
    plugins: spec.plugins,
  };
  const resolved = await callAdapter(env, "SOURCE", "/v1/build-specs/resolve", {
    workspaceId,
    requestedSpec,
  });
  exact(resolved, ["spec"], "resolved plan");
  validateSpec(resolved.spec);
  if (canonical(resolved.spec) !== canonical(spec))
    throw new DomainError(
      "SPEC_NOT_AUTHORIZED",
      "Submitted source, recipe, configuration, toolchain, and options do not equal the trusted immutable recipe resolution",
      409,
    );
  const snapshot = await callAdapter(env, "SOURCE", "/v1/snapshots/validate", {
    workspaceId,
    source: spec.source,
  });
  return validateSnapshot(snapshot, spec);
}

async function route(request, env, internal = false) {
  try {
    await authorize(request, env, internal);
    const url = new URL(request.url),
      path = url.pathname,
      method = request.method;
    // Only Runway's private service binding owns execution claims and receipts.
    // The Sites gateway credential authorizes the build API alone.
    const operationRead =
      /^\/v1\/workspaces\/([^/]+)\/operations\/([^/]+)(?:\/receipts\/([^/]+))?$/.exec(path);
    const operationWrite = path === "/v1/operations" && method === "POST";
    const isExecutorRoute = operationWrite || (operationRead !== null && method === "GET");
    if (
      internal !== isExecutorRoute ||
      (internal &&
        (url.origin !== "https://flightdeck-executor.internal" || url.search || url.hash))
    )
      throw new DomainError("NOT_FOUND", "Route not found", 404);
    if (method === "GET" && path === "/v1/capabilities") return json(capabilities(env));
    if (method === "GET" && path === "/v1/defaults") return json(defaults());
    if (method === "POST" && path === "/v1/plans") {
      const b = await readJson(request);
      exact(b, ["workspaceId", "spec"], "plan request");
      fixedWorkspace(env, b.workspaceId);
      return json(await plan(env, b.workspaceId, b.spec));
    }
    if (method === "POST" && path === "/v1/builds") {
      const b = await readJson(request);
      exact(b, ["workspaceId", "idempotencyKey", "spec"], "build request");
      fixedWorkspace(env, b.workspaceId);
      validateSpec(b.spec);
      identifier(b.idempotencyKey, "idempotencyKey");
      requireAdapters(env);
      const id = await scopedId("b_", b.workspaceId, b.idempotencyKey),
        specDigest = await sha256(b.spec),
        requestDigest = await sha256({ workspaceId: b.workspaceId, spec: b.spec });
      const build = await buildStub(env, b.workspaceId, id).create({
        id,
        workspaceId: b.workspaceId,
        spec: b.spec,
        specDigest,
        requestDigest,
        now: Date.now(),
      });
      return json({ build }, 202);
    }
    if (method === "GET" && path === "/v1/builds") {
      const ws = fixedWorkspace(env, url.searchParams.get("workspaceId"));
      return json({ builds: await env.BUILD_INDEX.getByName(ws).list(), cursor: null });
    }
    const buildMatch = /^\/v1\/builds\/([^/]+)(?:\/(events|cancel|retry))?$/.exec(path);
    if (buildMatch) {
      const id = decodeURIComponent(buildMatch[1]),
        action = buildMatch[2];
      if (method === "GET") {
        const ws = fixedWorkspace(env, url.searchParams.get("workspaceId")),
          stub = buildStub(env, ws, id);
        if (!action) return json({ build: await stub.read() });
        if (action === "events")
          return json(
            await stub.events(
              Number(url.searchParams.get("after") || "0"),
              Number(url.searchParams.get("limit") || "100"),
            ),
          );
      }
      if (method === "POST" && ["cancel", "retry"].includes(action)) {
        const b = await readJson(request);
        exact(
          b,
          action === "cancel"
            ? ["workspaceId", "idempotencyKey", "reason"]
            : ["workspaceId", "idempotencyKey"],
          `${action} request`,
        );
        fixedWorkspace(env, b.workspaceId);
        if (action === "retry") requireAdapters(env);
        const stub = buildStub(env, b.workspaceId, id);
        return json({ build: await stub.command(action, b.idempotencyKey, b.reason || null) });
      }
    }
    if (operationWrite) {
      requireExecutor(env);
      const body = await readJson(request);
      await validateExecute(body, env.WORKSPACE_ID, registry(env));
      const { runId, leg, artifact, specification } = body.subject;
      if (
        body.operationId !== `operation:${runId}:${leg.id}:${leg.attempt}` ||
        artifact !== null ||
        leg.adapter.id !== "bazel-build" ||
        !/^(?:sha256:[a-f0-9]{64}|[a-f0-9]{40})$/.test(leg.adapter.revision) ||
        specification.kind !== "specification" ||
        !/^[1-9]\d*$/.test(specification.revision)
      )
        throw new DomainError("INVALID_INPUT", "Expected a pinned Runway build operation", 422);
      const id = await scopedId("op_", body.workspaceId, body.operationId),
        requestDigest = await sha256(body);
      return json(
        await buildStub(env, body.workspaceId, id).createExecutor({
          id,
          workspaceId: body.workspaceId,
          requestDigest,
          operation: body,
          now: Date.now(),
        }),
        202,
      );
    }
    if (operationRead && method === "GET") {
      const ws = fixedWorkspace(env, decodeURIComponent(operationRead[1])),
        op = decodeURIComponent(operationRead[2]),
        id = await scopedId("op_", ws, op),
        stub = buildStub(env, ws, id);
      return json(
        operationRead[3]
          ? await stub.receipt(decodeURIComponent(operationRead[3]))
          : await stub.operation(),
      );
    }
    // Build-only executor never claims ownership of mutable deployment environments.
    if (/^\/v1\/workspaces\/[^/]+\/environments\//.test(path))
      throw new DomainError(
        "UNSUPPORTED_ENVIRONMENT",
        "Build executor has no environment authority",
        422,
      );
    if (path === "/v1/prewarm" && method === "POST") {
      const b = await readJson(request);
      const keys = ["workspaceId", "idempotencyKey", "spec"];
      if ("ttlSeconds" in b) keys.push("ttlSeconds");
      exact(b, keys, "prewarm request");
      fixedWorkspace(env, b.workspaceId);
      validateSpec(b.spec);
      identifier(b.idempotencyKey, "idempotencyKey");
      requireAdapters(env);
      if (env.ENABLE_PREWARM !== "true")
        throw new DomainError(
          "PREWARM_UNAVAILABLE",
          "Pooled runner prewarming is not enabled",
          503,
        );
      await verifyResolvedSpec(env, b.workspaceId, b.spec);
      const ttlSeconds = b.ttlSeconds ?? 300;
      if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > 900)
        throw new DomainError("INVALID_INPUT", "Prewarm TTL must be 60–900 seconds");
      const poolKey = {
        workspaceId: b.workspaceId,
        repositoryId: b.spec.source.repositoryId,
        toolchainImageDigest: b.spec.toolchainImageDigest,
        recipeDigest: b.spec.recipeDigest,
        configurationDigest: b.spec.configurationDigest,
      };
      const id = "p_" + (await sha256(poolKey)).slice(7, 39),
        requestDigest = await sha256({ spec: b.spec, ttlSeconds });
      return json(
        {
          prewarm: await runnerStub(env, b.workspaceId, id).prepare({
            id,
            workspaceId: b.workspaceId,
            spec: b.spec,
            idempotencyKey: b.idempotencyKey,
            requestDigest,
            ttlSeconds,
          }),
        },
        202,
      );
    }
    const warmMatch = /^\/v1\/prewarm\/([^/]+)$/.exec(path);
    if (warmMatch && method === "GET") {
      const ws = fixedWorkspace(env, url.searchParams.get("workspaceId")),
        id = identifier(decodeURIComponent(warmMatch[1]));
      return json({ prewarm: await runnerStub(env, ws, id).read() });
    }
    throw new DomainError("NOT_FOUND", "Route not found", 404);
  } catch (e) {
    return json(
      {
        error: {
          code: e.code || "INTERNAL_ERROR",
          message:
            e instanceof DomainError ? e.message : "The runtime could not complete this request",
          details: e.details || {},
        },
      },
      e.status || 500,
    );
  }
}

export default { fetch: (request, env) => route(request, env) };
// Only a deployment-controlled Cloudflare service binding can select this entrypoint.
// Do not expose this entrypoint through an unauthenticated forwarding Worker.
export class FlightdeckExecutor extends WorkerEntrypoint {
  fetch(request) {
    return route(request, this.env, true);
  }
}

export class BuildDO extends DurableObject {
  invoke(method, args) {
    return invokeResult(this, method, args, [
      "create",
      "createExecutor",
      "read",
      "events",
      "operation",
      "receipt",
      "command",
    ]);
  }
  async transaction(fn, requireExisting = true) {
    return this.ctx.storage.transaction(async () => {
      let state = await this.ctx.storage.get("state");
      if (!state && requireExisting) throw new DomainError("NOT_FOUND", "Build not found", 404);
      const result = fn(state);
      if (result?.newState) state = result.newState;
      if (state) {
        const alarmAt = nextAlarm(state, Date.now());
        // SQLite transaction atomically persists state, outbox, event journal, and earliest alarm.
        await this.ctx.storage.put("state", state);
        if (alarmAt === null) await this.ctx.storage.deleteAlarm();
        else await this.ctx.storage.setAlarm(alarmAt);
      }
      return result?.value;
    });
  }
  async create(input) {
    return this.transaction((state) => {
      if (state) {
        ensureSameRequest(state, input.requestDigest);
        return { value: publicBuild(state) };
      }
      const next = createBuild(input);
      return { newState: next, value: publicBuild(next) };
    }, false);
  }
  async createExecutor(input) {
    return this.transaction((state) => {
      if (state) {
        ensureSameRequest(state, input.requestDigest);
        return { value: operationView(state) };
      }
      const next = createOperation(input);
      return { newState: next, value: operationView(next) };
    }, false);
  }
  async stored() {
    const state = await this.ctx.storage.get("state");
    if (!state) throw new DomainError("NOT_FOUND", "Build not found", 404);
    return state;
  }
  async read() {
    return publicBuild(await this.stored());
  }
  async events(after, limit) {
    return eventPage(await this.stored(), after, limit);
  }
  async operation() {
    return operationView(await this.stored());
  }
  async receipt(id) {
    const state = await this.stored(),
      receipt = state.receipts.find((r) => r.id === id);
    if (!receipt) throw new DomainError("NOT_FOUND", "Immutable receipt not found", 404);
    return receipt;
  }
  async command(kind, key, reason) {
    return this.transaction((state) => {
      if (kind === "cancel") cancelBuild(state, key, reason, Date.now());
      else retryBuild(state, key, Date.now());
      return { value: publicBuild(state) };
    });
  }
  async perform(effect, state) {
    const a = state.attempts.find((x) => x.id === effect.attemptId),
      workspaceId = state.workspaceId;
    if (effect.kind === "resolve_operation") {
      const result = await callAdapter(
        this.env,
        "SOURCE",
        "/v1/operations/resolve",
        { workspaceId, operation: state.operation },
        effect.id,
      );
      const spec = validateResolvedOperation(result, state.operation);
      return { ...result, specDigest: await sha256(spec) };
    }
    if (effect.kind === "validate_source")
      return state.operation
        ? callAdapter(
            this.env,
            "SOURCE",
            "/v1/snapshots/validate",
            { workspaceId, source: state.spec.source },
            effect.id,
          )
        : verifyResolvedSpec(this.env, workspaceId, state.spec);
    if (effect.kind === "submit")
      return callAdapter(
        this.env,
        "RUNNER",
        "/v1/leases",
        {
          workspaceId,
          buildId: state.id,
          attemptId: a.id,
          specDigest: state.specDigest,
          spec: state.spec,
          snapshotHandle: a.snapshotHandle,
          lease: { id: a.leaseId, fence: a.fence, expiresAt: a.leaseExpiresAt },
        },
        a.leaseId,
      );
    if (effect.kind === "poll")
      return callAdapter(
        this.env,
        "RUNNER",
        `/v1/leases/${encodeURIComponent(a.leaseId)}/poll`,
        { workspaceId, attemptId: a.id, fence: a.fence, expiresAt: a.leaseExpiresAt },
        effect.id,
      );
    if (effect.kind === "reconcile")
      return callAdapter(
        this.env,
        "RUNNER",
        `/v1/leases/${encodeURIComponent(a.leaseId)}/readback`,
        { workspaceId, attemptId: a.id, fence: a.fence },
        effect.id,
      );
    if (effect.kind === "cancel")
      return callAdapter(
        this.env,
        "RUNNER",
        `/v1/leases/${encodeURIComponent(a.leaseId)}/cancel`,
        { workspaceId, attemptId: a.id, fence: a.fence, revocationFence: state.fence },
        effect.id,
      );
    if (effect.kind === "finalize_artifact")
      return callAdapter(
        this.env,
        "ARTIFACT",
        "/v1/manifests/finalize",
        {
          workspaceId,
          buildId: state.id,
          attemptId: a.id,
          specDigest: state.specDigest,
          sourceManifestDigest: state.spec.source.manifestDigest,
          recipeDigest: state.spec.recipeDigest,
          manifestHandle: a.manifestHandle,
        },
        a.id,
      );
    if (effect.kind === "receipt") return makeReceipt(state, Date.now());
    throw new DomainError("INTERNAL_ERROR", "Unknown outbox effect", 500);
  }
  async alarm() {
    try {
      // Bounded work per wakeup. A claimed effect survives eviction and is reclaimed after expiry.
      const claimed = await this.transaction((state) => ({
        value: { effect: claimEffect(state, Date.now()), snapshot: structuredClone(state) },
      }));
      if (claimed.effect) {
        try {
          const result = await this.perform(claimed.effect, claimed.snapshot);
          await this.transaction((state) => {
            applyEffect(state, claimed.effect, result, Date.now());
          });
        } catch (error) {
          await this.transaction((state) => {
            effectFailed(state, claimed.effect, error, Date.now());
          });
        }
      }
      const snapshot = await this.ctx.storage.get("state");
      if (snapshot?.projectionPending) {
        try {
          await this.env.BUILD_INDEX.getByName(snapshot.workspaceId).upsert(publicBuild(snapshot));
          await this.transaction((state) => {
            if (state.revision === snapshot.revision) state.projectionPending = false;
          });
        } catch {
          /* nextAlarm keeps projection retries durable */
        }
      }
    } catch {
      await this.ctx.storage.setAlarm(Date.now() + 10_000);
    }
  }
}

export class BuildIndexDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS builds (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, body TEXT NOT NULL)",
    );
  }
  upsert(build) {
    fixedWorkspace(this.env, build.workspaceId);
    this.ctx.storage.sql.exec(
      "INSERT INTO builds (id, revision, updated_at, body) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, updated_at = excluded.updated_at, body = excluded.body WHERE excluded.revision > builds.revision",
      build.id,
      build.revision,
      build.updatedAt,
      JSON.stringify(build),
    );
    return { acknowledged: true };
  }
  list() {
    return this.ctx.storage.sql
      .exec("SELECT body FROM builds ORDER BY updated_at DESC LIMIT 100")
      .toArray()
      .map((r) => JSON.parse(r.body));
  }
}

// Pool lifetime is separate from logical builds. A ready pool is never a successful build.
export class RunnerDO extends DurableObject {
  invoke(method, args) {
    return invokeResult(this, method, args, ["prepare", "read"]);
  }
  async prepare(input) {
    return this.ctx.storage.transaction(async () => {
      let state = await this.ctx.storage.get("pool");
      if (state && Object.hasOwn(state.commands, input.idempotencyKey)) {
        const prior = state.commands[input.idempotencyKey];
        if (prior.digest !== input.requestDigest)
          throw new DomainError("IDEMPOTENCY_CONFLICT", "Prewarm key has different inputs", 409);
        if (prior.generation !== state.generation)
          throw new DomainError(
            "PREWARM_REQUEST_EXPIRED",
            "This request names an older pool generation",
            409,
          );
        return this.public(state);
      }
      if (
        state &&
        !["expired", "failed"].includes(state.status) &&
        state.expiresAt > Date.now() &&
        state.requestDigest !== input.requestDigest
      )
        throw new DomainError(
          "POOL_BUSY",
          "This immutable pool has a different active warmup request",
          409,
        );
      const commands = state?.commands || {};
      if (Object.keys(commands).length >= 100)
        throw new DomainError(
          "POOL_HISTORY_FULL",
          "Pool command retention requires operator compaction",
          409,
        );
      if (state && state.expiresAt > Date.now() && !["expired", "failed"].includes(state.status)) {
        commands[input.idempotencyKey] = {
          digest: input.requestDigest,
          generation: state.generation,
        };
        await this.ctx.storage.put("pool", state);
        return this.public(state);
      }
      commands[input.idempotencyKey] = {
        digest: input.requestDigest,
        generation: (state?.generation || 0) + 1,
      };
      state = {
        ...input,
        generation: (state?.generation || 0) + 1,
        status: "preparing",
        providerReference: null,
        createdAt: Date.now(),
        expiresAt: Date.now() + input.ttlSeconds * 1000,
        commands,
        tries: 0,
      };
      await this.ctx.storage.put("pool", state);
      await this.ctx.storage.setAlarm(Date.now() + 50);
      return this.public(state);
    });
  }
  public(state) {
    const {
      spec: _spec,
      commands: _commands,
      requestDigest: _requestDigest,
      idempotencyKey: _idempotencyKey,
      ...result
    } = state;
    return result;
  }
  async read() {
    const state = await this.ctx.storage.get("pool");
    if (!state) throw new DomainError("NOT_FOUND", "Warm pool not found", 404);
    return this.public({
      ...state,
      status: state.expiresAt <= Date.now() ? "expired" : state.status,
    });
  }
  async alarm() {
    const state = await this.ctx.storage.get("pool");
    if (!state) return;
    if (state.expiresAt <= Date.now()) {
      state.status = "expired";
      await this.ctx.storage.put("pool", state);
      return;
    }
    try {
      const path = state.providerReference
        ? `/v1/pools/${encodeURIComponent(state.id)}/poll`
        : "/v1/pools/prewarm";
      const result = await callAdapter(
        this.env,
        "RUNNER",
        path,
        {
          workspaceId: state.workspaceId,
          poolId: state.id,
          generation: state.generation,
          spec: state.spec,
          ttlSeconds: Math.max(1, Math.floor((state.expiresAt - Date.now()) / 1000)),
        },
        `${state.id}:${state.generation}`,
      );
      if (
        result.poolId !== state.id ||
        result.generation !== state.generation ||
        !["preparing", "ready", "failed"].includes(result.status) ||
        typeof result.providerReference !== "string" ||
        !result.providerReference
      )
        throw new DomainError("POOL_MISMATCH", "Runner did not attest this exact warm pool");
      await this.ctx.storage.transaction(async () => {
        const latest = await this.ctx.storage.get("pool");
        if (latest.generation !== state.generation) return;
        Object.assign(latest, {
          status: result.status,
          providerReference: result.providerReference,
          tries: latest.tries + 1,
        });
        await this.ctx.storage.put("pool", latest);
        if (result.status !== "failed")
          await this.ctx.storage.setAlarm(Math.min(Date.now() + 5000, latest.expiresAt));
      });
    } catch {
      await this.ctx.storage.transaction(async () => {
        const latest = await this.ctx.storage.get("pool");
        if (latest?.generation === state.generation)
          await this.ctx.storage.setAlarm(Math.min(Date.now() + 10_000, latest.expiresAt));
      });
    }
  }
}
