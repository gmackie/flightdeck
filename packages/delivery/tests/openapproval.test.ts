import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  type ClientCommand,
  clearanceSubject,
  DeliveryError,
  DeliveryService,
  digest,
  type OpenApprovalContext,
  type OpenApprovalView,
  type OperationReceipt,
  openApprovalDecision,
  type Principal,
  parseOpenApprovalRecord,
  SqlFlightStore,
  type SqlPort,
  type Verdict,
} from "../src/index.ts";
import { openApprovalRecordFixture } from "./fixtures/openapproval.ts";

const at = 1_000_000;
const H = (letter: string) => `sha256:${letter.repeat(64)}`;
const actor = { issuer: "https://login.example.test", subject: "initiating-agent" };
const anotherActor = { issuer: actor.issuer, subject: "authorized-operator" };

function connect(file = ":memory:") {
  const db = new DatabaseSync(file);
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
  const store = new SqlFlightStore(sql, {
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
  });
  return { db, store };
}

async function setup(mode: "auto" | "manual" = "auto", file = ":memory:") {
  const { db, store } = connect(file);
  const plan = await store.publish(
    {
      workspaceId: "acme",
      id: "release",
      name: "Release",
      maxConcurrentLegs: 1,
      legs: [
        {
          id: "deploy",
          name: "Deploy",
          kind: "deploy",
          dependsOn: [],
          environmentId: "staging",
          adapter: { id: "worker", revision: "v1" },
          requiredChecks: ["unit"],
          maxAttempts: 2,
          clearance: {
            mode,
            requiredApprovals: mode === "manual" ? 2 : 0,
            policyRevision: H("e"),
            maxAgeSeconds: 120,
          },
        },
      ],
    },
    at,
  );
  const inputs = {
    specification: {
      workspaceId: "acme",
      authority: "kanbanger",
      kind: "specification",
      id: "spec",
      revision: "1",
    },
    candidate: {
      repositoryId: "repo",
      baseRevision: "a".repeat(40),
      headRevision: "b".repeat(40),
      treeDigest: H("c"),
    },
    configurationDigest: H("d"),
    artifact: {
      digest: H("a"),
      buildRecipeDigest: H("b"),
      sourceTreeDigest: H("c"),
      manifestRef: {
        workspaceId: "acme",
        authority: "runway",
        kind: "artifact",
        id: "artifact",
        revision: H("a"),
      },
    },
  };
  const run = (
    await store.start({
      workspaceId: "acme",
      planId: plan.id,
      planRevision: plan.revision,
      runId: "flight",
      inputs,
      commandId: "start",
      actor,
      now: at,
    })
  ).run;
  const environment = { id: "staging", epoch: 7 };
  const binding = await clearanceSubject(run, "deploy", environment);
  const verdict: Verdict = {
    id: "verdict-1",
    authority: "verify",
    workspaceId: "acme",
    subjectDigest: binding.subjectDigest,
    status: "pass",
    issuedAt: at,
    expiresAt: at + 90_000,
    checks: [
      {
        id: "unit",
        status: "pass",
        evidenceRef: {
          workspaceId: "acme",
          authority: "verify",
          kind: "check",
          id: "unit",
          revision: "1",
        },
      },
    ],
  };
  const context: OpenApprovalContext = { actor, initiatedBy: actor, ...binding, verdict };
  const view: OpenApprovalView = {
    request: await openApprovalRecordFixture(context, at),
    reviewUrl: null,
    retryAfterSeconds: null,
  };
  const state = {
    now: at + 10,
    view,
    verdict,
    denied: false,
    requests: 0,
    reads: 0,
    legacyReads: 0,
    proofReads: 0,
    wakes: 0,
  };
  const service = new DeliveryService({
    storage: store,
    acceptedSpecification: async () => {},
    now: () => state.now,
    authorize: async (_principal, _action, resource) => {
      if (state.denied || resource.workspaceId !== "acme")
        throw new DeliveryError("access_denied", "Denied", 403);
    },
    environment: async () => environment,
    verification: async () => {
      state.proofReads++;
      return structuredClone(state.verdict);
    },
    approvals: async () => {
      state.legacyReads++;
      throw new Error("Legacy receipt resolver must not run");
    },
    openApproval: {
      request: async () => {
        state.requests++;
        return structuredClone(state.view);
      },
      read: async () => {
        state.reads++;
        return structuredClone(state.view);
      },
    },
    dispatchAuthorization: async (principal, subject, subjectDigest) => ({
      id: "current-pdp",
      authority: "gatekeeper",
      workspaceId: subject.workspaceId,
      subjectDigest,
      actor: principal,
      action: "flightdeck.leg.dispatch",
      allowed: true,
      issuedAt: state.now,
      expiresAt: state.now + 30_000,
    }),
    executionReceipt: async () => {
      throw new Error("unused");
    },
    wake: async () => {
      state.wakes++;
    },
  });
  const input = {
    legId: "deploy",
    subjectDigest: binding.subjectDigest,
    expectedVersion: 1,
    verdictId: verdict.id,
  };
  const command = (type: "grant" | "dispatch", expectedVersion: number): ClientCommand => ({
    type,
    expectedVersion,
    legId: "deploy",
    subjectDigest: binding.subjectDigest,
    verdictId: verdict.id,
    approvalRequestId: view.request.id,
  });
  const grant = () => service.command(actor, "acme", run.id, command("grant", 1), "grant");
  const dispatch = (principal: Principal = actor) =>
    service.command(principal, "acme", run.id, command("dispatch", 2), "dispatch");
  return {
    db,
    store,
    state,
    service,
    run,
    binding,
    context,
    input,
    command,
    grant,
    dispatch,
    inputs,
  };
}

