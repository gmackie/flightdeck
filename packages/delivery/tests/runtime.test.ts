import { strict as assert } from "node:assert";
import test from "node:test";
import type {
  Artifact,
  AuthorizationReceipt,
  FlightCommand,
  FlightRun,
  GrantProofs,
  OperationReceipt,
  PlanInput,
} from "../src/index.ts";
import {
  applyCommand,
  canonical,
  clearanceSubject,
  digest,
  publishPlan,
  startFlight,
} from "../src/index.ts";

const H = (letter: string) => `sha256:${letter.repeat(64)}`;
const actor = { issuer: "https://login.example.test", subject: "operator-1" };
const reviewer = { issuer: "https://login.example.test", subject: "reviewer-1" };
const spec = {
  workspaceId: "acme",
  authority: "kanbanger",
  kind: "specification",
  id: "spec-1",
  revision: "rev-1",
};
const artifact: Artifact = {
  digest: H("a"),
  buildRecipeDigest: H("b"),
  sourceTreeDigest: H("c"),
  manifestRef: {
    workspaceId: "acme",
    authority: "flightdeck",
    kind: "artifact",
    id: "artifact-1",
    revision: H("a"),
  },
};
const startTime = 1_000_000;
const inputPlan = (): PlanInput => ({
  workspaceId: "acme",
  id: "release-worker",
  name: "Release Worker",
  maxConcurrentLegs: 2,
  legs: [
    {
      id: "deploy",
      name: "Deploy staging",
      kind: "deploy",
      dependsOn: [],
      environmentId: "staging",
      adapter: { id: "cloudflare-worker", revision: "v1" },
      requiredChecks: ["unit", "artifact"],
      clearance: {
        mode: "manual",
        requiredApprovals: 1,
        policyRevision: H("e"),
        maxAgeSeconds: 120,
      },
      maxAttempts: 3,
    },
    {
      id: "observe",
      name: "Observe staging",
      kind: "observe",
      dependsOn: ["deploy"],
      environmentId: "staging",
      adapter: { id: "cloudflare-observer", revision: "v1" },
      requiredChecks: [],
      clearance: {
        mode: "auto",
        requiredApprovals: 0,
        policyRevision: "observe-policy-v1",
        maxAgeSeconds: 120,
      },
      maxAttempts: 3,
    },
  ],
});
async function fresh(plan = inputPlan()): Promise<FlightRun> {
  return startFlight(await publishPlan(plan), {
    id: "flight-1",
    actor,
    now: startTime,
    inputs: {
      specification: spec,
      candidate: {
        repositoryId: "repo-1",
        baseRevision: "a".repeat(40),
        headRevision: "b".repeat(40),
        treeDigest: H("c"),
      },
      configurationDigest: H("d"),
      artifact,
    },
  });
}
async function proofsFor(
  run: FlightRun,
  legId = "deploy",
  now = startTime + 10,
): Promise<{ subjectDigest: string; proofs: GrantProofs; authorization: AuthorizationReceipt }> {
  const leg = run.plan.legs.find((leg) => leg.id === legId)!;
  const environment = leg.environmentId ? { id: leg.environmentId, epoch: 1 } : null;
  const { subjectDigest } = await clearanceSubject(run, legId, environment);
  return {
    subjectDigest,
    proofs: {
      environment,
      verdict: leg.requiredChecks.length
        ? {
            id: "verdict-1",
            authority: "verify",
            workspaceId: "acme",
            subjectDigest,
            status: "pass",
            issuedAt: now,
            expiresAt: now + 100_000,
            checks: leg.requiredChecks.map((id) => ({
              id,
              status: "pass",
              evidenceRef: {
                workspaceId: "acme",
                authority: "verify",
                kind: "check",
                id,
                revision: "r1",
              },
            })),
          }
        : null,
      approvals:
        leg.clearance.mode === "manual"
          ? [
              {
                id: "approval-1",
                authority: "open-approval",
                workspaceId: "acme",
                subjectDigest,
                action: "flightdeck.leg.dispatch",
                decision: "approved",
                approver: reviewer,
                issuedAt: now,
                expiresAt: now + 100_000,
              },
            ]
          : [],
    },
    authorization: {
      id: "authz-1",
      authority: "gatekeeper",
      workspaceId: "acme",
      subjectDigest,
      actor,
      action: "flightdeck.leg.dispatch",
      allowed: true,
      issuedAt: now,
      expiresAt: now + 30_000,
    },
  };
}
let sequence = 0;
async function command(
  run: FlightRun,
  value: Omit<FlightCommand, "commandId" | "expectedVersion" | "actor" | "now"> &
    Record<string, unknown>,
  now = run.updatedAt + 1,
): Promise<FlightRun> {
  return (
    await applyCommand(run, {
      ...value,
      commandId: `command-${++sequence}`,
      expectedVersion: run.version,
      actor,
      now,
    } as FlightCommand)
  ).run;
}
async function dispatch(run: FlightRun, legId = "deploy"): Promise<FlightRun> {
  const p = await proofsFor(run, legId, run.updatedAt + 1);
  run = await command(run, {
    type: "grant",
    legId,
    subjectDigest: p.subjectDigest,
    proofs: p.proofs,
  });
  return command(run, { type: "dispatch", legId, ...p });
}
async function receiptFor(
  run: FlightRun,
  overrides: Partial<OperationReceipt> = {},
  legId = "deploy",
): Promise<OperationReceipt> {
  const leg = run.legs.find((leg) => leg.id === legId)!;
  const plan = run.plan.legs.find((leg) => leg.id === legId)!;
  const raw = {
    id: `receipt-${legId}`,
    operationId: leg.current.operationId!,
    workspaceId: run.workspaceId,
    runId: run.id,
    legId,
    attempt: leg.current.attempt,
    subjectDigest: leg.current.clearance!.subjectDigest,
    adapter: plan.adapter,
    status: "succeeded" as const,
    observedAt: run.updatedAt + 1,
    artifact,
    environmentEpoch: leg.current.clearance!.subject.environment?.epoch ?? null,
    externalReference: `provider-operation/${legId}`,
    details: "Observed by adapter",
    effects: "applied" as const,
    ...overrides,
  };
  delete (raw as Partial<OperationReceipt>).digest;
  return { ...raw, digest: await digest(raw) };
}

