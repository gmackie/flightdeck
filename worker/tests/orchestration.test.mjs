import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import {
  createOrchestrationService,
  createSiteWorker,
  handleRequest,
  MCP_VERSION,
  PLUGINS,
  PROFILES,
  sha256,
} from "../index.mjs";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const identity = { "oai-authenticated-user-id": "site-user-1" };
const env = {
  BUILD_RUNTIME_URL: "https://runtime.example",
  BUILD_RUNTIME_TOKEN: "a-runtime-service-secret-that-stays-server-side",
  BUILD_RUNTIME_WORKSPACE_ID: "workspace-1",
};
const input = {
  repositoryId: "repo-1",
  revision: "a".repeat(40),
  treeOid: "b".repeat(40),
  manifestDigest: "sha256:" + "c".repeat(64),
  targets: ["//app:tests"],
  profileId: "balanced",
  plugins: ["bep", "artifact-manifest"],
};
const source = {
  repositoryId: input.repositoryId,
  revision: input.revision,
  treeOid: input.treeOid,
  manifestDigest: input.manifestDigest,
  complete: true,
  fileCount: 7,
  totalBytes: 1024,
};
const spec = {
  schemaVersion: 1,
  source,
  command: "test",
  targets: input.targets,
  profileId: input.profileId,
  bazelVersion: "9.3.3",
  toolchainImageDigest: "sha256:" + "d".repeat(64),
  recipeDigest: "sha256:" + "e".repeat(64),
  configurationDigest: "sha256:" + "f".repeat(64),
  plugins: [
    { id: "artifact-manifest", version: "1" },
    { id: "bep", version: "1" },
  ],
  options: { compilationMode: "fastbuild", remoteDownloadOutputs: "toplevel", keepGoing: true },
  limits: { timeoutSeconds: 1800, maxAttempts: 2 },
};
const build = {
  id: "build-1",
  workspaceId: "workspace-1",
  revision: 1,
  status: "queued",
  phase: "queued",
  outcome: null,
  spec,
  createdAt: "2026-12-07T12:00:00.000Z",
  updatedAt: "2026-12-07T12:00:00.000Z",
  finishedAt: null,
  attempts: [],
  verification: { status: "not_requested" },
  release: { status: "not_evaluated" },
  cleanup: { status: "not_required" },
  latestSequence: 1,
};
const response = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
function fakeRuntime(options = {}) {
  const calls = [];
  async function fetchImpl(urlValue, init) {
    const url = new URL(urlValue),
      body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init.method, body, headers: init.headers, redirect: init.redirect });
    assert.equal(url.origin, "https://runtime.example");
    assert.equal(init.headers.Authorization, `Bearer ${env.BUILD_RUNTIME_TOKEN}`);
    assert.equal(init.redirect, "manual");
    if (options.throwOn === url.pathname) throw new Error("network reset");
    if (url.pathname === "/v1/capabilities")
      return response({
        schemaVersion: 1,
        workspaceId: options.workspaceId || "workspace-1",
        adaptersConfigured: !options.missing,
        executionQualified: !options.disabled && !options.qualification,
        ...(options.qualification ? { qualificationMode: true, executionEnabled: true } : {}),
        available: !options.missing && !options.disabled,
        missingAdapters: options.missing ? ["runner"] : [],
        capabilities: {
          plan: true,
          start: true,
          prewarm: true,
          cancel: true,
          retry: true,
          events: true,
        },
      });
    if (url.pathname === "/v1/defaults") return response({ profiles: PROFILES, plugins: PLUGINS });
    if (url.pathname === "/v1/plans") {
      const resolved = options.spec || spec;
      return response({
        schemaVersion: 1,
        ready: true,
        spec: resolved,
        specDigest: options.badDigest ? "sha256:" + "0".repeat(64) : await sha256(resolved),
        requestedSpec: body.spec,
        blockers: [],
        warnings: [],
      });
    }
    if (url.pathname === "/v1/builds" && init.method === "POST")
      return response({
        build: { ...build, specDigest: await sha256(body.spec) },
        authorization: env.BUILD_RUNTIME_TOKEN,
      });
    if (url.pathname === "/v1/builds") return response({ builds: [build], cursor: null });
    if (url.pathname === "/v1/builds/build-1/events") {
      const sequence = Number(url.searchParams.get("after") || 0) + 1;
      return response({
        events: [
          { sequence, type: "build.queued", buildId: "build-1", workspaceId: "workspace-1" },
        ],
        earliestSequence: 1,
        latestSequence: sequence,
        nextSequence: sequence,
      });
    }
    if (url.pathname === "/v1/builds/build-1/cancel")
      return response({
        build: { ...build, cleanup: { status: "pending" } },
        cancellationRequested: true,
      });
    if (url.pathname === "/v1/builds/build-1/retry")
      return response({
        build: { ...build, revision: 2, attempts: [{ id: "attempt-1", outcome: "failed" }] },
      });
    if (url.pathname === "/v1/builds/build-1")
      return response({
        build: {
          ...build,
          workspaceId: options.responseWorkspaceId || "workspace-1",
          runnerToken: "never expose credentials",
          sourceCredential: "never expose credentials",
        },
      });
    if (url.pathname === "/v1/prewarm" && init.method === "POST")
      return response({
        prewarm: { id: "warmup-1", workspaceId: "workspace-1", status: "preparing" },
      });
    if (url.pathname === "/v1/prewarm/warmup-1")
      return response({ prewarm: { id: "warmup-1", workspaceId: "workspace-1", status: "ready" } });
    return response({ error: { code: "NOT_FOUND", message: "Record missing" } }, 404);
  }
  return { calls, fetchImpl };
}
function api(path, { method = "GET", body, headers = identity } = {}) {
  return new Request("https://flightdeck.example" + path, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
function rpc(method, params = {}, { headers = {}, metadata = {}, owner = true } = {}) {
  const body = {
    jsonrpc: "2.0",
    id: 7,
    method,
    params: {
      _meta: {
        "io.modelcontextprotocol/protocolVersion": MCP_VERSION,
        "io.modelcontextprotocol/clientCapabilities": {},
        ...metadata,
      },
      ...params,
    },
  };
  return api("/mcp", {
    method: "POST",
    body,
    headers: {
      ...(owner ? identity : {}),
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": MCP_VERSION,
      "Mcp-Method": method,
      ...(method === "tools/call" ? { "Mcp-Name": params.name } : {}),
      ...(method === "resources/read" ? { "Mcp-Name": params.uri } : {}),
      ...headers,
    },
  });
}

test("private API rejects missing identity, unauthorized identity and cross-origin requests before forwarding", async () => {
  const fake = fakeRuntime();
  const missing = await handleRequest(api("/api/builds", { headers: {} }), env, {}, fake);
  assert.equal(missing.status, 401);
  const unauthorized = await handleRequest(
    api("/api/builds"),
    { ...env, BUILD_RUNTIME_ALLOWED_USER_IDS: "some-other-user" },
    {},
    fake,
  );
  assert.equal(unauthorized.status, 403);
  const crossOrigin = await handleRequest(
    api("/api/builds", { headers: { ...identity, Origin: "https://attacker.example" } }),
    env,
    {},
    fake,
  );
  assert.equal(crossOrigin.status, 403);
  assert.equal(fake.calls.length, 0);
});

test("disconnected defaults and deterministic draft inspection stay honest; no history is synthesized", async () => {
  const fake = fakeRuntime();
  const defaults = await (await handleRequest(api("/api/builds/defaults"), {}, {}, fake)).json();
  assert.equal(defaults.connection.status, "not_connected");
  assert.equal(defaults.connection.capabilities.start, false);
  assert.equal(defaults.defaultsVerified, false);
  assert.equal(defaults.profiles.length, 3);
  const result = await (
    await handleRequest(api("/api/builds/plan", { method: "POST", body: input }), {}, {}, fake)
  ).json();
  assert.equal(result.plan.ready, false);
  assert.equal(result.plan.spec, null);
  assert.equal(result.plan.specDigest, null);
  assert.equal(result.plan.digestKind, "requested-inputs");
  assert.equal(result.plan.source.status, "unverified");
  const again = await (
    await handleRequest(api("/api/builds/plan", { method: "POST", body: input }), {}, {}, fake)
  ).json();
  assert.equal(result.plan.requestDigest, again.plan.requestDigest);
  const list = await handleRequest(api("/api/builds"), {}, {}, fake);
  assert.equal(list.status, 503);
  const value = await list.json();
  assert.equal(value.error.code, "not_connected");
  assert.equal("builds" in value, false);
  assert.equal(fake.calls.length, 0);
});

test("unknown command, endpoint, tenant and plugin inputs cannot reach the configured runtime", async () => {
  const fake = fakeRuntime();
  for (const malicious of [
    { ...input, runtimeUrl: "https://attacker.example" },
    { ...input, workspaceId: "other" },
    { ...input, command: "sh" },
    { ...input, targets: ["//safe/../..."] },
    { ...input, plugins: ["arbitrary-script"] },
  ]) {
    const reply = await handleRequest(
      api("/api/builds/plan", { method: "POST", body: malicious }),
      env,
      {},
      fake,
    );
    assert.equal(reply.status, 400);
  }
  assert.equal(fake.calls.length, 0);
});

test("branch case is preserved and unresolved branch plans do not call Source planning", async () => {
  const fake = fakeRuntime();
  const result = await (
    await handleRequest(
      api("/api/builds/plan", {
        method: "POST",
        body: { ...input, revision: "Feature/CaseSensitive" },
      }),
      env,
      {},
      fake,
    )
  ).json();
  assert.equal(result.plan.revision, "Feature/CaseSensitive");
  assert.equal(result.plan.ready, false);
  assert.equal(result.plan.blockers[0].code, "immutable_revision_required");
  assert.equal(
    fake.calls.some((call) => call.url.pathname === "/v1/plans"),
    false,
  );
});

test("configured credentials without trustworthy workspace or adapters never enable execution", async () => {
  for (const options of [
    { missing: true },
    { disabled: true },
    { workspaceId: "different-workspace" },
  ]) {
    const fake = fakeRuntime(options);
    const service = createOrchestrationService({ env, owner: "site-user-1", ...fake });
    const defaults = await service.defaults();
    assert.equal(defaults.connection.configured, true);
    assert.equal(defaults.connection.capabilities.start, false);
    await assert.rejects(
      service.execute("build_submit", { plan: {}, idempotencyKey: "submit-12345" }),
      /has not confirmed/,
    );
    assert.equal(
      fake.calls.some((call) => call.url.pathname === "/v1/builds"),
      false,
    );
  }
});

test("resolved plan checks source binding, plugin selection and digest before admitting work", async () => {
  const fake = fakeRuntime();
  const service = createOrchestrationService({ env, owner: "site-user-1", ...fake });
  const planned = await service.plan(input);
  assert.equal(planned.plan.ready, true);
  assert.equal(planned.plan.source.status, "verified");
  assert.equal(planned.plan.digestKind, "resolved-build-spec");
  const changed = structuredClone(planned.plan);
  changed.spec.targets = ["//other:target"];
  await assert.rejects(
    service.execute("build_submit", { plan: changed, idempotencyKey: "submit-12345" }),
    /differs from its reviewed digest/,
  );
  assert.equal(
    fake.calls.some((call) => call.url.pathname === "/v1/builds"),
    false,
  );
  const accepted = await service.execute("build_submit", {
    plan: planned.plan,
    idempotencyKey: "submit-12345",
  });
  assert.equal(accepted.build.status, "queued");
  assert.equal(accepted.build.verification.status, "not_requested");
  assert.equal("authorization" in accepted, false);
  const sent = fake.calls.find((call) => call.url.pathname === "/v1/builds");
  assert.deepEqual(Object.keys(sent.body).sort(), ["idempotencyKey", "spec", "workspaceId"]);
  assert.equal(sent.body.workspaceId, env.BUILD_RUNTIME_WORKSPACE_ID);
  assert.equal(sent.body.idempotencyKey, "submit-12345");
  for (const patch of [
    { source: { ...source, treeOid: "0".repeat(40) } },
    { source: { ...source, manifestDigest: "sha256:" + "0".repeat(64) } },
    { plugins: [{ id: "bep", version: "1" }] },
    { targets: ["//wrong:target"] },
  ]) {
    const other = fakeRuntime({ spec: { ...spec, ...patch } });
    const otherService = createOrchestrationService({ env, owner: "site-user-1", ...other });
    await assert.rejects(otherService.plan(input), /differs|does not match/);
  }
  await assert.rejects(
    createOrchestrationService({
      env,
      owner: "site-user-1",
      ...fakeRuntime({ badDigest: true }),
    }).plan(input),
    /digest/,
  );
});

test("qualification builds require an explicit gateway setting and retain their unqualified status", async () => {
  for (const allowed of [false, true]) {
    const service = createOrchestrationService({
      env: { ...env, BUILD_RUNTIME_ALLOW_QUALIFICATION: String(allowed) },
      owner: "site-user-1",
      ...fakeRuntime({ qualification: true }),
    });
    const { connection } = await service.defaults();
    assert.equal(connection.qualificationMode, true);
    assert.equal(connection.executionQualified, false);
    assert.equal(connection.available, allowed);
    assert.equal(connection.capabilities.start, allowed);
    assert.equal(connection.status, allowed ? "qualification" : "qualification_disabled");
  }
});

test("reads share authoritative results, bound event replay and never advance the runtime", async () => {
  const fake = fakeRuntime();
  const detail = await (await handleRequest(api("/api/builds/build-1"), env, {}, fake)).json();
  assert.equal(detail.build.id, "build-1");
  assert.equal("runnerToken" in detail.build, false);
  assert.equal("sourceCredential" in detail.build, false);
  const events = await (
    await handleRequest(api("/api/builds/build-1/events?after=12&limit=25"), env, {}, fake)
  ).json();
  assert.equal(events.nextSequence, 13);
  const sent = fake.calls.find((call) => call.url.pathname.endsWith("/events"));
  assert.equal(sent.url.searchParams.get("after"), "12");
  assert.equal(sent.url.searchParams.get("limit"), "25");
  assert.equal(sent.url.searchParams.get("workspaceId"), "workspace-1");
  assert.equal(
    fake.calls.every((call) => call.method === "GET"),
    true,
  );
  const tooLarge = await handleRequest(
    api("/api/builds/build-1/events?limit=99999"),
    env,
    {},
    fake,
  );
  assert.equal(tooLarge.status, 400);
  const wrongScope = await handleRequest(
    api("/api/builds/build-1"),
    env,
    {},
    fakeRuntime({ responseWorkspaceId: "someone-else" }),
  );
  assert.equal(wrongScope.status, 502);
  assert.equal((await wrongScope.json()).error.code, "runtime_response_invalid");
});

test("prewarm returns its own bounded native lease without inventing a build or verification", async () => {
  const fake = fakeRuntime();
  const service = createOrchestrationService({ env, owner: "site-user-1", ...fake });
  const { plan } = await service.plan(input);
  const result = await service.execute("build_prewarm", {
    plan,
    idempotencyKey: "prewarm-12345",
    ttlSeconds: 300,
  });
  assert.equal(result.prewarm.status, "preparing");
  assert.equal("build" in result, false);
  const ready = await service.execute("build_prewarm_get", { prewarmId: result.prewarm.id });
  assert.equal(ready.prewarm.status, "ready");
  const posts = fake.calls.filter((call) => call.url.pathname === "/v1/prewarm");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].body.ttlSeconds, 300);
  await assert.rejects(
    service.execute("build_prewarm", { plan, idempotencyKey: "prewarm-12345", ttlSeconds: 901 }),
    /bounded integer/,
  );
});

