import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  clearanceSubject,
  digest,
  openApprovalDecision,
  publishPlan,
  startFlight,
} from "@flightdeckhq/delivery";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { registeredTargets } from "../src/executor-admission.ts";
import { deliveryPorts, dispatchOperation } from "../src/providers.ts";

const h = (c: string) => "sha256:" + c.repeat(64);
const workspaceId = "acme";
const reader = { issuer: "https://id.example/api/auth", subject: "reader" };
const plan = await publishPlan({
  workspaceId,
  id: "launch",
  name: "Launch",
  maxConcurrentLegs: 1,
  legs: [
    {
      id: "stage",
      name: "Stage",
      kind: "deploy",
      dependsOn: [],
      environmentId: "staging",
      adapter: { id: "worker", revision: h("d") },
      requiredChecks: ["unit"],
      maxAttempts: 2,
      clearance: { mode: "auto", requiredApprovals: 0, policyRevision: h("c"), maxAgeSeconds: 300 },
    },
  ],
});
const target = {
  plan,
  reader,
  legId: "stage",
  targetId: "provider:worker",
  systemId: "weather",
  repositoryId: "weather-app",
  buildRecipeDigest: h("1"),
  configurationDigest: h("2"),
  policy: { id: "approved-policy", revision: h("3"), digest: h("4") },
};
async function execute(runId = "run-1", epoch = 7) {
  const run = await startFlight(plan, {
    id: runId,
    actor: reader,
    now: Date.now() - 2000,
    inputs: {
      candidate: {
        repositoryId: target.repositoryId,
        baseRevision: "b".repeat(40),
        headRevision: "c".repeat(40),
        treeDigest: h("a"),
      },
      specification: {
        workspaceId,
        authority: "kanbanger",
        kind: "specification",
        id: "spec",
        revision: "4",
      },
      artifact: {
        digest: h("5"),
        sourceTreeDigest: h("a"),
        buildRecipeDigest: target.buildRecipeDigest,
        manifestRef: {
          workspaceId,
          authority: "runway",
          kind: "flight-manifest",
          id: target.systemId,
          revision: h("5"),
        },
      },
      configurationDigest: target.configurationDigest,
    },
  });
  const bound = await clearanceSubject(run, "stage", { id: "staging", epoch });
  const operationId = "operation:" + runId + ":stage:1";
  return {
    schemaVersion: 1,
    operationId,
    workspaceId,
    ...bound,
    approvalClaim: {
      schema: "runway.openapproval-execution/v1",
      operationId,
      requestId: "rwc_" + (await digest(operationId)).slice(7),
      decisionId: "decision:" + runId,
      permitId: "permit:" + runId,
      state: "claimed",
      claimedAt: Date.now() - 1000,
      expiresAt: Date.now() + 60000,
      result: null,
      receiptId: null,
    },
  };
}
const base = "https://flightdeck-executor.internal";
const operationPath = (id: string) => "/v1/workspaces/acme/operations/" + encodeURIComponent(id);
const environmentPath = "/v1/workspaces/acme/environments/staging";
const version = "00000000-0000-4000-8000-000000000011";