test("canonical digest is stable across object ordering and rejects non-JSON inputs", async () => {
  assert.equal(await digest({ b: 2, a: 1 }), await digest({ a: 1, b: 2 }));
  assert.throws(() => canonical({ absent: undefined }));
  assert.throws(() => canonical(Number.NaN));
});

test("published plans detect cycles, duplicate IDs and mutable revisions", async () => {
  const cycle = inputPlan();
  cycle.legs[0]!.dependsOn = ["observe"];
  await assert.rejects(publishPlan(cycle), { code: "cyclic_plan" });
  const duplicate = inputPlan();
  duplicate.legs.push(duplicate.legs[0]!);
  await assert.rejects(publishPlan(duplicate), { code: "duplicate_leg" });
  const plan = await publishPlan(inputPlan());
  plan.legs[0]!.name = "Tampered";
  await assert.rejects(
    startFlight(plan, { id: "tampered", actor, now: startTime, inputs: (await fresh()).inputs }),
    { code: "plan_revision_mismatch" },
  );
});

test("manual approval is bound to current inputs and cannot substitute for missing checks", async () => {
  const run = await fresh();
  const p = await proofsFor(run);
  p.proofs.verdict!.checks = p.proofs.verdict!.checks.filter((check) => check.id !== "unit");
  await assert.rejects(command(run, { type: "grant", legId: "deploy", ...p }, startTime + 10), {
    code: "required_check_missing",
  });
  assert.equal(run.version, 1);
  assert.equal(run.legs[0]!.current.clearance, null);
});

test("self approval and repeated reviewers do not satisfy manual policy", async () => {
  const plan = inputPlan();
  plan.legs[0]!.clearance.requiredApprovals = 2;
  const run = await fresh(plan);
  const p = await proofsFor(run);
  p.proofs.approvals.push({ ...p.proofs.approvals[0]!, id: "approval-2" });
  await assert.rejects(command(run, { type: "grant", legId: "deploy", ...p }, startTime + 10), {
    code: "approval_required",
  });
  p.proofs.approvals[1]!.approver = actor;
  await assert.rejects(command(run, { type: "grant", legId: "deploy", ...p }, startTime + 10), {
    code: "self_approval",
  });
});

test("expired, future-dated, cross-workspace and failing evidence are rejected", async () => {
  for (const mutation of [
    (p: GrantProofs) => {
      p.verdict!.expiresAt = startTime;
    },
    (p: GrantProofs) => {
      p.verdict!.issuedAt = startTime + 20;
    },
    (p: GrantProofs) => {
      p.verdict!.workspaceId = "another-tenant";
    },
    (p: GrantProofs) => {
      p.verdict!.status = "fail";
    },
  ]) {
    const run = await fresh();
    const p = await proofsFor(run);
    mutation(p.proofs);
    await assert.rejects(command(run, { type: "grant", legId: "deploy", ...p }, startTime + 10));
  }
});

test("clearance consumption needs fresh live authorization and is single-use", async () => {
  let run = await fresh();
  const p = await proofsFor(run);
  run = await command(run, { type: "grant", legId: "deploy", ...p }, startTime + 10);
  await assert.rejects(
    command(
      run,
      {
        type: "dispatch",
        legId: "deploy",
        ...p,
        authorization: { ...p.authorization, allowed: false },
      },
      startTime + 11,
    ),
    { code: "dispatch_forbidden" },
  );
  run = await command(run, { type: "dispatch", legId: "deploy", ...p }, startTime + 11);
  assert.equal(run.legs[0]!.current.operationId, "operation:flight-1:deploy:1");
  assert.equal(run.legs[0]!.current.clearance!.status, "consumed");
  await assert.rejects(command(run, { type: "dispatch", legId: "deploy", ...p }, startTime + 12), {
    code: "leg_not_dispatchable",
  });
});