test("retry retains the build identity and uses the runtime lifecycle instead of a local timer", async () => {
  const fake = fakeRuntime();
  const reply = await handleRequest(
    api("/api/builds/build-1/retry", { method: "POST", body: { idempotencyKey: "retry-123456" } }),
    env,
    {},
    fake,
  );
  assert.equal(reply.status, 202);
  const value = await reply.json();
  assert.equal(value.build.id, "build-1");
  assert.equal(value.build.revision, 2);
  assert.equal(fake.calls.filter((call) => call.method === "POST").length, 1);
  assert.equal(fake.calls.at(-1).url.pathname, "/v1/builds/build-1/retry");
});

test("lost command acknowledgement is outcome_unknown and is never retried automatically", async () => {
  const fake = fakeRuntime({ throwOn: "/v1/builds/build-1/cancel" });
  const reply = await handleRequest(
    api("/api/builds/build-1/cancel", { method: "POST", body: { idempotencyKey: "cancel-12345" } }),
    env,
    {},
    fake,
  );
  assert.equal(reply.status, 503);
  assert.equal((await reply.json()).error.code, "outcome_unknown");
  assert.equal(fake.calls.filter((call) => call.url.pathname.endsWith("/cancel")).length, 1);
  assert.equal(
    fake.calls.find((call) => call.url.pathname.endsWith("/cancel")).body.reason,
    "Requested from Flightdeck",
  );
});

