import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { h, snapshot, submission } from "../runner/test/fixtures.mjs";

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
const { withCapacityBudget } = await import("../src/admission.mjs");

async function harness() {
  const input = await submission(await snapshot());
  const observed = { reserves: 0, releases: 0, submissions: 0 };
  const ready = {
    ready: true,
    workspaceId: input.workspaceId,
    leaseId: input.lease.id,
    admittedProviderReference: null,
  };
  const result = {
    leaseId: input.lease.id,
    providerReference: "contract-fixture-job",
    status: "running",
    processStopped: false,
    instanceStopped: false,
  };
  const runner = {
    async preflight() {
      return ready;
    },
    async fetch() {
      observed.submissions++;
      return Response.json(result);
    },
  };
  const env = {
    WORKSPACE_ID: input.workspaceId,
    RUNNER_ADAPTER_ENABLED: "true",
    RUNNER_INSTANCES: { getByName() {} },
    RUNNER_BAZEL_VERSION: input.spec.bazelVersion,
    RUNNER_IMAGE_DIGEST: input.spec.toolchainImageDigest,
    RUNNER_BAZEL_SHA256: h("4").slice(7),
    RUNNER_CAPACITY: {
      getByName() {
        return {
          async reserve() {
            observed.reserves++;
            return { admitted: true };
          },
          async release() {
            observed.releases++;
            return { released: true };
          },
        };
      },
    },
  };
  const adapter = withCapacityBudget(runner, env);
  const call = (path = "/v1/leases") =>
    adapter.fetch(
      new Request(`https://runner.test${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      }),
    );
  return { input, observed, ready, result, runner, call };
}

test("actual runner configuration preflight must succeed before reserving capacity", async () => {
  const { observed, runner, ready, call } = await harness();
  runner.preflight = async () => {
    throw new Error("missing Container image binding");
  };
  await assert.rejects(call(), /missing Container image binding/);
  assert.deepEqual(observed, { reserves: 0, releases: 0, submissions: 0 });
  runner.preflight = async () => ({ ...ready, leaseId: "wrong_lease" });
  assert.equal((await call()).status, 503);
  assert.equal(observed.reserves, 0);
  runner.preflight = async () => ready;
  assert.equal((await call()).status, 200);
  assert.deepEqual(observed, { reserves: 1, releases: 0, submissions: 1 });
});

test("a stopped process retains paid capacity until the trusted instance-stop readback", async () => {
  const { observed, result, input, call } = await harness();
  await call();
  Object.assign(result, { status: "failed", processStopped: true });
  await call(`/v1/leases/${input.lease.id}/readback`);
  assert.equal(observed.releases, 0);
  result.instanceStopped = true;
  await call(`/v1/leases/${input.lease.id}/readback`);
  assert.equal(observed.releases, 1);
});

test("replaying an already admitted provider job never reacquires its stopped reservation", async () => {
  const { observed, ready, result, call } = await harness();
  ready.admittedProviderReference = result.providerReference;
  Object.assign(result, { status: "failed", processStopped: true, instanceStopped: true });
  assert.equal((await call()).status, 200);
  assert.deepEqual(observed, { reserves: 0, releases: 1, submissions: 1 });
});
