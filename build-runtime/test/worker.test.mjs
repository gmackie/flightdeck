import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { claimEffect, sha256 } from "../src/core.mjs";
import { operation, registry, sourceReady, spec, state } from "./fixtures.mjs";

// HTTP/adapter contract harness, not a simulation of Cloudflare persistence or a Bazel runner.
const workersShim =
  "data:text/javascript," +
  encodeURIComponent(
    "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } } export class WorkerEntrypoint extends DurableObject {}",
  );
registerHooks({
  resolve(name, context, next) {
    return name === "cloudflare:workers"
      ? { url: workersShim, shortCircuit: true }
      : next(name, context);
  },
});
const { default: worker, BuildDO, FlightdeckExecutor, RunnerDO } = await import("../src/index.js");
const token = "test-token-not-a-real-secret-".repeat(2);
const request = (path, body, auth = true) =>
  new Request(`https://runtime.test${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(auth ? { authorization: `Bearer ${token}` } : {}),
      "content-type": "application/json",
      "x-principal": "forged-admin",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const configured = (extra) => ({
  WORKSPACE_ID: "ws_1",
  GATEWAY_TOKEN: token,
  ENABLE_EXECUTION: "true",
  SOURCE_ADAPTER: { fetch: async () => Response.json({}) },
  RUNNER_ADAPTER: { fetch: async () => Response.json({}) },
  ARTIFACT_ADAPTER: { fetch: async () => Response.json({}) },
  ...extra,
});
class MemoryStorage {
  constructor(value) {
    this.data = new Map(value ? [["state", structuredClone(value)]] : []);
    this.writes = 0;
    this.alarmWrites = 0;
    this.alarmTime = null;
  }
  async get(k) {
    return structuredClone(this.data.get(k));
  }
  async put(k, v) {
    this.writes++;
    this.data.set(k, structuredClone(v));
  }
  async setAlarm(t) {
    this.alarmWrites++;
    this.alarmTime = t;
  }
  async deleteAlarm() {
    this.alarmWrites++;
    this.alarmTime = null;
  }
  async transaction(fn) {
    const saved = structuredClone(this.data),
      alarm = this.alarmTime;
    try {
      return await fn();
    } catch (e) {
      this.data = saved;
      this.alarmTime = alarm;
      throw e;
    }
  }
}

test("gateway rejects principal headers without its configured bearer credential", async () => {
  const response = await worker.fetch(request("/v1/capabilities", undefined, false), configured());
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, "UNAUTHORIZED");
});

test("configured URL strings cannot enable execution without the deployment qualification gate", async () => {
  const response = await worker.fetch(
      request("/v1/capabilities"),
      configured({ ENABLE_EXECUTION: "false" }),
    ),
    result = await response.json();
  assert.equal(result.adaptersConfigured, true);
  assert.equal(result.available, false);
  assert.equal(result.capabilities.start, false);
  assert.equal(result.capabilities.executorV1, false);
});

test("missing runner/source/artifact adapters return unavailable without admitting a build", async () => {
  let created = 0;
  const env = {
    WORKSPACE_ID: "ws_1",
    GATEWAY_TOKEN: token,
    ENABLE_EXECUTION: "true",
    BUILDS: {
      getByName() {
        created++;
      },
    },
  };
  const response = await worker.fetch(
    request("/v1/builds", { workspaceId: "ws_1", idempotencyKey: "build_1", spec: spec() }),
    env,
  );
  assert.equal(response.status, 503);
  assert.equal(created, 0);
  assert.equal((await response.json()).error.code, "ADAPTER_UNAVAILABLE");
});

test("disconnected planning is explicit, with no manufactured tree, manifest, or recipe digest", async () => {
  const response = await worker.fetch(
    request("/v1/plans", {
      workspaceId: "ws_1",
      spec: {
        source: { repositoryId: "repo_1", revision: "main" },
        targets: ["//..."],
        profileId: "balanced",
        plugins: [],
      },
    }),
    { WORKSPACE_ID: "ws_1", GATEWAY_TOKEN: token },
  );
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.ready, false);
  assert.equal(result.spec, null);
  assert.equal(result.specDigest, null);
  assert.ok(result.blockers.length > 0);
});

test("planning cannot substitute a different requested 40- or 64-character immutable commit", async () => {
  const env = configured({
    SOURCE_ADAPTER: { fetch: async () => Response.json({ spec: spec() }) },
  });
  for (const revision of ["0".repeat(40), "0".repeat(64)]) {
    const response = await worker.fetch(
      request("/v1/plans", {
        workspaceId: "ws_1",
        spec: {
          source: { repositoryId: "repo_1", revision },
          targets: ["//..."],
          profileId: "balanced",
          plugins: spec().plugins,
        },
      }),
      env,
    );
    const result = await response.json();
    assert.equal(result.ready, false);
    assert.ok(result.blockers.some((b) => b.code === "PLAN_MISMATCH"));
  }
});

test("planning only becomes ready after trusted complete snapshot verification", async () => {
  const paths = [],
    s = spec(),
    env = configured({
      SOURCE_ADAPTER: {
        fetch: async (req) => {
          const path = new URL(req.url).pathname;
          paths.push(path);
          return Response.json(
            path === "/v1/build-specs/resolve"
              ? { spec: s }
              : { verified: true, snapshot: s.source, snapshotHandle: "opaque-handle" },
          );
        },
      },
    });
  const response = await worker.fetch(
    request("/v1/plans", {
      workspaceId: "ws_1",
      spec: {
        source: { repositoryId: "repo_1", revision: s.source.revision },
        targets: s.targets,
        profileId: s.profileId,
        plugins: s.plugins,
      },
    }),
    env,
  );
  const result = await response.json();
  assert.equal(result.ready, true);
  assert.match(result.specDigest, /^sha256:/);
  assert.deepEqual(paths, ["/v1/build-specs/resolve", "/v1/snapshots/validate"]);
});

test("forged well-formed recipe and toolchain digests are rejected before runner I/O", async () => {
  let runnerCalls = 0;
  const trusted = spec(),
    forged = spec();
  forged.recipeDigest = `sha256:${"0".repeat(64)}`;
  const s = await state(1000, forged),
    storage = new MemoryStorage(s),
    env = configured({
      SOURCE_ADAPTER: { fetch: async () => Response.json({ spec: trusted }) },
      RUNNER_ADAPTER: {
        fetch: async () => {
          runnerCalls++;
          return Response.json({});
        },
      },
    });
  const object = new BuildDO({ storage }, env),
    effect = claimEffect(s, 1001);
  await assert.rejects(object.perform(effect, s), { code: "SPEC_NOT_AUTHORIZED" });
  assert.equal(runnerCalls, 0);
});

test("reads and event polling never mutate build state or postpone durable alarms", async () => {
  const s = sourceReady(await state()),
    storage = new MemoryStorage(s),
    object = new BuildDO({ storage }, configured());
  const before = structuredClone(s);
  for (let i = 0; i < 10; i++) {
    await object.read();
    await object.events(0, 100);
  }
  assert.deepEqual(await storage.get("state"), before);
  assert.equal(storage.writes, 0);
  assert.equal(storage.alarmWrites, 0);
});

test("RPC error envelopes preserve not-found and conflict status across isolate boundaries", async () => {
  const object = new BuildDO({ storage: new MemoryStorage() }, configured());
  const result = await object.invoke("read", []);
  assert.equal(result.error.status, 404);
  assert.equal(result.error.code, "NOT_FOUND");
  const unknown = await object.invoke("perform", []);
  assert.equal(unknown.error.status, 404);
});

test("prewarm idempotency cannot replay an old request as a different pool generation", async () => {
  const storage = new MemoryStorage(),
    input = {
      id: "p_1",
      workspaceId: "ws_1",
      spec: spec(),
      idempotencyKey: "old",
      requestDigest: "digest_1",
      ttlSeconds: 300,
    };
  await storage.put("pool", {
    ...input,
    generation: 2,
    commands: { old: { digest: "digest_1", generation: 1 } },
    status: "ready",
    expiresAt: Date.now() + 100_000,
  });
  const object = new RunnerDO({ storage }, configured());
  await assert.rejects(object.prepare(input), { code: "PREWARM_REQUEST_EXPIRED" });
});

test("an alarm durably claims Source work before calling any adapter", async () => {
  const s = await state(Date.now()),
    storage = new MemoryStorage(s),
    calls = [];
  const env = configured({
    BUILD_INDEX: { getByName: () => ({ upsert: async () => ({ acknowledged: true }) }) },
    SOURCE_ADAPTER: {
      fetch: async (req) => {
        const saved = await storage.get("state");
        assert.equal(saved.outbox[0].status, "claimed");
        const path = new URL(req.url).pathname;
        calls.push(path);
        return Response.json(
          path === "/v1/build-specs/resolve"
            ? { spec: s.spec }
            : { verified: true, snapshot: s.spec.source, snapshotHandle: "handle" },
        );
      },
    },
  });
  await new BuildDO({ storage }, env).alarm();
  const saved = await storage.get("state");
  assert.equal(saved.outbox[0].kind, "submit");
  assert.equal(calls.length, 2);
  assert.ok(storage.alarmTime !== null);
});

test("Runway executor accepts only private, qualified build operations and keeps readback available", async () => {
  const op = await operation();
  op.subject.specification.revision = "4";
  op.subject.leg.adapter.revision = "a".repeat(40);
  op.subjectDigest = await sha256(op.subject);
  const storage = new MemoryStorage();
  const build = new BuildDO({ storage }, {});
  const env = configured({
    EXECUTOR_V1_QUALIFIED: "true",
    EXECUTOR_ADAPTERS: JSON.stringify([
      { ...registry[0], revision: op.subject.leg.adapter.revision },
    ]),
    BUILDS: { getByName: () => build },
  });
  const executor = new FlightdeckExecutor({}, env);
  const call = (path, body) =>
    executor.fetch(
      new Request("https://flightdeck-executor.internal" + path, request(path, body, false)),
    );
  const path = "/v1/operations";
  const read = "/v1/workspaces/ws_1/operations/" + encodeURIComponent(op.operationId);
  assert.equal((await worker.fetch(request(path, op), env)).status, 404);
  assert.equal((await worker.fetch(request(read), env)).status, 404);
  assert.equal((await call("/v1/builds", {})).status, 404);
  env.EXECUTION_MODE = "qualification";
  assert.equal((await call(path, op)).status, 503);
  delete env.EXECUTION_MODE;
  assert.equal((await call(path, { ...op, operationId: "another" })).status, 422);
  assert.equal(storage.writes, 0);
  const first = await call(path, op);
  assert.equal(first.status, 202);
  assert.equal((await call(path, op)).status, 202);
  assert.equal((await storage.get("state")).outbox.length, 1);
  env.ENABLE_EXECUTION = "false";
  assert.equal((await call(path, op)).status, 503);
  assert.deepEqual(await (await call(read)).json(), await first.json());
});