test("resolved gateway specs validate against the actual native core and preserve its content digest", async () => {
  const native = await import("../../build-runtime/src/core.mjs");
  const fake = fakeRuntime();
  const service = createOrchestrationService({ env, owner: "site-user-1", ...fake });
  const { plan } = await service.plan(input);
  assert.deepEqual(native.validateSpec(plan.spec), plan.spec);
  assert.equal(await native.sha256(plan.spec), plan.specDigest);
  const state = native.createBuild({
    id: "build-contract-1",
    workspaceId: "workspace-1",
    requestDigest: await native.sha256({ spec: plan.spec }),
    spec: plan.spec,
    specDigest: plan.specDigest,
    now: 1796644800000,
  });
  const before = native.canonical(state);
  const detail = native.publicBuild(state);
  const events = native.eventPage(state, 0, 100);
  assert.equal(detail.id, "build-contract-1");
  assert.equal(detail.specDigest, plan.specDigest);
  assert.equal(detail.verification.status, "not_requested");
  assert.equal(events.latestSequence, state.latestSequence);
  assert.equal(
    native.canonical(state),
    before,
    "native read projection must not advance the build",
  );
  for (const local of PROFILES) {
    const authoritative = native.PROFILES.find((profile) => profile.id === local.id);
    assert.deepEqual(local.options, authoritative.options);
    assert.deepEqual(local.limits, authoritative.limits);
    assert.equal(local.command, authoritative.command);
  }
  assert.deepEqual(
    PLUGINS.map(({ id, version }) => ({ id, version })),
    native.PLUGINS.map(({ id, version }) => ({ id, version })),
  );
});

