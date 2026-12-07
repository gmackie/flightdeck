/* Adapter/state-machine contract harness. This does not simulate or qualify Cloudflare Containers. */
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { snapshot, submission, identity, h, waitUntil } from "./fixtures.mjs";

const shim =
  "data:text/javascript," +
  encodeURIComponent(
    "export class DurableObject { constructor(ctx,env){this.ctx=ctx;this.env=env} }",
  );
registerHooks({
  resolve(name, context, next) {
    return name === "cloudflare:workers" ? { url: shim, shortCircuit: true } : next(name, context);
  },
});
const { RunnerInstanceDO, createRunnerAdapter } = await import("../container.mjs");
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
class Storage {
  constructor() {
    this.values = new Map();
    this.alarm = null;
    this.serial = Promise.resolve();
  }
  async get(key) {
    return structuredClone(this.values.get(key));
  }
  async put(key, value) {
    this.values.set(key, structuredClone(value));
  }
  async setAlarm(time) {
    this.alarm = time;
  }
  async deleteAlarm() {
    this.alarm = null;
  }
  async transaction(fn) {
    const before = this.serial;
    let release;
    this.serial = new Promise((r) => {
      release = r;
    });
    await before;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}
async function harness({
  sourceWait,
  stageWait,
  status = "succeeded",
  missingBep = false,
  collectionIncomplete = false,
  exportUnavailable = false,
  releaseFailures = 0,
} = {}) {
  const record = await snapshot(),
    admitted = await submission(record),
    storage = new Storage(),
    pending = [];
  const state = {
    starts: 0,
    destroys: 0,
    stages: 0,
    releases: 0,
    releaseFailures,
    job: null,
    nodeStatus: status,
  };
  const container = {
    running: false,
    images: { bazel: `registry.example/bazel@${h("1")}` },
    start(options) {
      assert.equal(options.enableInternet, false);
      state.starts++;
      this.running = true;
    },
    async setInactivityTimeout(ms) {
      assert.ok(ms > 0);
    },
    async destroy() {
      state.destroys++;
      this.running = false;
    },
    getTcpPort(port) {
      assert.equal(port, 8080);
      return {
        fetch: async (url, options) => {
          assert.equal(options.redirect, "manual");
          const pathname = new URL(url).pathname;
          if (pathname === "/health")
            return Response.json({
              ready: true,
              protocolVersion: 1,
              bootId: "boot-1",
              bazelVersion: "9.3.3",
              binaryDigest: h("4"),
              imageDigest: h("1"),
            });
          const body = JSON.parse(options.body);
          if (pathname === "/v1/leases") {
            state.job = {
              leaseId: body.submission.lease.id,
              attemptId: body.submission.attemptId,
              fence: body.submission.lease.fence,
              providerReference: body.providerReference,
              status: state.nodeStatus,
              ...(state.nodeStatus === "running"
                ? {}
                : {
                    exitCode: state.nodeStatus === "failed" ? 7 : 0,
                    bepComplete: !missingBep,
                    processStopped: true,
                    startedAt: Date.now() - 1,
                    finishedAt: Date.now(),
                    engine: "contract-fixture",
                    ...(collectionIncomplete
                      ? { evidenceStatus: "incomplete", exportReady: false }
                      : {}),
                  }),
            };
            return Response.json(state.job);
          }
          if (pathname.endsWith("/readback") || pathname.endsWith("/poll"))
            return state.job ? Response.json(state.job) : new Response(null, { status: 404 });
          if (pathname.endsWith("/export"))
            return exportUnavailable
              ? new Response(null, { status: 503 })
              : Response.json({
                  evidenceComplete: !missingBep,
                  files: [
                    ...(!missingBep
                      ? [
                          {
                            path: "evidence/build-events.jsonl",
                            kind: "bep",
                            size: 1,
                            digest: h("5"),
                            contentBase64: "eA==",
                          },
                        ]
                      : []),
                    {
                      path: "evidence/execution.json",
                      kind: "command",
                      size: 1,
                      digest: h("5"),
                      contentBase64: "eA==",
                    },
                  ],
                });
          throw new Error(`unexpected path ${pathname}`);
        },
      };
    },
  };
  const env = {
    WORKSPACE_ID: "ws_fixture",
    RUNNER_ADAPTER_ENABLED: "true",
    RUNNER_BAZEL_VERSION: "9.3.3",
    RUNNER_BAZEL_SHA256: "4".repeat(64),
    RUNNER_IMAGE_DIGEST: h("1"),
    RUNNER_CAPACITY: {
      getByName(workspaceId) {
        assert.equal(workspaceId, "ws_fixture");
        return {
          release: async (input) => {
            assert.deepEqual(input, { workspaceId: "ws_fixture", leaseId: admitted.lease.id });
            const stored = await storage.get("runner-v1");
            assert.equal(container.running, false);
            assert.equal(stored.processStopped, true);
            assert.equal(stored.instanceStopped, true);
            assert.equal(stored.cleanupConfirmed, true);
            assert.equal(stored.capacityRelease.status, "pending");
            state.releases++;
            if (state.releaseFailures-- > 0)
              throw Object.assign(new Error("lost capacity acknowledgement"), { code: "ACK_LOST" });
            return { released: true };
          },
        };
      },
    },
    SOURCE_ADAPTER: {
      fetch: async (request) => {
        if (new URL(request.url).pathname === "/v1/snapshots/read") {
          if (sourceWait) await sourceWait.promise;
          return Response.json(record);
        }
        return Response.json({
          recipeDigest: h("2"),
          configurationDigest: h("3"),
          recipe: { bazelBinaryDigest: h("4"), toolchainImageDigest: h("1"), configuration: {} },
        });
      },
    },
    ARTIFACT_ADAPTER: {
      fetch: async (request) => {
        state.stages++;
        assert.equal(request.redirect, "manual");
        if (stageWait) await stageWait.promise;
        return Response.json({ manifestHandle: "retained-manifest-contract-fixture" });
      },
    },
  };
  const ctx = {
    storage,
    container,
    blockConcurrencyWhile: (fn) => fn(),
    waitUntil: (promise) => {
      pending.push(promise);
    },
  };
  const object = new RunnerInstanceDO(ctx, env);
  await object.ready;
  return {
    object,
    ctx,
    env,
    state,
    admitted,
    async settle() {
      await Promise.all(pending);
      if (object.driving) await object.driving;
    },
  };
}

test("Container bridge persists revocation before an in-flight source response and never starts it", async () => {
  const sourceWait = deferred(),
    harnessed = await harness({ sourceWait });
  const { object, admitted, state } = harnessed;
  const admission = await object.invoke("submit", admitted.lease.id, admitted);
  assert.equal(admission.instanceStopped, false);
  const cancelled = object.invoke("cancel", admitted.lease.id, {
    ...identity(admitted),
    revocationFence: 2,
  });
  await waitUntil(async () => (await object.read()).revoked);
  sourceWait.resolve();
  const result = await cancelled;
  await harnessed.settle();
  assert.equal(state.starts, 0);
  assert.equal(result.instanceStopped, true);
  assert.equal(result.processStopped, true);
  await assert.rejects(object.invoke("submit", admitted.lease.id, admitted), {
    code: "LEASE_REVOKED",
  });
});

test("paid Container capacity remains occupied during artifact staging", async () => {
  const stageWait = deferred(),
    harnessed = await harness({ stageWait });
  const { object, admitted, state, ctx } = harnessed;
  await object.invoke("submit", admitted.lease.id, admitted);
  await waitUntil(() => state.stages === 1);
  const staging = await object.read();
  assert.equal(staging.processStopped, true);
  assert.equal(staging.instanceStopped, false);
  assert.equal(ctx.container.running, true);
  assert.equal(state.releases, 0);
  stageWait.resolve();
  await harnessed.settle();
  const result = await object.invoke("readback", admitted.lease.id, identity(admitted));
  assert.equal(result.status, "succeeded");
  assert.equal(result.instanceStopped, true);
  assert.equal(result.manifestHandle, "retained-manifest-contract-fixture");
  assert.equal(state.destroys, 1);
  assert.equal(state.releases, 1);
  assert.equal((await object.read()).capacityRelease.status, "acknowledged");
  assert.equal(ctx.storage.alarm, null);
});

test("terminal failure releases physical capacity by alarm with durable lost-ack retry after restart", async (t) => {
  const harnessed = await harness({
    status: "failed",
    exportUnavailable: true,
    releaseFailures: 1,
  });
  const { object, admitted, state, ctx, env } = harnessed;
  await object.invoke("submit", admitted.lease.id, admitted);
  await harnessed.settle();
  assert.equal((await object.read()).status, "failed");
  assert.equal(state.releases, 0);
  let now = admitted.lease.expiresAt + 1;
  t.mock.method(Date, "now", () => now);
  // BuildDO has already stopped polling its known failed outcome. Only the runner alarm remains.
  await object.alarm();
  const pending = await object.read();
  assert.equal(pending.status, "failed");
  assert.equal(pending.instanceStopped, true);
  assert.equal(pending.capacityRelease.status, "pending");
  assert.equal(state.releases, 1);
  assert.ok(ctx.storage.alarm > now);
  const reconstructed = new RunnerInstanceDO(ctx, env);
  await reconstructed.ready;
  now = ctx.storage.alarm + 1;
  await reconstructed.alarm();
  assert.equal((await reconstructed.read()).capacityRelease.status, "acknowledged");
  assert.equal((await reconstructed.read()).status, "failed");
  assert.equal(state.releases, 2);
  assert.equal(state.starts, 1);
  assert.equal(ctx.storage.alarm, null);
  await reconstructed.alarm();
  assert.equal(state.releases, 2);
});

test("trusted preflight checks the actual image binding without admitting or starting work", async () => {
  const { object, admitted, state, ctx, env } = await harness();
  env.RUNNER_INSTANCES = { getByName: () => object };
  const adapter = createRunnerAdapter(env);
  assert.deepEqual(await adapter.preflight(admitted), {
    ready: true,
    leaseId: admitted.lease.id,
    workspaceId: admitted.workspaceId,
    admittedProviderReference: null,
  });
  assert.equal(await object.read(), undefined);
  assert.equal(state.starts, 0);
  assert.equal(state.releases, 0);
  delete ctx.container.images.bazel;
  await assert.rejects(adapter.preflight(admitted), { code: "RUNNER_CONFIG" });
  assert.equal(await object.read(), undefined);
  assert.equal(state.releases, 0);
});

test("completed admitted work carries its exact provider identity through preflight and submit replay", async () => {
  const harnessed = await harness();
  const { object, admitted, state } = harnessed;
  const first = await object.invoke("submit", admitted.lease.id, admitted);
  await harnessed.settle();
  assert.equal((await object.read()).capacityRelease.status, "acknowledged");
  assert.equal(state.releases, 1);
  const replay = await object.preflight(admitted.lease.id, admitted);
  assert.deepEqual(replay, {
    ready: true,
    leaseId: admitted.lease.id,
    workspaceId: admitted.workspaceId,
    admittedProviderReference: first.providerReference,
  });
  await assert.rejects(
    object.preflight(admitted.lease.id, { ...admitted, buildId: "changed_build_identity" }),
    { code: "IDEMPOTENCY_CONFLICT" },
  );
  const observed = await object.invoke("submit", admitted.lease.id, admitted);
  await harnessed.settle();
  assert.equal(observed.providerReference, first.providerReference);
  assert.equal(observed.status, "succeeded");
  assert.equal(observed.instanceStopped, true);
  assert.equal(state.starts, 1);
  assert.equal(state.releases, 1);
});

test("a configuration change after preflight creates a no-effect tombstone and releases the reservation", async () => {
  const { object, admitted, state, ctx } = await harness();
  await object.preflight(admitted.lease.id, admitted);
  delete ctx.container.images.bazel;
  await assert.rejects(object.invoke("submit", admitted.lease.id, admitted), {
    code: "RUNNER_CONFIG",
  });
  const rejected = await object.read();
  assert.equal(rejected.preAdmissionRejection, "RUNNER_CONFIG");
  assert.equal(rejected.providerReference, null);
  assert.equal(rejected.startAttempted, false);
  assert.equal(rejected.instanceStopped, true);
  assert.equal(rejected.capacityRelease.status, "acknowledged");
  assert.equal(state.releases, 1);
  assert.equal(state.starts, 0);
  ctx.container.images.bazel = `registry.example/bazel@${h("1")}`;
  await assert.rejects(object.invoke("submit", admitted.lease.id, admitted), {
    code: "LEASE_REVOKED",
  });
  assert.equal(state.starts, 0);
});

test("configuration rejection cannot release capacity when an unexpected instance is running", async () => {
  const { object, admitted, state, ctx } = await harness();
  delete ctx.container.images.bazel;
  ctx.container.running = true;
  await assert.rejects(object.invoke("submit", admitted.lease.id, admitted), {
    code: "RUNNER_UNKNOWN",
  });
  assert.equal(await object.read(), undefined);
  assert.equal(state.releases, 0);
  assert.equal(ctx.container.running, true);
});

test("a real failed exit stays failed when mandatory diagnostic BEP is missing", async () => {
  const harnessed = await harness({ status: "failed", missingBep: true });
  const { object, admitted, state } = harnessed;
  await object.invoke("submit", admitted.lease.id, admitted);
  await harnessed.settle();
  const result = await object.invoke("readback", admitted.lease.id, identity(admitted));
  assert.equal(result.status, "failed");
  assert.equal(result.exitCode, 7);
  assert.equal(result.bepComplete, false);
  assert.equal(result.instanceStopped, true);
  assert.equal(state.stages, 0);
});

test("an admitted failed execution remains failed when diagnostic collection cannot export", async () => {
  const harnessed = await harness({ status: "failed", collectionIncomplete: true });
  const { object, admitted, state } = harnessed;
  await object.invoke("submit", admitted.lease.id, admitted);
  await harnessed.settle();
  const result = await object.invoke("readback", admitted.lease.id, identity(admitted));
  assert.equal(result.status, "failed");
  assert.equal(result.exitCode, 7);
  assert.equal(result.evidenceStatus, "incomplete");
  assert.equal(result.instanceStopped, true);
  assert.equal(state.stages, 0);
});

test("diagnostic transport failure after lease expiry preserves an already authoritative failed result", async (t) => {
  const harnessed = await harness({ status: "failed", exportUnavailable: true });
  const { object, admitted, state } = harnessed;
  await object.invoke("submit", admitted.lease.id, admitted);
  await harnessed.settle();
  assert.equal((await object.read()).authoritativeFailure, true);
  t.mock.method(Date, "now", () => admitted.lease.expiresAt + 1);
  const result = await object.invoke("readback", admitted.lease.id, identity(admitted));
  assert.equal(result.status, "failed");
  assert.equal(result.exitCode, 7);
  assert.equal(result.instanceStopped, true);
  assert.equal(state.stages, 0);
});

test("a failed terminal observation after its execution lease is unknown", async (t) => {
  const harnessed = await harness({ status: "running" });
  const { object, admitted, state } = harnessed;
  await object.invoke("submit", admitted.lease.id, admitted);
  await harnessed.settle();
  const start = (await object.read()).admittedAt;
  t.mock.method(Date, "now", () => start + 10);
  await object.update((current) => ({ ...current, expiresAt: start + 5 }));
  Object.assign(state.job, {
    status: "failed",
    exitCode: 7,
    bepComplete: false,
    processStopped: true,
    finishedAt: start + 6,
  });
  const result = await object.invoke("readback", admitted.lease.id, identity(admitted));
  assert.equal(result.status, "unknown");
  assert.equal(result.instanceStopped, true);
  assert.notEqual((await object.read()).authoritativeFailure, true);
  assert.equal(state.stages, 0);
});

test("a lost Container is read back as unknown and never recreated under the same job", async () => {
  const harnessed = await harness({ status: "running" });
  const { object, admitted, state, ctx } = harnessed;
  const first = await object.invoke("submit", admitted.lease.id, admitted);
  await harnessed.settle();
  ctx.container.running = false;
  const result = await object.invoke("readback", admitted.lease.id, identity(admitted));
  assert.equal(result.status, "unknown");
  assert.equal(result.instanceStopped, true);
  assert.equal(result.providerReference, first.providerReference);
  await object.invoke("submit", admitted.lease.id, admitted);
  await harnessed.settle();
  assert.equal(state.starts, 1);
});

test("cancel during staging cannot publish success after the await", async () => {
  const stageWait = deferred(),
    harnessed = await harness({ stageWait });
  const { object, admitted, state } = harnessed;
  await object.invoke("submit", admitted.lease.id, admitted);
  await waitUntil(() => state.stages === 1);
  const cancel = object.invoke("cancel", admitted.lease.id, {
    ...identity(admitted),
    revocationFence: 2,
  });
  await waitUntil(async () => (await object.read()).revoked);
  stageWait.resolve();
  await cancel;
  await harnessed.settle();
  const result = await object.invoke("readback", admitted.lease.id, identity(admitted));
  assert.equal(result.status, "unknown");
  assert.equal(result.manifestHandle, undefined);
  assert.equal(result.instanceStopped, true);
});

test("fresh readback reconciles a completion before an expired lease without renewing or resubmitting", async (t) => {
  const harnessed = await harness({ status: "running" });
  const { object, admitted, state } = harnessed;
  await object.invoke("submit", admitted.lease.id, admitted);
  await harnessed.settle();
  const start = (await object.read()).admittedAt;
  t.mock.method(Date, "now", () => start + 10);
  const expiredAt = start + 5;
  await object.update((current) => ({ ...current, status: "unknown", expiresAt: expiredAt }));
  Object.assign(state.job, {
    status: "succeeded",
    exitCode: 0,
    bepComplete: true,
    processStopped: true,
    finishedAt: expiredAt - 1,
  });
  const result = await object.invoke("readback", admitted.lease.id, identity(admitted));
  assert.equal(result.status, "succeeded");
  assert.equal(result.instanceStopped, true);
  assert.equal((await object.read()).expiresAt, expiredAt);
  assert.equal(state.starts, 1);
});

test("the bridge rechecks its publication deadline after artifact I/O", async (t) => {
  const stageWait = deferred(),
    harnessed = await harness({ stageWait });
  const { object, admitted, state } = harnessed;
  await object.invoke("submit", admitted.lease.id, admitted);
  await waitUntil(() => state.stages === 1);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 301_000);
  stageWait.resolve();
  await harnessed.settle();
  const result = await object.invoke("readback", admitted.lease.id, identity(admitted));
  assert.equal(result.status, "unknown");
  assert.equal(result.manifestHandle, undefined);
  assert.equal(result.instanceStopped, true);
});

test("runner ingress is closed for admission and rejects a different workspace", async () => {
  const adapter = createRunnerAdapter({
    WORKSPACE_ID: "ws_fixture",
    RUNNER_INSTANCES: {
      getByName() {
        throw new Error("must not route");
      },
    },
  });
  const admitted = await submission(await snapshot());
  const response = await adapter.fetch(
    new Request("https://runner/v1/leases", { method: "POST", body: JSON.stringify(admitted) }),
  );
  assert.equal(response.status, 503);
  admitted.workspaceId = "another_workspace";
  const wrong = await adapter.fetch(
    new Request("https://runner/v1/leases", { method: "POST", body: JSON.stringify(admitted) }),
  );
  assert.equal(wrong.status, 403);
});
