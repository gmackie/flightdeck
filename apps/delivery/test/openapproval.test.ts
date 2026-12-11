import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  type ClearanceSubject,
  digest,
  type OpenApprovalContext,
  type OperationIntent,
  type OperationReceipt,
  openApprovalDecision,
  type RunwayClearanceRecord,
  SqlFlightStore,
  type SqlPort,
  type Verdict,
} from "@flightdeckhq/delivery";
import { openApprovalRecordFixture } from "../../../packages/delivery/tests/fixtures/openapproval.ts";
import { authorize } from "../src/auth.ts";
import type { AuthContext, DeliveryEnv } from "../src/bindings.ts";
import {
  claimApprovalExecution,
  clearanceRegistration,
  openApprovalPorts,
  openApprovalRequest,
  recordApprovalExecution,
} from "../src/openapproval.ts";
import { dispatchOperation } from "../src/providers.ts";

const source = JSON.parse(
  readFileSync(
    new URL("../../../packages/delivery/fixtures/clearance-v1.json", import.meta.url),
    "utf8",
  ),
) as { subject: ClearanceSubject; subjectDigest: string; verdict: Verdict };
const actor = { issuer: "https://id.example", subject: "operator" };
const h = (c: string) => `sha256:${c.repeat(64)}`;
function context(): OpenApprovalContext {
  const now = Date.now();
  return {
    actor,
    initiatedBy: actor,
    subject: structuredClone(source.subject),
    subjectDigest: source.subjectDigest,
    verdict: { ...structuredClone(source.verdict), issuedAt: now, expiresAt: now + 60000 },
  };
}
function store() {
  const db = new DatabaseSync(":memory:");
  const sql: SqlPort = {
    exec(query, ...bindings) {
      if (!bindings.length && query.includes("CREATE TABLE")) {
        db.exec(query);
        return { toArray: () => [] };
      }
      const rows = db.prepare(query).all(...bindings);
      return { toArray: () => rows as never[] };
    },
  };
  return {
    db,
    store: new SqlFlightStore(sql, {
      transactionSync(callback) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const result = callback();
          db.exec("COMMIT");
          return result;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
    }),
  };
}
function environment(fetch: (request: Request) => Promise<Response>): DeliveryEnv {
  return {
    RUNWAY_CLEARANCE_POLICIES: JSON.stringify([
      {
        workspaceId: source.subject.workspaceId,
        planId: source.subject.plan.id,
        planRevision: source.subject.plan.revision,
        legId: source.subject.leg.id,
        policy: { id: "test-clearance-policy", revision: h("b"), digest: h("c") },
      },
    ]),
    OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN: "synthetic-test-bridge-token-only-0000000000",
    OPEN_APPROVAL_CLEARANCE: { fetch },
  } as unknown as DeliveryEnv;
}
function operationFor(ctx: OpenApprovalContext, record: RunwayClearanceRecord): OperationIntent {
  return {
    id: `operation:${ctx.subject.runId}:${ctx.subject.leg.id}:1`,
    workspaceId: ctx.subject.workspaceId,
    runId: ctx.subject.runId,
    legId: ctx.subject.leg.id,
    attempt: 1,
    subjectDigest: ctx.subjectDigest,
    subject: ctx.subject,
    state: "running",
    createdAt: Date.now(),
    actor,
    openApproval: openApprovalDecision(record),
  };
}

test("clearance registry is exact, closed and cannot shadow a policy with a duplicate", () => {
  const env = environment(async () => {
    throw new Error("unused");
  });
  assert.equal(
    clearanceRegistration(
      env,
      source.subject.workspaceId,
      source.subject.plan.id,
      source.subject.plan.revision,
      source.subject.leg.id,
    ).policy.id,
    "test-clearance-policy",
  );
  assert.throws(
    () =>
      clearanceRegistration(
        env,
        "wrong",
        source.subject.plan.id,
        source.subject.plan.revision,
        source.subject.leg.id,
      ),
    { code: "approval_policy_not_configured" },
  );
  const values = JSON.parse(env.RUNWAY_CLEARANCE_POLICIES!);
  for (const bad of [
    [...values, ...values],
    [{ ...values[0], token: "private-marker" }],
    [{ ...values[0], policy: { ...values[0].policy, digest: "unversioned" } }],
  ]) {
    assert.throws(
      () =>
        clearanceRegistration(
          { ...env, RUNWAY_CLEARANCE_POLICIES: JSON.stringify(bad) },
          source.subject.workspaceId,
          source.subject.plan.id,
          source.subject.plan.revision,
          source.subject.leg.id,
        ),
      (error) => !String(error).includes("private-marker"),
    );
  }
});

