import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { FlightCommand, FlightRun, OperationReceipt, SqlPort } from "../src/index.ts";
import {
  clearanceSubject,
  DeliveryError,
  DeliveryService,
  digest,
  SqlFlightStore,
} from "../src/index.ts";
import { openApprovalRecordFixture } from "./fixtures/openapproval.ts";

const h = (value: string) => `sha256:${value.repeat(64)}`;
const actor = { issuer: "https://login.test", subject: "operator" };
const inputs = {
  specification: {
    workspaceId: "acme",
    authority: "kanbanger",
    kind: "specification",
    id: "spec1",
    revision: "1",
  },
  candidate: {
    repositoryId: "repository-1",
    baseRevision: "a".repeat(40),
    headRevision: "b".repeat(40),
    treeDigest: h("c"),
  },
  configurationDigest: h("d"),
  artifact: {
    digest: h("a"),
    buildRecipeDigest: h("b"),
    sourceTreeDigest: h("c"),
    manifestRef: {
      workspaceId: "acme",
      authority: "flightdeck",
      kind: "artifact",
      id: "artifact1",
      revision: h("a"),
    },
  },
};
const startAt = 1_000_000;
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
async function setup(store: SqlFlightStore, id = "flight-1") {
  const plan = await store.publish(
    {
      workspaceId: "acme",
      id: "plan",
      name: "Worker delivery",
      maxConcurrentLegs: 1,
      legs: [
        {
          id: "deploy",
          name: "Deploy",
          kind: "deploy",
          dependsOn: [],
          environmentId: "staging",
          adapter: { id: "worker-adapter", revision: "v1" },
          requiredChecks: ["unit"],
          clearance: {
            mode: "auto",
            requiredApprovals: 0,
            policyRevision: h("e"),
            maxAgeSeconds: 60,
          },
          maxAttempts: 2,
        },
      ],
    },
    startAt,
  );
  const start = {
    workspaceId: "acme",
    planId: plan.id,
    planRevision: plan.revision,
    runId: id,
    commandId: "start",
    inputs,
    actor,
    now: startAt,
  };
  return { start, run: (await store.start(start)).run };
}
async function dispatchCommands(
  run: FlightRun,
): Promise<{ grant: FlightCommand; dispatch: FlightCommand }> {
  const environment = { id: "staging", epoch: 1 };
  const { subjectDigest } = await clearanceSubject(run, "deploy", environment);
  const proofs = {
    environment,
    approvals: [],
    verdict: {
      id: "verify-1",
      authority: "verify" as const,
      workspaceId: "acme",
      subjectDigest,
      status: "pass" as const,
      issuedAt: startAt,
      expiresAt: startAt + 60_000,
      checks: [
        {
          id: "unit",
          status: "pass" as const,
          evidenceRef: {
            workspaceId: "acme",
            authority: "verify",
            kind: "result",
            id: "unit",
            revision: "r1",
          },
        },
      ],
    },
  };
  return {
    grant: {
      type: "grant",
      commandId: "grant",
      expectedVersion: run.version,
      actor,
      now: startAt + 1,
      legId: "deploy",
      subjectDigest,
      proofs,
    },
    dispatch: {
      type: "dispatch",
      commandId: "dispatch",
      expectedVersion: run.version + 1,
      actor,
      now: startAt + 2,
      legId: "deploy",
      subjectDigest,
      proofs,
      authorization: {
        id: "authz-1",
        authority: "gatekeeper",
        workspaceId: "acme",
        subjectDigest,
        actor,
        action: "flightdeck.leg.dispatch",
        allowed: true,
        issuedAt: startAt,
        expiresAt: startAt + 30_000,
      },
    },
  };
}
async function receipt(
  run: FlightRun,
  status: "succeeded" | "failed" | "unknown",
  effects: "none" | "applied" | "unknown",
): Promise<OperationReceipt> {
  const leg = run.legs[0]!.current;
  const body = {
    id: "receipt1",
    operationId: leg.operationId!,
    workspaceId: "acme",
    runId: run.id,
    legId: "deploy",
    attempt: 1,
    subjectDigest: leg.clearance!.subjectDigest,
    adapter: { id: "worker-adapter", revision: "v1" },
    status,
    observedAt: startAt + 3,
    artifact: inputs.artifact,
    environmentEpoch: 1,
    externalReference: "provider/op1",
    details: "Observed provider state",
    effects,
  };
  return { ...body, digest: await digest(body) };
}