async function setup(t) {
  await registeredTargets(JSON.stringify([target]));
  const directory = await mkdtemp(join(tmpdir(), "runway-executor-"));
  const token = "example-only-clearance-binding-integration";
  const approvals = new Map();
  const provider = new Map();
  const state = {
    posts: 0,
    reads: 0,
    epoch: 7,
    loseResponse: false,
    wrongTarget: false,
    registrations: [target],
  };
  function approve(input, patch = {}) {
    const { requestId, decisionId, schema: _, ...claim } = input.approvalClaim;
    approvals.set(requestId, {
      schema: "openapproval.runway-clearance/v1",
      id: requestId,
      decisionId,
      revision: 2,
      workspaceId,
      subjectDigest: input.subjectDigest,
      action: "flightdeck.leg.dispatch",
      policy: target.policy,
      mode: "auto",
      state: "approved",
      requester: reader,
      initiator: reader,
      verification: { verdictId: "verified", verdictDigest: h("9") },
      evidenceDigest: h("9"),
      authorityEpoch: "one",
      requiredApprovals: 0,
      approvals: [],
      reasonCodes: [],
      createdAt: claim.claimedAt - 1,
      updatedAt: claim.claimedAt,
      issuedAt: claim.claimedAt - 1,
      expiresAt: claim.expiresAt + 5000,
      claim,
      ...patch,
    });
  }
  async function observe(input, patch = {}, id = "receipt:" + input.subject.runId) {
    const { operationId, subject, subjectDigest } = input;
    const body = {
      id,
      workspaceId,
      operationId,
      subjectDigest,
      runId: subject.runId,
      legId: subject.leg.id,
      attempt: 1,
      adapter: subject.leg.adapter,
      status: "succeeded",
      effects: "applied",
      artifact: subject.artifact,
      environmentEpoch: subject.environment.epoch,
      observedAt: Date.now(),
      externalReference: "job:" + operationId,
      details: JSON.stringify({ phase: "verified", cloudflareVersionId: version }),
      ...patch,
    };
    const receipt = { ...body, digest: await digest(body) };
    const envelope = {
      targetId: target.targetId,
      workspaceId,
      operationId,
      subjectDigest,
      status: receipt.status,
      receipt,
    };
    provider.set(operationId, envelope);
    return receipt;
  }
  function start() {
    return new Miniflare(
      convertV4MiniflareOptions({
        resourcePersistencePath: join(directory, "state"),
        workers: [
          {
            name: "executor",
            modules: true,
            scriptPath: ".wrangler/executor/executor.js",
            compatibilityDate: "2026-11-24",
            compatibilityFlags: ["nodejs_compat"],
            durableObjects: { JOURNAL: { className: "DeploymentJournal", useSQLite: true } },
            bindings: {
              DEPLOY_TARGETS: JSON.stringify(state.registrations),
              OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN: token,
            },
            serviceBindings: {
              OPEN_APPROVAL_CLEARANCE: async (request: Request) => {
                assert.equal(request.url, "https://openapproval-runway.internal/v1/runway/read");
                assert.equal(request.headers.get("authorization"), "Bearer " + token);
                const body = await request.json();
                assert.deepEqual(body.actor, reader);
                assert.equal(body.workspaceId, workspaceId);
                const row = approvals.get(body.requestId);
                return row
                  ? Response.json({
                      ok: true,
                      data: { request: { observedAt: Date.now(), ...row } },
                    })
                  : new Response(null, { status: 404 });
              },
              DEPLOY_PROVIDER: async (request: Request) => {
                assert.equal(request.headers.get("authorization"), null);
                const path =
                  "https://runway-deploy-provider.internal/v1/targets/" +
                  encodeURIComponent(target.targetId);
                if (request.url === path) {
                  return Response.json({
                    targetId: state.wrongTarget ? "crossed" : target.targetId,
                    workspaceId,
                    environmentId: "staging",
                    epoch: state.epoch,
                  });
                }
                if (request.method === "POST") {
                  state.posts++;
                  const body = await request.json();
                  assert.equal(request.url, path + "/operations");
                  assert.equal(body.targetId, target.targetId);
                  assert.equal(request.headers.get("idempotency-key"), body.operationId);
                  assert.equal(body.subject.environment.epoch, state.epoch);
                  assert.ok(!provider.has(body.operationId));
                  const result = {
                    operationId: body.operationId,
                    workspaceId,
                    subjectDigest: body.subjectDigest,
                    targetId: target.targetId,
                    status: "running",
                  };
                  provider.set(body.operationId, result);
                  if (state.loseResponse) return new Response("lost", { status: 503 });
                  return Response.json(result);
                }
                state.reads++;
                const id = decodeURIComponent(new URL(request.url).pathname.split("/").at(-1)!);
                assert.equal(request.url, path + "/operations/" + encodeURIComponent(id));
                return provider.has(id)
                  ? Response.json(provider.get(id))
                  : new Response(null, { status: 404 });
              },
            },
          },
        ],
      }),
    );
  }
  let runtime = start();
  t.after(async () => {
    await runtime.dispose();
    await rm(directory, { recursive: true, force: true });
  });
  const get = (path: string) => runtime.dispatchFetch(base + path);
  const post = (body) =>
    runtime.dispatchFetch(base + "/v1/operations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const env = {
    EXECUTOR: {
      fetch: async (request: Request) =>
        request.method === "POST" ? post(await request.json()) : get(new URL(request.url).pathname),
    },
    OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN: token,
    OPEN_APPROVAL_CLEARANCE: {
      fetch: async (request: Request) => {
        const body = await request.json();
        const approved = approvals.get(body.requestId);
        if (request.url.endsWith("/claim-execution"))
          assert.equal(body.operationId, approved.claim.operationId);
        else assert.ok(request.url.endsWith("/read"));
        return Response.json({
          ok: true,
          data: { request: { observedAt: Date.now(), ...approved } },
        });
      },
    },
    RUNWAY_CLEARANCE_POLICIES: JSON.stringify([
      {
        workspaceId,
        planId: plan.id,
        planRevision: plan.revision,
        legId: target.legId,
        policy: target.policy,
      },
    ]),
    KANBANGER_ORIGIN: "https://work.example",
    KANBANGER_READ_TOKEN: "read-only",
    KANBANGER_PLAN_PROJECTS: JSON.stringify({ acme: { launch: "weather-project" } }),
    KANBANGER: {
      fetch: async () =>
        Response.json({
          id: "spec",
          revision: 4,
          projectId: "weather-project",
          status: "approved",
          counts: { approved: 1, proposed: 0 },
        }),
    },
    EXECUTOR_ADAPTERS: JSON.stringify([{ ...plan.legs[0].adapter, kinds: ["deploy"] }]),
    FLIGHTDECK_ORIGIN: "https://delivery.example",
  };
  return {
    state,
    approve,
    observe,
    provider,
    get,
    post,
    env,
    approvals,
    restart: async () => {
      await runtime.dispose();
      runtime = start();
    },
  };
}