test("pending submit retries reuse durable identity while policy/evidence/key drift is refused before network", async (t) => {
  const connection = store();
  t.after(() => connection.db.close());
  const ctx = context();
  let calls = 0;
  const record = await openApprovalRecordFixture(ctx, Date.now(), {
    state: "pending",
    decisionId: null,
  });
  const env = environment(async (request) => {
    calls++;
    assert.equal(new URL(request.url).pathname, "/v1/runway/submit");
    assert.equal(
      request.headers.get("authorization"),
      `Bearer ${env.OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN}`,
    );
    assert.equal(
      ((await request.json()) as { subjectDigest: string }).subjectDigest,
      ctx.subjectDigest,
    );
    return Response.json({ ok: true, data: { request: record } });
  });
  const first = await openApprovalPorts(env, connection.store).request(ctx, "submission-1");
  const replay = await openApprovalPorts(env, connection.store).request(ctx, "submission-1");
  assert.equal(first.request.id, replay.request.id);
  assert.equal(first.request.expiresAt, replay.request.expiresAt);
  assert.equal(calls, 2);
  assert.equal(
    connection.db.prepare("SELECT COUNT(*) AS n FROM runway_approval_submissions").get()!.n,
    1,
  );
  await assert.rejects(
    openApprovalPorts(env, connection.store).request(
      { ...ctx, actor: { ...actor, subject: "different" } },
      "submission-1",
    ),
    { code: "idempotency_conflict" },
  );
  await assert.rejects(
    openApprovalPorts(env, connection.store).request(
      { ...ctx, verdict: { ...ctx.verdict!, id: "changed-verdict" } },
      "submission-1",
    ),
    { code: "idempotency_conflict" },
  );
  const changed = JSON.parse(env.RUNWAY_CLEARANCE_POLICIES!);
  changed[0].policy.digest = h("e");
  await assert.rejects(
    openApprovalPorts(
      { ...env, RUNWAY_CLEARANCE_POLICIES: JSON.stringify(changed) },
      connection.store,
    ).request(ctx, "submission-1"),
    { code: "idempotency_conflict" },
  );
  assert.equal(calls, 2);
});

test("wrong-subject authority response cannot poison the submission ledger before a corrected retry", async (t) => {
  const connection = store();
  t.after(() => connection.db.close());
  const ctx = context();
  const correct = await openApprovalRecordFixture(ctx, Date.now());
  let wrong = true;
  const env = environment(async () =>
    Response.json({
      ok: true,
      data: {
        request: wrong
          ? { ...correct, id: `rwc_${"d".repeat(64)}`, subjectDigest: h("f") }
          : correct,
      },
    }),
  );
  const port = openApprovalPorts(env, connection.store);
  await assert.rejects(port.request(ctx, "submit-1"), { code: "approval_binding_mismatch" });
  assert.equal(
    connection.db.prepare("SELECT request_id FROM runway_approval_submissions").get()!.request_id,
    null,
  );
  wrong = false;
  assert.equal((await port.request(ctx, "submit-1")).request.id, correct.id);
});

test("private bridge failures and unexpected fields never echo provider contents", async () => {
  const marker = "provider-private-value";
  const ctx = context();
  const record = await openApprovalRecordFixture(ctx, Date.now());
  for (const fetch of [
    async () => {
      throw new Error(marker);
    },
    async () => new Response(marker, { status: 503 }),
    async () => Response.json({ ok: true, data: { request: { ...record, [marker]: marker } } }),
  ]) {
    await assert.rejects(
      openApprovalRequest(environment(fetch), "read", {}),
      (error) => !String(error).includes(marker),
    );
  }
  await assert.rejects(openApprovalRequest({} as DeliveryEnv, "read", {}), {
    code: "approval_bridge_not_configured",
  });
});