test("changed environment epoch or proof identity requires a fresh clearance", async () => {
  let run = await fresh();
  const p = await proofsFor(run);
  run = await command(run, { type: "grant", legId: "deploy", ...p }, startTime + 10);
  const changed = structuredClone(p);
  changed.proofs.environment!.epoch++;
  await assert.rejects(
    command(run, { type: "dispatch", legId: "deploy", ...changed }, startTime + 11),
    { code: "binding_conflict" },
  );
  p.proofs.verdict!.id = "new-evaluation";
  await assert.rejects(command(run, { type: "dispatch", legId: "deploy", ...p }, startTime + 11), {
    code: "proof_set_changed",
  });
});

test("deploying a different artifact is rejected and deployment does not imply observed health", async () => {
  let run = await dispatch(await fresh());
  const wrong = await receiptFor(run, { artifact: { ...artifact, digest: H("e") } });
  await assert.rejects(command(run, { type: "record", legId: "deploy", receipt: wrong }), {
    code: "artifact_promotion_mismatch",
  });
  run = await command(run, { type: "record", legId: "deploy", receipt: await receiptFor(run) });
  assert.equal(run.status, "running");
  assert.equal(run.legs[1]!.current.status, "waiting");
  run = await dispatch(run, "observe");
  run = await command(run, {
    type: "record",
    legId: "observe",
    receipt: await receiptFor(run, {}, "observe"),
  });
  assert.equal(run.status, "succeeded");
});

test("unknown outcomes hold dispatch and require an independently observed receipt", async () => {
  let run = await dispatch(await fresh());
  run = await command(run, {
    type: "record",
    legId: "deploy",
    receipt: await receiptFor(run, { status: "unknown", effects: "unknown", artifact: null }),
  });
  assert.equal(run.status, "held");
  await assert.rejects(command(run, { type: "resume" }), { code: "cannot_resume" });
  await assert.rejects(command(run, { type: "retry", legId: "deploy", expectedAttempt: 1 }), {
    code: "unsafe_retry",
  });
  run = await command(run, {
    type: "record",
    legId: "deploy",
    receipt: await receiptFor(run, { id: "readback-1" }),
  });
  assert.equal(run.status, "held");
  assert.equal(run.legs[0]!.history[0]!.status, "unknown");
  run = await command(run, { type: "resume" });
  assert.equal(run.status, "running");
});

test("partial external effects cannot be retried as though nothing happened", async () => {
  let run = await dispatch(await fresh());
  run = await command(run, {
    type: "record",
    legId: "deploy",
    receipt: await receiptFor(run, { status: "failed", effects: "applied" }),
  });
  await assert.rejects(command(run, { type: "retry", legId: "deploy", expectedAttempt: 1 }), {
    code: "unsafe_retry",
  });
});

test("a confirmed no-effect failure retries under a new attempt with no inherited clearance", async () => {
  let run = await dispatch(await fresh());
  run = await command(run, {
    type: "record",
    legId: "deploy",
    receipt: await receiptFor(run, { status: "failed", effects: "none", artifact: null }),
  });
  run = await command(run, { type: "retry", legId: "deploy", expectedAttempt: 1 });
  assert.equal(run.legs[0]!.current.attempt, 2);
  assert.equal(run.legs[0]!.current.clearance, null);
  assert.equal(run.legs[0]!.history[0]!.status, "failed");
  assert.equal(run.status, "running");
});

test("cancel waits for actual active-operation outcomes and keeps completed effects", async () => {
  let run = await dispatch(await fresh());
  run = await command(run, { type: "cancel" });
  assert.equal(run.status, "cancelling");
  assert.equal(run.legs[1]!.current.status, "cancelled");
  run = await command(run, {
    type: "record",
    legId: "deploy",
    receipt: await receiptFor(run, { status: "unknown", effects: "unknown" }),
  });
  assert.equal(run.status, "cancelling");
  run = await command(run, {
    type: "record",
    legId: "deploy",
    receipt: await receiptFor(run, { id: "cancel-readback" }),
  });
  assert.equal(run.status, "cancelled");
  assert.equal(run.legs[0]!.current.status, "succeeded");
});

test("stale expected versions and forged receipt contents do not mutate state", async () => {
  const run = await dispatch(await fresh());
  await assert.rejects(
    applyCommand(run, {
      type: "hold",
      commandId: "stale",
      expectedVersion: run.version - 1,
      now: run.updatedAt + 1,
      actor,
    }),
    { code: "version_conflict" },
  );
  const receipt = await receiptFor(run);
  receipt.details = "Changed after hashing";
  await assert.rejects(command(run, { type: "record", legId: "deploy", receipt }), {
    code: "receipt_digest_mismatch",
  });
});

test("revoked clearance remains auditable when a new evaluation is granted", async () => {
  let run = await fresh();
  const p = await proofsFor(run);
  run = await command(run, { type: "grant", legId: "deploy", ...p }, startTime + 10);
  run = await command(run, { type: "revoke", legId: "deploy" });
  run = await command(run, { type: "grant", legId: "deploy", ...p });
  assert.equal(run.legs[0]!.current.clearanceHistory.length, 1);
  assert.equal(run.legs[0]!.current.clearanceHistory[0]!.status, "revoked");
});