test("private executor keeps one provider submission through overlap, restart, lost reply and immutable readback", async (t) => {
  const f = await setup(t);
  const first = await execute();
  const second = await execute("run-2");
  f.approve(first);
  f.approve(second);
  const ports = deliveryPorts(f.env, {}, { sql: { exec() {} } }, async () => {});
  assert.deepEqual(await ports.environment(workspaceId, "staging"), { id: "staging", epoch: 7 });
  f.state.loseResponse = true;
  const results = await Promise.all([f.post(first), f.post(first)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 503]);
  assert.equal(f.state.posts, 1);
  assert.equal((await f.post(second)).status, 409);
  assert.equal((await f.get(environmentPath)).status, 409);
  const path = operationPath(first.operationId);
  assert.equal((await f.get(path.replace("acme", "other"))).status, 404);
  assert.equal(
    (await f.post({ ...first, approvalClaim: { ...first.approvalClaim, permitId: "changed" } }))
      .status,
    409,
  );
  await f.restart();
  const operation = { ...first, id: first.operationId };
  assert.equal(await dispatchOperation(f.env, operation, false), null);
  assert.equal((await (await f.post(first)).json()).status, "running");
  const unknown = await f.observe(first, { status: "unknown", effects: "unknown" }, "uncertain");
  assert.deepEqual(await dispatchOperation(f.env, operation, false), unknown);
  assert.equal((await f.post(second)).status, 409);
  f.state.epoch = 8;
  await f.observe(first, {}, "uncertain");
  assert.equal((await f.get(path)).status, 409);
  const applied = await f.observe(first);
  assert.deepEqual(await dispatchOperation(f.env, operation, false), applied);
  await f.restart();
  f.provider.clear();
  const reads = f.state.reads;
  assert.deepEqual((await (await f.post(first)).json()).receipt, applied);
  assert.deepEqual(await dispatchOperation(f.env, operation, false), applied);
  assert.deepEqual(await (await f.get(path + "/receipts/uncertain")).json(), unknown);
  assert.deepEqual(await (await f.get(path + "/receipts/" + applied.id)).json(), applied);
  assert.equal((await f.get(path.replace("acme", "other") + "/receipts/uncertain")).status, 404);
  assert.equal(f.state.reads, reads);
  assert.equal((await f.post(second)).status, 409);
  assert.deepEqual(await ports.environment(workspaceId, "staging"), { id: "staging", epoch: 8 });
  assert.equal(f.state.posts, 1);
});