test("both automatic and manual new admissions persist an OpenApproval decision and preserve the v1 subject", async () => {
  for (const mode of ["auto", "manual"] as const) {
    const f = await setup(mode);
    const request = await f.service.requestClearance(actor, "acme", f.run.id, f.input, "request-1");
    assert.equal(request.request.state, "approved");
    assert.equal(f.store.run("acme", f.run.id).version, 1);
    const granted = await f.grant();
    assert.equal(granted.run.legs[0]!.current.clearance!.openApproval!.mode, mode);
    const current = await clearanceSubject(granted.run, "deploy", { id: "staging", epoch: 7 });
    assert.deepEqual(current, f.binding);
    const dispatched = await f.dispatch(anotherActor);
    const operation = f.store.operation("acme", dispatched.operationId!);
    assert.equal(operation.openApproval!.requestId, request.request.id);
    assert.deepEqual(operation.actor, anotherActor);
    assert.equal(operation.openApproval!.initiator.subject, actor.subject);
    assert.equal(f.state.legacyReads, 0);
    f.db.close();
  }
});

test("pending submit and grant retry preserve request identity without caching a success or creating an operation", async () => {
  const f = await setup("manual");
  f.state.view.request.state = "pending";
  f.state.view.request.decisionId = null;
  f.state.view.request.approvals = [];
  f.state.view.retryAfterSeconds = 5;
  const a = await f.service.requestClearance(actor, "acme", f.run.id, f.input, "same-submit");
  const b = await f.service.requestClearance(actor, "acme", f.run.id, f.input, "same-submit");
  assert.equal(a.request.id, b.request.id);
  await assert.rejects(f.grant(), (error: unknown) => {
    assert(error instanceof DeliveryError);
    assert.equal(error.code, "approval_pending");
    assert.equal(error.details?.requestId, a.request.id);
    assert.equal(error.details?.retryable, true);
    return true;
  });
  assert.equal(f.store.operations("acme").length, 0);
  assert.equal(f.store.run("acme", f.run.id).version, 1);
  assert.equal(f.state.wakes, 0);
  f.state.view = {
    request: await openApprovalRecordFixture(f.context, at),
    reviewUrl: null,
    retryAfterSeconds: null,
  };
  const granted = await f.grant();
  assert.equal(granted.run.legs[0]!.current.clearance!.status, "granted");
  assert.equal(f.state.requests, 2);
  f.db.close();
});