test("state, event outbox and idempotency receipts survive SQLite reconnect", async () => {
  const directory = mkdtempSync(join(tmpdir(), "flightdeck-"));
  const file = join(directory, "delivery.sqlite");
  let first = connect(file);
  const { start, run } = await setup(first.store);
  const commands = await dispatchCommands(run);
  await first.store.execute("acme", run.id, commands.grant);
  const original = await first.store.execute("acme", run.id, commands.dispatch);
  assert.equal(first.store.outbox("acme").length, 4);
  first.db.close();
  first = connect(file);
  assert.equal(first.store.run("acme", run.id).version, 3);
  const replay = await first.store.execute("acme", run.id, {
    ...commands.dispatch,
    now: startAt + 100_000,
  });
  assert.deepEqual(replay, original);
  assert.equal(first.store.outbox("acme").length, 4);
  assert.equal((await first.store.start({ ...start, now: startAt + 100_000 })).run.version, 1);
  assert.equal(first.store.events("acme", run.id, 2).length, 2);
  first.db.close();
  rmSync(directory, { recursive: true });
});

test("reusing an idempotency key for a changed request conflicts", async () => {
  const { db, store } = connect();
  const { start } = await setup(store);
  await assert.rejects(
    store.start({ ...start, inputs: { ...inputs, configurationDigest: h("e") } }),
    { code: "idempotency_conflict" },
  );
  db.close();
});