test("executor blocks unregistered, expired, crossed and changed authority before a mutation", async (t) => {
  const f = await setup(t);
  const input = await execute();
  for (const patch of [
    { unexpected: "https://untrusted.example" },
    { approvalClaim: undefined },
    { operationId: "wrong" },
    { workspaceId: "other" },
    { subjectDigest: h("a") },
  ])
    assert.ok(!(await f.post({ ...input, ...patch })).ok);
  const subject = input.subject;
  for (const change of [
    { leg: { ...subject.leg, kind: "build" } },
    { leg: { ...subject.leg, adapter: { ...subject.leg.adapter, revision: h("8") } } },
    { artifact: null },
    { artifact: { ...subject.artifact, buildRecipeDigest: h("7") } },
    { candidate: { ...subject.candidate, repositoryId: "other" } },
    { requiredChecks: [] },
    { configurationDigest: h("a") },
    { plan: { ...subject.plan, revision: h("a") } },
    { environment: { id: "staging", epoch: 6 } },
    { environment: { id: "production", epoch: 7 } },
  ]) {
    const modified = { ...input, subject: { ...subject, ...change } };
    modified.subjectDigest = await digest(modified.subject);
    f.approve(modified);
    assert.ok(!(await f.post(modified)).ok);
  }
  for (const patch of [
    { state: "revoked" },
    { mode: "manual", requiredApprovals: 0 },
    {
      mode: "manual",
      requiredApprovals: 1,
      approvals: [
        {
          id: "self",
          actor: reader,
          personId: "person",
          authorityRevision: "rev",
          assuranceProfile: "step-up",
          decidedAt: input.approvalClaim.claimedAt,
        },
      ],
    },
    { subjectDigest: h("0") },
    { decisionId: "alternate" },
    { claim: null },
    { workspaceId: "other" },
    { observedAt: Date.now() - 32000 },
    { policy: { ...target.policy, id: "changed" } },
  ]) {
    f.approve(input, patch);
    assert.equal((await f.post(input)).status, 403);
  }
  const expired = {
    ...input,
    approvalClaim: { ...input.approvalClaim, expiresAt: Date.now() - 20 },
  };
  f.approve(expired);
  assert.equal((await f.post(expired)).status, 403);
  f.approve(input);
  f.state.wrongTarget = true;
  assert.equal((await f.post(input)).status, 503);
  assert.equal(f.state.posts, 0);
  const { revision: _, ...definition } = plan;
  const otherPlan = await publishPlan({ ...definition, workspaceId: "other" });
  await assert.rejects(registeredTargets(JSON.stringify([target, { ...target, plan: otherPlan }])));
});

test("invalid provider evidence remains fenced and a confirmed failure with no effects releases the target", async (t) => {
  const f = await setup(t);
  const first = await execute();
  const second = await execute("run-2");
  f.approve(first);
  f.approve(second);
  assert.equal((await f.post(first)).status, 200);
  const path = operationPath(first.operationId);
  for (const patch of [
    { workspaceId: "other" },
    { operationId: "other" },
    { subjectDigest: h("3") },
    { environmentEpoch: 8 },
    { artifact: null },
    { observedAt: 0 },
    { effects: "none" },
    {},
  ]) {
    await f.observe(first, patch);
    assert.equal((await f.get(path)).status, 503);
    assert.equal((await f.get(path + "/receipts/receipt:run-1")).status, 404);
  }
  const failure = await f.observe(first, { status: "failed", effects: "none" });
  assert.deepEqual((await (await f.get(path)).json()).receipt, failure);
  assert.equal((await f.post(second)).status, 200);
  const appliedFailure = await f.observe(second, { status: "failed", effects: "applied" });
  assert.deepEqual(
    (await (await f.get(operationPath(second.operationId))).json()).receipt,
    appliedFailure,
  );
  assert.equal((await f.get(environmentPath)).status, 409);
  assert.equal(f.state.posts, 2);
});

test("Runway dispatchOperation POST and receipt readback use the private executor contract", async (t) => {
  const f = await setup(t);
  const input = await execute();
  f.approve(input);
  const record = f.approvals.get(input.approvalClaim.requestId);
  const operation = {
    ...input,
    id: input.operationId,
    legId: input.subject.leg.id,
    actor: reader,
    openApproval: openApprovalDecision({ ...record, observedAt: Date.now() }),
  };
  let admissions = 0;
  assert.equal(
    await dispatchOperation(f.env, operation, true, () => {
      admissions++;
    }),
    null,
  );
  assert.equal(admissions, 3);
  assert.equal(f.state.posts, 1);
  f.state.epoch = 8;
  const receipt = await f.observe(input);
  assert.deepEqual(await dispatchOperation(f.env, operation, false), receipt);
  const ports = deliveryPorts(f.env, {}, { sql: { exec() {} } }, async () => {});
  const run = {
    plan,
    legs: [{ id: input.subject.leg.id, current: { operationId: operation.id } }],
  };
  assert.deepEqual(
    await ports.executionReceipt(receipt.id, workspaceId, run, input.subject.leg.id),
    receipt,
  );
});