test("new automatic admission cannot omit the authority or fall back to individual reviewer receipts", async () => {
  const f = await setup();
  const without = { ...f.command("grant", 1) };
  delete without.approvalRequestId;
  await assert.rejects(f.service.command(actor, "acme", f.run.id, without, "no-request"), {
    code: "approval_request_required",
  });
  await assert.rejects(
    f.service.command(
      actor,
      "acme",
      f.run.id,
      { ...f.command("grant", 1), approvalIds: ["legacy"] },
      "legacy",
    ),
    { code: "legacy_approval_references" },
  );
  (f.service.ports as unknown as { openApproval: undefined }).openApproval = undefined;
  await assert.rejects(f.grant(), { code: "openapproval_not_configured" });
  assert.equal(f.store.run("acme", f.run.id).version, 1);
  f.db.close();
});

test("authorization and Verify precede authority access; a human decision cannot bypass a failing check", async () => {
  const f = await setup("manual");
  f.state.denied = true;
  await assert.rejects(f.service.requestClearance(actor, "acme", f.run.id, f.input, "request"), {
    code: "access_denied",
  });
  f.state.denied = false;
  f.state.verdict.status = "fail";
  await assert.rejects(f.grant(), { code: "verification_required" });
  await assert.rejects(f.service.requestClearance(actor, "acme", f.run.id, f.input, "request"), {
    code: "verification_required",
  });
  assert.equal(f.state.requests + f.state.reads, 0);
  f.db.close();
});

test("denied, stale, revoked and expired authority outcomes never grant clearance", async () => {
  for (const state of ["rejected", "stale", "revoked", "expired"] as const) {
    const f = await setup();
    f.state.view.request.state = state;
    await assert.rejects(f.grant(), { code: `approval_${state}` });
    assert.equal(f.store.run("acme", f.run.id).version, 1);
    f.db.close();
  }
});

test("exact workspace, subject, evidence and initiator are independently checked", async () => {
  for (const mutate of [
    (view: OpenApprovalView) => {
      view.request.workspaceId = "other";
    },
    (view: OpenApprovalView) => {
      view.request.subjectDigest = H("f");
    },
    (view: OpenApprovalView) => {
      view.request.verification.verdictId = "other-verdict";
    },
    (view: OpenApprovalView) => {
      view.request.evidenceDigest = H("f");
      view.request.verification.verdictDigest = H("f");
    },
    (view: OpenApprovalView) => {
      view.request.initiator = anotherActor;
    },
  ]) {
    const f = await setup();
    mutate(f.state.view);
    await assert.rejects(f.grant(), { code: "approval_binding_mismatch" });
    f.db.close();
  }
});

test("manual quorum rejects repeated people, self review and automated substitution", async () => {
  for (const mutate of [
    (view: OpenApprovalView) => {
      view.request.approvals[1]!.personId = view.request.approvals[0]!.personId;
    },
    (view: OpenApprovalView) => {
      view.request.approvals[0]!.actor = actor;
    },
    (view: OpenApprovalView) => {
      view.request.mode = "auto";
      view.request.requiredApprovals = 0;
      view.request.approvals = [];
    },
  ]) {
    const f = await setup("manual");
    mutate(f.state.view);
    await assert.rejects(
      f.grant(),
      (error: unknown) =>
        error instanceof DeliveryError &&
        ["duplicate_approval", "self_approval", "approval_policy_mismatch"].includes(error.code),
    );
    f.db.close();
  }
});

test("automatic plan policy may escalate to a real independent manual quorum", async () => {
  const f = await setup();
  const manual = await openApprovalRecordFixture(
    {
      ...f.context,
      subject: {
        ...f.context.subject,
        policy: { ...f.context.subject.policy, mode: "manual", requiredApprovals: 1 },
      },
    },
    at,
  );
  f.state.view.request.mode = "manual";
  f.state.view.request.requiredApprovals = 1;
  f.state.view.request.approvals = manual.approvals;
  assert.equal((await f.grant()).run.legs[0]!.current.clearance!.openApproval!.mode, "manual");
  f.db.close();
});