test("MCP discovery is stateless, supports optional clientInfo and does not advertise unfinished extensions", async () => {
  const reply = await handleRequest(rpc("server/discover", {}, { owner: false }), {});
  assert.equal(reply.status, 200);
  const value = await reply.json();
  assert.equal(value.result.resultType, "complete");
  assert.deepEqual(value.result.supportedVersions, [MCP_VERSION]);
  assert.deepEqual(value.result.capabilities, { tools: {}, resources: {} });
  const toolList = await (await handleRequest(rpc("tools/list", {}, { owner: false }), {})).json();
  assert.equal(toolList.result.tools.length, 10);
  assert.equal(
    toolList.result.tools.some(
      (item) => item.name.includes("shell") || item.name.includes("command"),
    ),
    false,
  );
  const unknown = await handleRequest(rpc("tasks/get", { taskId: "task-1" }), {});
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error.code, -32601);
});

test("MCP enforces mirrored routing headers and explicit version/capability metadata", async () => {
  const mismatch = await handleRequest(
    rpc(
      "tools/call",
      { name: "build_defaults_get", arguments: {} },
      { headers: { "Mcp-Name": "build_submit" } },
    ),
    {},
  );
  assert.equal(mismatch.status, 400);
  assert.equal((await mismatch.json()).error.code, -32020);
  const unsupported = await handleRequest(
    rpc(
      "server/discover",
      {},
      { metadata: { "io.modelcontextprotocol/protocolVersion": "2025-11-25" } },
    ),
    {},
  );
  assert.equal((await unsupported.json()).error.code, -32022);
  const missing = await handleRequest(
    rpc(
      "server/discover",
      {},
      { metadata: { "io.modelcontextprotocol/clientCapabilities": null } },
    ),
    {},
  );
  assert.equal((await missing.json()).error.code, -32602);
  const maliciousInfo = await handleRequest(
    rpc(
      "server/discover",
      {},
      { metadata: { "io.modelcontextprotocol/clientInfo": { name: "x", version: 1 } } },
    ),
    {},
  );
  assert.equal((await maliciousInfo.json()).error.code, -32602);
});