test("Runway sends only approved build subjects to the private Bazel binding and reads its receipts", async (t) => {
  const f = await setup(t);
  const input = await execute("build-run");
  const adapter = { id: "bazel-build", revision: h("8") };
  const buildPlan = await publishPlan({
    id: plan.id,
    name: plan.name,
    workspaceId,
    maxConcurrentLegs: 1,
    legs: [
      {
        id: "compile",
        name: "Compile",
        kind: "build",
        adapter,
        dependsOn: [],
        maxAttempts: 2,
        requiredChecks: ["unit"],
        clearance: plan.legs[0].clearance,
      },
    ],
  });
  const { candidate, specification, configurationDigest } = input.subject;
  const run = await startFlight(buildPlan, {
    id: "build-run",
    actor: reader,
    now: Date.now(),
    inputs: { candidate, specification, configurationDigest, artifact: null },
  });
  const { subject, subjectDigest } = await clearanceSubject(run, "compile", null);
  const leg = subject.leg;
  const operationId = "operation:build-run:compile:1";
  const admitted = {
    ...input,
    subject,
    operationId,
    subjectDigest,
    approvalClaim: { ...input.approvalClaim, operationId },
  };
  f.approve(admitted);
  const record = f.approvals.get(admitted.approvalClaim.requestId);
  const operation = {
    id: operationId,
    subject,
    workspaceId,
    subjectDigest: admitted.subjectDigest,
    legId: leg.id,
    actor: reader,
    openApproval: openApprovalDecision({ ...record, observedAt: Date.now() }),
  };
  const registry = [{ ...adapter, kinds: ["build"] }];
  const env = {
    ...f.env,
    EXECUTOR_ADAPTERS: JSON.stringify(registry),
    RUNWAY_CLEARANCE_POLICIES: JSON.stringify([
      {
        workspaceId,
        planId: subject.plan.id,
        planRevision: subject.plan.revision,
        legId: leg.id,
        policy: target.policy,
      },
    ]),
  };
  const send = () => dispatchOperation(env, operation, true, () => {});
  await assert.rejects(send, { code: "adapter_not_registered" });
  let posts = 0;
  let receipt;
  const { validateExecute, makeReceipt } = await import("../../../build-runtime/src/core.mjs");
  env.BAZEL_EXECUTOR = {
    fetch: async (request: Request) => {
      const path = new URL(request.url).pathname;
      if (request.method === "POST") {
        posts++;
        assert.equal(path, "/v1/operations");
        const body = await request.json();
        assert.equal("approvalClaim" in body, false);
        await validateExecute(body, workspaceId, registry);
        assert.equal(body.subjectDigest, admitted.subjectDigest);
        return Response.json({ operationId, status: "running" });
      }
      if (path.endsWith("/receipts/" + encodeURIComponent(receipt.id)))
        return Response.json(receipt);
      assert.equal(path, operationPath(operationId));
      return Response.json({ operationId, status: receipt.status, receipt });
    },
  };
  await assert.rejects(
    dispatchOperation(env, { ...operation, id: "other" }, true, () => {}),
    { code: "execution_mismatch" },
  );
  // A revocation during the specification read must be observed before dispatch.
  const readSpec = env.KANBANGER.fetch;
  env.KANBANGER.fetch = async () => {
    f.approve(admitted, { claim: { ...record.claim, permitId: "replaced" } });
    return readSpec();
  };
  await assert.rejects(send, { code: "claim_mismatch" });
  assert.equal(posts, 0);
  env.KANBANGER.fetch = readSpec;
  f.approve(admitted);
  assert.equal(await send(), null);
  assert.equal(posts, 1);
  assert.equal(f.state.posts, 0);
  receipt = await makeReceipt(
    {
      operation: admitted,
      workspaceId,
      outcome: "failed",
      receipts: [],
      attempts: [{ providerReference: "job-1", outcomeKnown: true, exitCode: 1 }],
    },
    Date.now(),
  );
  assert.deepEqual(await dispatchOperation(env, operation, false), receipt);
  const ports = deliveryPorts(env, {}, { sql: { exec() {} } }, async () => {});
  run.legs[0].current.operationId = operationId;
  assert.deepEqual(await ports.executionReceipt(receipt.id, workspaceId, run, leg.id), receipt);
  assert.equal(posts, 1);
});