test("fresh authority observation and decision expiry are enforced separately", async () => {
  for (const mutate of [
    (f: Awaited<ReturnType<typeof setup>>) => {
      f.state.view.request.observedAt = at + 100;
    },
    (f: Awaited<ReturnType<typeof setup>>) => {
      f.state.now = at + 31_000;
    },
    (f: Awaited<ReturnType<typeof setup>>) => {
      f.state.view.request.expiresAt = at + 9;
    },
  ]) {
    const f = await setup();
    mutate(f);
    await assert.rejects(
      f.grant(),
      (error: unknown) =>
        error instanceof DeliveryError &&
        ["approval_observation_stale", "stale_proof"].includes(error.code),
    );
    f.db.close();
  }
});

test("clearance expiry is capped by the oldest required human review", async () => {
  const f = await setup("manual");
  f.state.view.request.createdAt = at - 100_000;
  f.state.view.request.approvals[0]!.decidedAt = at - 90_000;
  const granted = await f.grant();
  assert.equal(granted.run.legs[0]!.current.clearance!.expiresAt, at + 30_000);
  f.db.close();
});

test("policy or authority basis changing between grant and dispatch requires fresh clearance", async () => {
  for (const mutate of [
    (view: OpenApprovalView) => {
      view.request.policy.digest = H("f");
    },
    (view: OpenApprovalView) => {
      view.request.authorityEpoch = "new-authority-epoch";
    },
    (view: OpenApprovalView) => {
      view.request.decisionId = "different-decision";
    },
  ]) {
    const f = await setup();
    await f.grant();
    mutate(f.state.view);
    await assert.rejects(f.dispatch(), { code: "approval_decision_changed" });
    assert.equal(f.store.operations("acme").length, 0);
    f.db.close();
  }
});

test("mutable authority observations do not change the admitted decision; successful command replay avoids another authority read", async () => {
  const f = await setup();
  await f.grant();
  f.state.view.request.revision += 1;
  f.state.view.request.observedAt = f.state.now;
  f.state.view.request.updatedAt = f.state.now;
  const dispatched = await f.dispatch();
  const reads = f.state.reads;
  f.state.now += 100_000;
  f.state.view.request.state = "revoked";
  const replay = await f.dispatch();
  assert.deepEqual(replay, dispatched);
  assert.equal(f.state.reads, reads);
  assert.equal(f.store.operations("acme").length, 1);
  f.db.close();
});

test("closed request and authority parsing never echo credential-shaped keys or provider extras", async () => {
  const f = await setup();
  const canary = "private-canary-do-not-echo";
  const invalidRecord = { ...f.state.view.request, [canary]: canary };
  assert.throws(
    () => parseOpenApprovalRecord(invalidRecord),
    (error: unknown) =>
      error instanceof DeliveryError &&
      error.code === "openapproval_invalid_response" &&
      !error.message.includes(canary),
  );
  await assert.rejects(
    f.service.requestClearance(
      actor,
      "acme",
      f.run.id,
      { ...f.input, [canary]: canary },
      "request",
    ),
    (error: unknown) => error instanceof DeliveryError && !error.message.includes(canary),
  );
  f.state.view.reviewUrl = `https://approval.example.test/review?token=${canary}`;
  await assert.rejects(f.grant(), { code: "openapproval_invalid_response" });
  f.db.close();
});

test("historical Verify clearance fixture keeps its exact canonical digest", async () => {
  const fixture = JSON.parse(
    readFileSync(new URL("../fixtures/clearance-v1.json", import.meta.url), "utf8"),
  );
  assert.equal(await digest(fixture.subject), fixture.subjectDigest);
  assert.equal(Object.hasOwn(fixture.subject.policy, "openApproval"), false);
});