test("clearance status uses read scope and the exact registered Gatekeeper action", async () => {
  const now = Date.now();
  const auth = {
    actor,
    principalId: "principal-1",
    scopes: ["flightdeck:read"],
    expiresAt: now + 60000,
    applicationToken: "fixture",
    pdpToken: "fixture",
    transport: "bearer",
  } as AuthContext;
  let action: unknown;
  const config = {
    origin: "https://policy.example",
    resources: JSON.stringify({ acme: { delivery: "delivery-1" } }),
    binding: {
      async fetch(request: Request) {
        const body = (await request.json()) as { action: unknown };
        action = body.action;
        return Response.json({ decision: true });
      },
    } as Fetcher,
  };
  await authorize(
    auth,
    "runway.clearance.read",
    { workspaceId: "acme", kind: "flight", id: "flight-1" },
    config,
  );
  assert.deepEqual(action, { name: "runway.clearance.read" });
  await assert.rejects(
    authorize(
      auth,
      "runway.clearance.request",
      { workspaceId: "acme", kind: "flight", id: "flight-1" },
      config,
    ),
    { code: "insufficient_scope" },
  );
});

test("dispatch rechecks cancellation and the Kanbanger revision after claiming, and permits readback after supersession", async () => {
  const ctx = context();
  ctx.subject.specification.revision = "1";
  ctx.subjectDigest = await digest(ctx.subject);
  if (ctx.verdict) ctx.verdict.subjectDigest = ctx.subjectDigest;
  const record = await openApprovalRecordFixture(ctx, Date.now());
  const operation = operationFor(ctx, record);
  let claims = 0,
    posts = 0;
  const env = environment(async (request) => {
    const body = (await request.json()) as { operationId?: string };
    if (new URL(request.url).pathname.endsWith("claim-execution")) {
      claims++;
      assert.equal(body.operationId, operation.id);
      return Response.json({
        ok: true,
        data: {
          request: {
            ...record,
            revision: 2,
            observedAt: Date.now(),
            claim: {
              operationId: operation.id,
              permitId: "permit-1",
              claimedAt: Date.now(),
              expiresAt: record.expiresAt,
              state: "claimed",
              result: null,
              receiptId: null,
            },
          },
        },
      });
    }
    return Response.json({ ok: true, data: { request: { ...record, observedAt: Date.now() } } });
  });
  env.EXECUTOR_ADAPTERS = JSON.stringify([
    { ...ctx.subject.leg.adapter, kinds: [ctx.subject.leg.kind] },
  ]);
  env.EXECUTOR = {
    async fetch(request: Request) {
      if (request.method === "POST") posts++;
      return Response.json({ operationId: operation.id, status: "running" });
    },
  } as unknown as Fetcher;
  let admits = 0;
  await assert.rejects(
    dispatchOperation(env, operation, true, () => {
      if (++admits === 2)
        throw Object.assign(new Error("cancelled"), { code: "operation_not_dispatchable" });
    }),
    { code: "operation_not_dispatchable" },
  );
  assert.equal(claims, 1);
  assert.equal(posts, 0);
  env.KANBANGER_ORIGIN = "https://work.example";
  env.KANBANGER_READ_TOKEN = "test-spec-read";
  env.KANBANGER_PLAN_PROJECTS = JSON.stringify({
    [ctx.subject.workspaceId]: { [ctx.subject.plan.id]: "project-1" },
  });
  let reads = 0;
  env.KANBANGER = {
    async fetch() {
      reads++;
      assert.equal(claims, 2);
      return Response.json({
        id: ctx.subject.specification.id,
        projectId: "project-1",
        revision: 2,
        status: "approved",
        counts: { approved: 1, proposed: 0 },
      });
    },
  } as unknown as Fetcher;
  await assert.rejects(
    dispatchOperation(env, operation, true, () => {}),
    { code: "specification_dispatch_blocked" },
  );
  assert.equal(reads, 1);
  assert.equal(posts, 0);
  assert.equal(await dispatchOperation(env, operation, false), null);
  assert.equal(reads, 1);
  assert.equal(claims, 2);
  assert.equal(posts, 0);
});