test("concurrent same-version commands commit once with no orphan outbox records", async () => {
  const { db, store } = connect();
  const { run } = await setup(store);
  const results = await Promise.allSettled([
    store.execute("acme", run.id, {
      type: "hold",
      commandId: "hold-a",
      expectedVersion: 1,
      actor,
      now: startAt + 1,
    }),
    store.execute("acme", run.id, {
      type: "hold",
      commandId: "hold-b",
      expectedVersion: 1,
      actor,
      now: startAt + 1,
    }),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(store.run("acme", run.id).version, 2);
  assert.equal(store.outbox("acme").length, 2);
  db.close();
});

test("two flights cannot consume target ownership concurrently; failed dispatch rolls back", async () => {
  const { db, store } = connect();
  const a = (await setup(store, "flight-a")).run;
  const b = (await setup(store, "flight-b")).run;
  const ca = await dispatchCommands(a);
  const cb = await dispatchCommands(b);
  await store.execute("acme", a.id, ca.grant);
  await store.execute("acme", b.id, cb.grant);
  await store.execute("acme", a.id, ca.dispatch);
  await assert.rejects(store.execute("acme", b.id, cb.dispatch), { code: "environment_busy" });
  assert.equal(store.run("acme", b.id).version, 2);
  assert.equal(store.run("acme", b.id).legs[0]!.current.clearance!.status, "granted");
  assert.equal(store.events("acme", b.id).length, 2);
  db.close();
});

test("operation claim is durable and a repeated claim requests reconciliation", async () => {
  const { db, store } = connect();
  const { run } = await setup(store);
  const commands = await dispatchCommands(run);
  await store.execute("acme", run.id, commands.grant);
  const dispatched = await store.execute("acme", run.id, commands.dispatch);
  assert.equal(store.claimOperation("acme", dispatched.operationId!, startAt + 3).claimed, true);
  assert.equal(store.claimOperation("acme", dispatched.operationId!, startAt + 4).claimed, false);
  assert.equal(store.operation("acme", dispatched.operationId!).state, "running");
  db.close();
});

test("cancelling before an operation is claimed prevents a new external mutation", async () => {
  const { db, store } = connect();
  const { run } = await setup(store);
  const commands = await dispatchCommands(run);
  await store.execute("acme", run.id, commands.grant);
  const dispatched = await store.execute("acme", run.id, commands.dispatch);
  await store.execute("acme", run.id, {
    type: "cancel",
    commandId: "cancel",
    expectedVersion: 3,
    actor,
    now: startAt + 3,
  });
  assert.throws(() => store.claimOperation("acme", dispatched.operationId!, startAt + 4), {
    code: "operation_not_dispatchable",
  });
  assert.equal(store.operation("acme", dispatched.operationId!).state, "pending");
  db.close();
});

test("unknown and partial effects retain target locks until observed recovery", async () => {
  for (const status of ["unknown", "failed"] as const) {
    const { db, store } = connect();
    const a = (await setup(store, "flight-a")).run;
    const b = (await setup(store, "flight-b")).run;
    const ca = await dispatchCommands(a);
    const cb = await dispatchCommands(b);
    await store.execute("acme", a.id, ca.grant);
    const active = (await store.execute("acme", a.id, ca.dispatch)).run;
    await store.execute("acme", a.id, {
      type: "record",
      commandId: "record",
      expectedVersion: 3,
      actor,
      now: startAt + 3,
      legId: "deploy",
      receipt: await receipt(active, status, status === "unknown" ? "unknown" : "applied"),
    });
    await store.execute("acme", b.id, cb.grant);
    await assert.rejects(store.execute("acme", b.id, cb.dispatch), { code: "environment_busy" });
    db.close();
  }
});

test("outbox acknowledgement and all reads remain scoped to the workspace", async () => {
  const { db, store } = connect();
  const { run } = await setup(store);
  assert.throws(() => store.run("other", run.id), { code: "flight_not_found" });
  assert.equal(store.runs("other").length, 0);
  assert.equal(store.outbox("other").length, 0);
  store.acknowledge("other", `${run.id}:created`, startAt + 1);
  assert.equal(store.outbox("acme").length, 1);
  store.acknowledge("acme", `${run.id}:created`, startAt + 1);
  assert.equal(store.outbox("acme").length, 0);
  assert.equal(store.events("acme", run.id).length, 1);
  db.close();
});

test("service timestamps admission after trusted proof resolution and replays before re-resolving expired proof", async () => {
  const { db, store } = connect();
  const { run } = await setup(store);
  const environment = { id: "staging", epoch: 1 };
  const binding = await clearanceSubject(run, "deploy", environment);
  let now = startAt + 10;
  let proofReads = 0;
  let proofAvailable = true;
  let authorizations = 0;
  const service = new DeliveryService({
    storage: store,
    acceptedSpecification: async () => {},
    now: () => now,
    wake: async () => {},
    authorize: async (_actor, _action, resource) => {
      authorizations++;
      if (resource.workspaceId !== "acme") throw new DeliveryError("access_denied", "Denied", 403);
    },
    environment: async () => environment,
    verification: async (id) => {
      proofReads++;
      if (!proofAvailable) throw new DeliveryError("proof_expired", "No longer current");
      now += 10;
      return {
        id,
        authority: "verify",
        workspaceId: "acme",
        subjectDigest: binding.subjectDigest,
        status: "pass",
        issuedAt: startAt,
        expiresAt: startAt + 60000,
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
    },
    approvals: async () => [],
    openApproval: {
      request: async () => {
        throw new Error("unused");
      },
      read: async (_id, context) => ({
        request: await openApprovalRecordFixture(context, startAt, { observedAt: now }),
        reviewUrl: null,
        retryAfterSeconds: null,
      }),
    },
    dispatchAuthorization: async (principal, subject, subjectDigest) => {
      now += 10;
      return {
        id: "current-authz",
        authority: "gatekeeper",
        workspaceId: subject.workspaceId,
        subjectDigest,
        actor: principal,
        action: "flightdeck.leg.dispatch",
        allowed: true,
        issuedAt: now,
        expiresAt: now + 30000,
      };
    },
    executionReceipt: async () => {
      throw new Error("unused");
    },
  });
  const proof = {
    legId: "deploy",
    subjectDigest: binding.subjectDigest,
    verdictId: "verify-1",
    approvalIds: [],
    approvalRequestId: `rwc_${"a".repeat(64)}`,
  };
  await service.command(
    actor,
    "acme",
    run.id,
    { type: "grant", expectedVersion: 1, ...proof },
    "grant-service",
  );
  const command = { type: "dispatch" as const, expectedVersion: 2, ...proof };
  const original = await service.command(actor, "acme", run.id, command, "dispatch-service");
  assert.equal(original.run.legs[0]!.current.status, "running");
  proofAvailable = false;
  now += 100000;
  assert.deepEqual(
    await service.command(actor, "acme", run.id, command, "dispatch-service"),
    original,
  );
  assert.equal(proofReads, 2);
  assert.equal(authorizations, 3); // Every retry still needs current authorization to see its result.
  await assert.rejects(
    service.command(
      actor,
      "acme",
      run.id,
      { ...command, verdictId: "changed-proof" },
      "dispatch-service",
    ),
    { code: "idempotency_conflict" },
  );
  await assert.rejects(service.getRun(actor, "other", run.id), { code: "access_denied" });
  db.close();
});
