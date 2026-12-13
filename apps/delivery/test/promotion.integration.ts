import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { digest, publishPlan } from "@flightdeckhq/delivery";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { promotionPin } from "../scripts/promotion-pin.mjs";
import { packWorkerPackage } from "../scripts/worker-package.mjs";
import { currentEpoch, providerOperation } from "../src/executor-provider.ts";
import { registration } from "../src/worker-promotion.ts";
import {
  approvalRecord,
  target as baseTarget,
  execute,
  h,
  workspaceId,
} from "./executor-fixture.ts";

const target = { ...baseTarget, targetId: "worker:runway:staging" };
const uuid = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "runway-promotion-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "source"),
    folder = join(root, "package"),
    readback = join(root, "readback");
  await mkdir(join(source, "build"), { recursive: true });
  await mkdir(join(source, ".assets"));
  await writeFile(join(source, "build/worker.js"), "export default {}; export class Store {}");
  await writeFile(join(source, ".assets/index.html"), "ready");
  await writeFile(
    join(source, "wrangler.jsonc"),
    JSON.stringify({
      name: "runway-delivery-staging",
      compatibility_date: "2026-11-24",
      compatibility_flags: ["nodejs_compat"],
      assets: { directory: ".assets", binding: "ASSETS", run_worker_first: true },
      durable_objects: { bindings: [{ name: "STORE", class_name: "Store" }] },
      version_metadata: { binding: "CF_VERSION_METADATA" },
      services: [],
      migrations: [{ tag: "v1", new_sqlite_classes: ["Store"] }],
    }),
  );
  const { artifact } = await packWorkerPackage(
    "runway",
    source,
    {
      workspaceId,
      systemId: target.systemId,
      source: { repositoryId: target.repositoryId, revision: "c".repeat(40), treeDigest: h("a") },
      build: { id: "build", recipeDigest: target.buildRecipeDigest, toolchainDigest: h("a") },
    },
    folder,
  );
  for (const key of ["modules", "assets", "migrations"])
    await cp(join(folder, key), join(readback, key), { recursive: true });
  const record = {
    stage: "staging",
    account: "a".repeat(32),
    product: "runway",
    targetId: target.targetId,
    targetDigest: await digest(target),
    environmentId: "staging",
    stagingEnvironmentId: "staging",
    deployment: uuid(1),
    candidateVersion: uuid(3),
    epoch: 7,
    packageDigest: artifact.digest,
    configurationDigest: target.configurationDigest,
    version: {
      id: uuid(3),
      annotations: { "workers/message": "runway:" + artifact.digest },
      resources: {
        script: { etag: "a".repeat(64) },
        bindings: [{ name: "CF_VERSION_METADATA", type: "version_metadata" }],
      },
    },
  };
  const pin = await promotionPin(folder, readback, record, [target]);
  const bindings = {
    PROMOTION: JSON.stringify(pin),
    STAGE: "staging",
    DEPLOY_TARGETS: JSON.stringify([target]),
    CF_DEPLOY_TOKEN: "test-only-deployer",
    OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN: "test-only-approval-binding-token-not-live",
  };
  return { artifact, folder, readback, record, pin, bindings, root };
}

test("independent readback, stage, version and manual production approval are mandatory", async (t) => {
  const f = await fixture(t);
  await assert.rejects(promotionPin(f.folder, f.folder, f.record, [target]));
  await assert.rejects(
    promotionPin(f.folder, f.readback, { ...f.record, candidateVersion: uuid(9) }, [target]),
  );
  await assert.rejects(registration({ ...f.bindings, STAGE: "production" }));
  await assert.rejects(
    promotionPin(f.folder, f.readback, f.record, [
      { ...target, reader: { ...target.reader, subject: "other" } },
    ]),
  );
  await assert.rejects(
    promotionPin(f.folder, f.readback, { ...f.record, environmentId: "production" }, [target]),
  );
  const prod = { ...target, targetId: "worker:runway:production" };
  await assert.rejects(
    registration({
      ...f.bindings,
      STAGE: "production",
      DEPLOY_TARGETS: JSON.stringify([prod]),
      PROMOTION: JSON.stringify({
        ...f.pin,
        targetId: prod.targetId,
        targetDigest: await digest(prod),
        stage: "production",
      }),
    }),
    /independent approval/,
  );
  const { revision: _, ...source } = target.plan;
  const stage = source.legs[0];
  const release = {
    ...prod,
    legId: "release",
    plan: await publishPlan({
      ...source,
      legs: [
        stage,
        {
          ...stage,
          id: "release",
          name: "Release",
          environmentId: "live",
          dependsOn: [stage.id],
          clearance: { ...stage.clearance, mode: "manual", requiredApprovals: 1 },
        },
      ],
    }),
  };
  const record = {
    ...f.record,
    stage: "production",
    environmentId: "live",
    targetId: release.targetId,
    targetDigest: await digest(release),
  };
  await assert.rejects(
    promotionPin(f.folder, f.readback, { ...record, stagingEnvironmentId: "other" }, [release]),
  );
  assert.equal((await promotionPin(f.folder, f.readback, record, [release])).environmentId, "live");
  await writeFile(join(f.readback, "assets/index.html"), "altered");
  await assert.rejects(promotionPin(f.folder, f.readback, f.record, [target]));
});