test("an authority claim with a pre-existing result cannot authorize another executor POST", async () => {
  const ctx = context(),
    now = Date.now();
  const record = await openApprovalRecordFixture(ctx, now);
  const operation = operationFor(ctx, record);
  const env = environment(async (request) =>
    Response.json({
      ok: true,
      data: {
        request: new URL(request.url).pathname.endsWith("claim-execution")
          ? {
              ...record,
              revision: 2,
              observedAt: Date.now(),
              claim: {
                operationId: operation.id,
                permitId: "permit-1",
                claimedAt: now,
                expiresAt: now + 30000,
                state: "claimed",
                result: "failed",
                receiptId: "old-receipt",
              },
            }
          : record,
      },
    }),
  );
  await assert.rejects(claimApprovalExecution(env, operation));
});

test("successful execution receipt is retained when authority acknowledges only an uncertain outcome", async () => {
  const ctx = context(),
    now = Date.now();
  const record = await openApprovalRecordFixture(ctx, now);
  const operation = operationFor(ctx, record);
  const claim = {
    operationId: operation.id,
    permitId: "permit-1",
    claimedAt: now,
    expiresAt: now + 30000,
    state: "claimed",
    result: null,
    receiptId: null,
  };
  const env = environment(async (request) =>
    Response.json({
      ok: true,
      data: {
        request: {
          ...record,
          observedAt: Date.now(),
          claim: new URL(request.url).pathname.endsWith("record-result")
            ? { ...claim, state: "uncertain", result: "unknown", receiptId: "receipt-1" }
            : claim,
        },
      },
    }),
  );
  const receipt: OperationReceipt = {
    id: "receipt-1",
    operationId: operation.id,
    workspaceId: operation.workspaceId,
    runId: operation.runId,
    legId: operation.legId,
    attempt: 1,
    subjectDigest: operation.subjectDigest,
    adapter: operation.subject.leg.adapter,
    status: "succeeded",
    observedAt: now,
    artifact: operation.subject.artifact,
    environmentEpoch: operation.subject.environment!.epoch,
    externalReference: "test-provider:receipt-1",
    details: "Synthetic observed success",
    effects: "applied",
    digest: h("e"),
  };
  await assert.rejects(recordApprovalExecution(env, operation, receipt), {
    code: "approval_result_invalid",
  });
});

test("a late unknown observation acknowledges an already settled authority claim without posting a downgrade", async () => {
  for (const result of ["succeeded", "failed"] as const) {
    const ctx = context();
    const now = Date.now();
    const record = await openApprovalRecordFixture(ctx, now);
    const operation = operationFor(ctx, record);
    const paths: string[] = [];
    const env = environment(async (request) => {
      const path = new URL(request.url).pathname;
      paths.push(path);
      if (path.endsWith("record-result"))
        return Response.json(
          {
            ok: false,
            error: { code: "execution_closed", message: "Cannot downgrade a settled claim." },
          },
          { status: 409 },
        );
      return Response.json({
        ok: true,
        data: {
          request: {
            ...record,
            observedAt: Date.now(),
            claim: {
              operationId: operation.id,
              permitId: "permit-1",
              claimedAt: now,
              expiresAt: now + 30000,
              state: "settled",
              result,
              receiptId: `terminal-${result}`,
            },
          },
        },
      });
    });
    const receipt: OperationReceipt = {
      id: "earlier-unknown",
      operationId: operation.id,
      workspaceId: operation.workspaceId,
      runId: operation.runId,
      legId: operation.legId,
      attempt: 1,
      subjectDigest: operation.subjectDigest,
      adapter: operation.subject.leg.adapter,
      status: "unknown",
      observedAt: now,
      artifact: operation.subject.artifact,
      environmentEpoch: operation.subject.environment!.epoch,
      externalReference: "test-provider:earlier-unknown",
      details: "Synthetic earlier uncertainty",
      effects: "unknown",
      digest: h("e"),
    };
    await assert.doesNotReject(recordApprovalExecution(env, operation, receipt));
    assert.deepEqual(paths, ["/v1/runway/read"]);
  }
});
