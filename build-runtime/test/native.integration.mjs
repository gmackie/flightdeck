import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { build as bundle } from "esbuild";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { sha256 } from "../src/core.mjs";
import { spec as fixtureSpec } from "./fixtures.mjs";

const token = "native-test-credential-not-valid-in-any-deployment";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, predicate, deadline = 15000) {
  const end = Date.now() + deadline;
  let value;
  do {
    value = await fn();
    if (predicate(value)) return value;
    await sleep(50);
  } while (Date.now() < end);
  assert.fail(`Native runtime did not converge: ${JSON.stringify(value)}`);
}
// The orchestrator, alarms, SQLite restart, capacity DO, artifact adapter, and R2
// are real workerd. Source/runner protocol peers below are explicit test fixtures;
// this test is never counted as a Cloudflare Container or Bazel execution.
test("native workerd persists a bounded build, provider identity, and registered R2 artifact across restart", {
  timeout: 60000,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), "flightdeck-build-native-"));
  const runtimePath = resolve(new URL("../src/index.js", import.meta.url).pathname);
  const artifactPath = resolve(
    new URL("../adapters/artifact/registry.mjs", import.meta.url).pathname,
  );
  const admissionPath = resolve(new URL("../src/admission.mjs", import.meta.url).pathname);
  const scriptPath = join(directory, "worker.mjs");
  const harness = `
    import runtime, {BuildDO as BaseBuildDO, BuildIndexDO, RunnerDO} from ${JSON.stringify(runtimePath)};
    import {createArtifactRegistry} from ${JSON.stringify(artifactPath)};
    import {RunnerCapacityDO} from ${JSON.stringify(admissionPath)};
    export {BuildIndexDO, RunnerDO, RunnerCapacityDO};
    const connected = env => ({...env,ARTIFACT_ADAPTER:createArtifactRegistry({workspaceId:env.WORKSPACE_ID,bucket:env.OBJECTS})});
    export class BuildDO extends BaseBuildDO {constructor(ctx,env){super(ctx,connected(env));}
      async perform(effect,state){try{return await super.perform(effect,state);}catch(error){console.error('native effect',effect.kind,error.message);throw error;}}}
    export default {async fetch(request,env){
      const path=new URL(request.url).pathname;
      if(path==='/test/stage') return Response.json(await connected(env).ARTIFACT_ADAPTER.stage(await request.json()));
      if(path==='/test/read') return Response.json(await connected(env).ARTIFACT_ADAPTER.read(await request.json()));
      if(path==='/test/capacity') {
        const {method,input}=await request.json();
        try {return Response.json(await env.RUNNER_CAPACITY.getByName(env.WORKSPACE_ID)[method](input));}
        catch(error){return Response.json({error:String(error)}, {status:409});}
      }
      return runtime.fetch(request,connected(env));
    }};`;
  await bundle({
    stdin: { contents: harness, resolveDir: directory, sourcefile: "harness.mjs" },
    bundle: true,
    format: "esm",
    platform: "browser",
    external: ["cloudflare:workers"],
    outfile: scriptPath,
  });
  const spec = fixtureSpec(),
    workspaceId = "ws_1";
  let submission,
    posts = 0,
    complete = false,
    manifestHandle;
  const options = {
    rootPath: directory,
    resourcePersistencePath: join(directory, "state"),
    // The pinned Miniflare/workerd release supports this date. Cloud execution
    // against the deployment's newer date is recorded separately.
    workers: [
      {
        name: "runtime",
        modules: true,
        scriptPath,
        compatibilityDate: "2026-11-24",
        bindings: {
          WORKSPACE_ID: workspaceId,
          GATEWAY_TOKEN: token,
          ENABLE_EXECUTION: "true",
          MAX_CONCURRENT_RUNNERS: "1",
        },
        durableObjects: Object.fromEntries(
          ["BuildDO", "BuildIndexDO", "RunnerDO", "RunnerCapacityDO"].map((className, i) => [
            ["BUILDS", "BUILD_INDEX", "RUNNERS", "RUNNER_CAPACITY"][i],
            { className, useSQLite: true },
          ]),
        ),
        r2Buckets: ["OBJECTS"],
        serviceBindings: {
          SOURCE_ADAPTER: async (request) =>
            new URL(request.url).pathname === "/v1/build-specs/resolve"
              ? Response.json({ spec })
              : Response.json({
                  verified: true,
                  snapshot: spec.source,
                  snapshotHandle: "native-test-source",
                }),
          RUNNER_ADAPTER: async (request) => {
            const path = new URL(request.url).pathname,
              input = await request.json();
            if (path === "/v1/leases") {
              posts++;
              submission ??= input;
            }
            assert(submission);
            return Response.json({
              leaseId: submission.lease.id,
              attemptId: submission.attemptId,
              fence: submission.lease.fence,
              providerReference: "test-provider-durable-job-1",
              status: complete ? "succeeded" : "running",
              ...(complete
                ? { processStopped: true, exitCode: 0, bepComplete: true, manifestHandle }
                : {}),
            });
          },
        },
      },
    ],
  };
  let mf;
  const call = async (path, body) => {
    const response = await mf.dispatchFetch("https://native.test" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const value = await response.json();
    assert(response.ok, JSON.stringify(value));
    return value;
  };
  try {
    mf = new Miniflare(convertV4MiniflareOptions(options));
    const request = { workspaceId, idempotencyKey: "native-workerd-build", spec };
    const started = await call("/v1/builds", request);
    const id = started.build.id,
      read = () => call(`/v1/builds/${id}?workspaceId=${workspaceId}`);
    try {
      await until(read, (value) => value.build.phase === "running");
    } catch (error) {
      console.error(
        JSON.stringify(await call(`/v1/builds/${id}/events?workspaceId=${workspaceId}`)),
      );
      throw error;
    }
    assert.equal(posts, 1);
    await mf.dispose();
    mf = new Miniflare(convertV4MiniflareOptions(options));
    assert.equal((await call("/v1/builds", request)).build.id, id);
    assert.equal((await read()).build.attempts.length, 1);
    const files = await Promise.all(
      [
        { path: "evidence/build-events.jsonl", kind: "bep", text: '{"lastMessage":true}\n' },
        {
          path: "evidence/execution.json",
          kind: "command",
          text: '{"fixture":true,"exitCode":0}\n',
        },
      ].map(async ({ text, ...meta }) => ({
        ...meta,
        digest: await sha256(text),
        size: Buffer.byteLength(text),
        contentBase64: Buffer.from(text).toString("base64"),
      })),
    );
    const binding = {
      workspaceId,
      buildId: id,
      attemptId: submission.attemptId,
      specDigest: submission.specDigest,
      sourceManifestDigest: spec.source.manifestDigest,
      recipeDigest: spec.recipeDigest,
    };
    manifestHandle = (await call("/test/stage", { ...binding, files })).manifestHandle;
    complete = true;
    const finished = await until(read, (value) => value.build.outcome === "succeeded");
    assert.equal(finished.build.cleanup.status, "confirmed");
    assert.equal(posts, 1, "Restart and replays must not launch a second provider job");
    const retained = await call("/test/read", { ...binding, manifestHandle });
    assert.equal(retained.registered, true);
    assert.equal(retained.manifest.files.length, 2);
    const first = { workspaceId, leaseId: "native_lease_1", requestDigest: await sha256("one") };
    assert.equal(
      (await call("/test/capacity", { method: "reserve", input: first })).admitted,
      true,
    );
    const denied = await mf.dispatchFetch("https://native.test/test/capacity", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "reserve", input: { ...first, leaseId: "native_lease_2" } }),
    });
    assert.equal(denied.status, 409);
    await mf.dispose();
    mf = new Miniflare(convertV4MiniflareOptions(options));
    assert.equal(
      (await call("/test/capacity", { method: "reserve", input: first })).replayed,
      true,
    );
    await call("/test/capacity", {
      method: "release",
      input: { workspaceId, leaseId: first.leaseId },
    });
    assert.equal(
      (
        await call("/test/capacity", {
          method: "reserve",
          input: { ...first, leaseId: "native_lease_2" },
        })
      ).admitted,
      true,
    );
    assert.equal((await read()).build.outcome, "succeeded");
    await call("/test/capacity", {
      method: "release",
      input: { workspaceId, leaseId: "native_cancel_before_submit" },
    });
    await mf.dispose();
    mf = new Miniflare(convertV4MiniflareOptions(options));
    const cancelledReservation = await mf.dispatchFetch("https://native.test/test/capacity", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        method: "reserve",
        input: { ...first, leaseId: "native_cancel_before_submit" },
      }),
    });
    assert.equal(cancelledReservation.status, 409);
    assert.match((await cancelledReservation.json()).error, /cannot be reacquired/);
  } finally {
    await mf?.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});