test("REST, MCP tool and resource reads use the same service; disconnected tool errors remain domain results", async () => {
  const http = await (await handleRequest(api("/api/builds/defaults"), {})).json();
  const toolReply = await (
    await handleRequest(rpc("tools/call", { name: "build_defaults_get", arguments: {} }), {})
  ).json();
  assert.deepEqual(toolReply.result.structuredContent, http);
  const resourceReply = await (
    await handleRequest(rpc("resources/read", { uri: "flightdeck://builds/defaults" }), {})
  ).json();
  assert.deepEqual(JSON.parse(resourceReply.result.contents[0].text), http);
  const disconnectedReply = await handleRequest(
    rpc("tools/call", { name: "builds_list", arguments: {} }),
    {},
  );
  assert.equal(disconnectedReply.status, 200);
  const disconnectedValue = await disconnectedReply.json();
  assert.equal(disconnectedValue.result.resultType, "complete");
  assert.equal(disconnectedValue.result.isError, true);
  assert.equal(disconnectedValue.result.structuredContent.error.code, "not_connected");
});

test("non-API cockpit assets are delegated without changing their content", async () => {
  assert.equal(await handleRequest(api("/index.html"), {}), null);
  const worker = createSiteWorker(
    async (request) => new Response("existing asset:" + new URL(request.url).pathname),
  );
  assert.equal(
    await (await worker.fetch(api("/cockpit-ui.js"))).text(),
    "existing asset:/cockpit-ui.js",
  );
});