test("execution-result audit outbox is atomic, survives reconnect and acknowledges by exact scoped identity", async () => {
  const directory = mkdtempSync(join(tmpdir(), "runway-openapproval-"));
  const file = join(directory, "delivery.sqlite");
  const f = await setup("auto", file);
  await f.grant();
  const dispatched = await f.dispatch();
  const body = {
    id: "observed-receipt",
    operationId: dispatched.operationId!,
    workspaceId: "acme",
    runId: f.run.id,
    legId: "deploy",
    attempt: 1,
    subjectDigest: f.binding.subjectDigest,
    adapter: { id: "worker", revision: "v1" },
    status: "succeeded" as const,
    observedAt: at + 20,
    artifact: f.inputs.artifact,
    environmentEpoch: 7,
    externalReference: "provider/operation",
    details: "Observed completion",
    effects: "applied" as const,
  };
  const receipt: OperationReceipt = { ...body, digest: await digest(body) };
  const record = {
    type: "record" as const,
    legId: "deploy",
    receipt,
    commandId: "record",
    expectedVersion: 3,
    actor,
    now: at + 20,
  };
  f.db.exec(
    "CREATE TRIGGER fail_approval_outbox BEFORE INSERT ON delivery_approval_results BEGIN SELECT RAISE(ABORT, 'injected'); END",
  );
  await assert.rejects(f.store.execute("acme", f.run.id, record), /injected/);
  assert.equal(f.store.run("acme", f.run.id).version, 3);
  assert.equal(f.store.run("acme", f.run.id).legs[0]!.current.status, "running");
  assert.equal(f.store.approvalResults("acme").length, 0);
  f.db.exec("DROP TRIGGER fail_approval_outbox");
  const done = await f.store.execute("acme", f.run.id, record);
  assert.equal(done.run.status, "succeeded");
  assert.equal(f.store.approvalResults("acme").length, 1);
  assert.equal(
    f.store.approvalResults("acme")[0]!.operation.openApproval!.requestId,
    f.state.view.request.id,
  );
  f.db.close();
  const reopened = connect(file);
  assert.equal(reopened.store.approvalResults("acme").length, 1);
  assert.deepEqual(
    await reopened.store.execute("acme", f.run.id, { ...record, now: at + 100_000 }),
    done,
  );
  assert.equal(reopened.store.approvalResults("acme").length, 1);
  reopened.store.acknowledgeApprovalResult("other", dispatched.operationId!, receipt.id, at + 21);
  assert.equal(reopened.store.approvalResults("acme").length, 1);
  reopened.store.acknowledgeApprovalResult("acme", dispatched.operationId!, receipt.id, at + 21);
  assert.equal(reopened.store.approvalResults("acme").length, 0);
  assert.equal(reopened.store.run("acme", f.run.id).status, "succeeded");
  reopened.db.close();
  rmSync(directory, { recursive: true });
});

test("claimed approvals cannot admit another command and stable projection excludes only lifecycle observations", async () => {
  const f = await setup();
  const before = openApprovalDecision(f.state.view.request);
  f.state.view.request.claim = {
    operationId: "operation:flight:deploy:1",
    permitId: "permit-1",
    claimedAt: at + 1,
    expiresAt: at + 30_000,
    state: "claimed",
    result: null,
    receiptId: null,
  };
  f.state.view.request.revision = 9;
  f.state.view.request.observedAt = at + 5;
  assert.deepEqual(openApprovalDecision(f.state.view.request), before);
  await assert.rejects(f.grant(), { code: "approval_already_claimed" });
  f.db.close();
});

test("authority claims reject inconsistent outcome and receipt fields", async () => {
  const f = await setup();
  const claim = {
    operationId: "operation:flight:deploy:1",
    permitId: "permit-1",
    claimedAt: at + 1,
    expiresAt: at + 30_000,
    state: "claimed" as const,
    result: null,
    receiptId: null,
  };
  for (const invalid of [
    { ...claim, result: "failed" },
    { ...claim, receiptId: "receipt" },
    { ...claim, state: "uncertain", result: "succeeded", receiptId: "receipt" },
    { ...claim, state: "settled", result: null, receiptId: "receipt" },
    { ...claim, state: "settled", result: "succeeded", receiptId: null },
  ])
    assert.throws(() => parseOpenApprovalRecord({ ...f.state.view.request, claim: invalid }), {
      code: "openapproval_invalid_response",
    });
  for (const valid of [
    claim,
    { ...claim, state: "uncertain" },
    { ...claim, state: "uncertain", result: "unknown" },
    { ...claim, state: "uncertain", result: "unknown", receiptId: "receipt" },
    { ...claim, state: "settled", result: "succeeded", receiptId: "receipt" },
  ])
    assert.doesNotThrow(() => parseOpenApprovalRecord({ ...f.state.view.request, claim: valid }));
  f.db.close();
});