test("private provider fences competing writers and recovers a lost response by native deployment and health", async (t) => {
  const f = await fixture(t);
  const first = await execute("one", 7, f.artifact);
  const second = await execute("two", 7, f.artifact);
  const approvals = new Map(
    [first, second].map((input) => [input.approvalClaim.requestId, approvalRecord(input)]),
  );
  const base =
    "https://api.cloudflare.com/client/v4/accounts/" +
    f.record.account +
    "/workers/scripts/runway-delivery-staging";
  let posts = 0,
    healthy = false,
    drift = true,
    revoked = true;
  const deployments = [
    { id: uuid(1), annotations: {}, versions: [{ version_id: uuid(2), percentage: 100 }] },
  ];
  const response = (result: unknown) => Response.json({ success: true, result });
  const approval = async (request: Request) => {
    const row = approvals.get((await request.json()).requestId);
    return revoked
      ? new Response(null, { status: 403 })
      : Response.json({
          ok: true,
          data: { request: { ...row, observedAt: Date.now() } },
        });
  };
  const start = () =>
    new Miniflare(
      convertV4MiniflareOptions({
        resourcePersistencePath: join(f.root, "state"),
        workers: [
          {
            name: "promotion",
            modules: true,
            scriptPath: ".wrangler/promotion/promotion-provider.js",
            compatibilityDate: "2026-11-24",
            compatibilityFlags: ["nodejs_compat"],
            durableObjects: { PROMOTIONS: { className: "WorkerPromotions", useSQLite: true } },
            bindings: f.bindings,
            serviceBindings: {
              OPEN_APPROVAL_CLEARANCE: approval,
            },
            outboundService: async (request: Request) => {
              if (request.url === "https://runway-delivery-staging.gmac.workers.dev/health") {
                assert.equal(request.headers.has("authorization"), false);
                return Response.json(
                  { status: "available", service: "runway-delivery", configured: true },
                  { headers: { "x-runway-version": healthy ? uuid(3) : uuid(2) } },
                );
              }
              assert.equal(
                request.headers.get("authorization"),
                "Bearer " + f.bindings.CF_DEPLOY_TOKEN,
              );
              if (request.url === base + "/versions/" + uuid(3))
                return response(drift ? { ...f.record.version, resources: {} } : f.record.version);
              if (request.url === base + "/deployments?per_page=2")
                return response({ deployments });
              assert.equal(request.url, base + "/deployments");
              assert.equal(request.method, "POST");
              const body = await request.json();
              assert.deepEqual(body.versions, [{ version_id: uuid(3), percentage: 100 }]);
              posts++;
              deployments.unshift({ id: uuid(4), ...body });
              return new Response("response lost", { status: 502 });
            },
          },
          {
            name: "executor",
            modules: true,
            scriptPath: ".wrangler/executor/executor.js",
            compatibilityDate: "2026-11-24",
            compatibilityFlags: ["nodejs_compat"],
            durableObjects: { JOURNAL: { className: "DeploymentJournal", useSQLite: true } },
            bindings: {
              DEPLOY_TARGETS: f.bindings.DEPLOY_TARGETS,
              OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN: f.bindings.OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN,
            },
            serviceBindings: {
              RUNWAY_STAGING_PROVIDER: "promotion",
              OPEN_APPROVAL_CLEARANCE: approval,
            },
          },
        ],
      }),
    );
  let runtime = start();
  t.after(() => runtime.dispose());
  const binding = { fetch: (request: Request) => runtime.dispatchFetch(request.url, request) };
  const epoch = () => currentEpoch(binding, target.targetId, workspaceId, "staging");
  const admitted = Date.now();
  const call = (input, submit) =>
    providerOperation(binding, target.targetId, input, admitted, submit);
  assert.equal(await epoch(), 7);
  await assert.rejects(call(first, true));
  drift = false;
  await assert.rejects(call(first, true));
  revoked = false;
  await assert.rejects(call(await execute("stale", 6, f.artifact), true));
  assert.equal(posts, 0);
  const executor = async (submit: boolean) => {
    const worker = await runtime.getWorker("executor");
    const base = "https://flightdeck-executor.internal/v1/";
    const request = submit
      ? new Request(base + "operations", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(first),
        })
      : new Request(
          base +
            "workspaces/" +
            workspaceId +
            "/operations/" +
            encodeURIComponent(first.operationId),
        );
    const res = await worker.fetch(request);
    assert.equal(res.status, 200);
    return res.json();
  };
  assert.equal((await executor(true)).status, "running");
  await Promise.all([call(first, true), call(first, true)]);
  assert.equal(posts, 1);
  await assert.rejects(epoch());
  await assert.rejects(call(second, true));
  assert.equal(await call(first, false), undefined);
  healthy = true;
  await runtime.dispose();
  runtime = start();
  const annotation = deployments[0].annotations;
  deployments[0].annotations = {};
  await assert.rejects(call(first, false));
  deployments[0].annotations = annotation;
  assert.equal(await call(first, false), undefined);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const settled = await executor(false);
  assert.equal(settled.status, "succeeded");
  const receipt = await call(first, false);
  assert.deepEqual(settled.receipt, receipt);
  assert.equal(receipt?.status, "succeeded");
  assert.equal(receipt.externalReference, uuid(4));
  assert.equal(JSON.parse(receipt.details).cloudflareVersionId, uuid(3));
  assert.equal(await epoch(), 8);
  assert.deepEqual(await call(first, true), receipt);
  assert.equal(posts, 1);
});
