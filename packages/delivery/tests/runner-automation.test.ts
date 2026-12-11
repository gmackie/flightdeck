import assert from "node:assert/strict";
import test from "node:test";
import type { TrustedGateResult, TrustedVerifyEvidence } from "../src/release-automation.ts";
import type {
  RunnerActionAuthority,
  RunnerActionGate,
  RunnerActionObservation,
} from "../src/runner-automation.ts";
import { runGovernedRunnerAction, runnerGateIntent } from "../src/runner-automation.ts";

const hash = (c: string) => `sha256:${c.repeat(64)}`;
const now = 2_000_000;
function input(): RunnerActionGate {
  return {
    subject: {
      schemaVersion: 1,
      workspaceId: "acme",
      operationId: "runner-op:activate:mac-1",
      runnerId: "mac-1",
      generation: 2,
      fleetRevision: 4,
      action: "activate",
      runnerIdentityDigest: hash("1"),
      capabilityDigest: hash("2"),
      evidenceSnapshotDigest: hash("3"),
      targetRevision: hash("4"),
      resourceBudget: { cpuMillicores: 4000, memoryMiB: 8192, scratchMiB: 20000 },
    },
    verdictId: "verdict-1",
    verifyPolicyRevision: hash("a"),
    requiredChecks: ["host-attestation", "no-unsettled-jobs", "toolchain-qualified"],
    approvalPolicyRevision: "runner-policy-v1",
    approvalGateId: "runner-operations",
    requesterId: "runway-service",
    beneficiaryId: "runner-pool-native",
    maxProofAgeMs: 30000,
  };
}
async function fixture(req: RunnerActionGate) {
  const { subjectDigest, intentDigest } = await runnerGateIntent(req);
  const events: string[] = [];
  const verdict: TrustedVerifyEvidence = {
    id: req.verdictId,
    authority: "verify",
    workspaceId: req.subject.workspaceId,
    subjectDigest,
    policyRevision: req.verifyPolicyRevision,
    status: "pass",
    checks: req.requiredChecks.map((id, i) => ({
      id,
      status: "pass",
      evidenceDigest: hash(String(i + 1)),
    })),
    issuedAt: now - 500,
    expiresAt: now + 30000,
  };
  const ready: TrustedGateResult = {
    kind: "ready",
    code: "APPROVAL_READY",
    operationId: req.subject.operationId,
    intentDigest,
    policyRevision: req.approvalPolicyRevision,
    intentRevision: 1,
    approvalId: "approval-1",
    approvalUrl: "https://approval.example/approvals/approval-1",
    revision: 1,
    dispatchAllowed: false,
  };
  const claimed: TrustedGateResult = {
    ...ready,
    kind: "claimed",
    code: "EXECUTION_CLAIMED",
    claimId: "claim-1",
    dispatchAllowed: true,
  };
  const observed: RunnerActionObservation = {
    operationId: req.subject.operationId,
    subjectDigest,
    runnerId: req.subject.runnerId,
    generation: req.subject.generation,
    stateRevision: 5,
    outcome: "applied",
    evidenceDigest: hash("f"),
  };
  const ports: RunnerActionAuthority = {
    now: () => now,
    verify: {
      getTrustedVerdict: async () => {
        events.push("verify");
        return verdict;
      },
    },
    approval: {
      ensure: async () => {
        events.push("ensure");
        return ready;
      },
      claim: async () => {
        events.push("claim");
        return claimed;
      },
      observe: async () => {
        events.push("observe");
        return { ...claimed, kind: "observed", code: "EXECUTION_OBSERVED", dispatchAllowed: false };
      },
      uncertain: async () => {
        events.push("uncertain");
        return {
          ...claimed,
          kind: "uncertain",
          code: "EXECUTION_UNCERTAIN",
          dispatchAllowed: false,
        };
      },
    },
    executor: {
      executeOnce: async () => {
        events.push("execute");
        return { providerOperationId: "provider-1" };
      },
      readback: async () => {
        events.push("readback");
        return observed;
      },
    },
  };
  return { ports, events, verdict, ready, claimed, observed };
}
test("runner activation proceeds unattended under exact Verify and OpenApproval one-use claim", async () => {
  const req = input();
  const f = await fixture(req);
  assert.deepEqual(await runGovernedRunnerAction(req, f.ports), {
    status: "applied",
    operationId: req.subject.operationId,
    evidenceDigest: hash("f"),
  });
  assert.deepEqual(f.events, [
    "verify",
    "ensure",
    "claim",
    "verify",
    "execute",
    "readback",
    "observe",
  ]);
});

test("auto policy pending or manual review does not execute", async () => {
  const req = input();
  const f = await fixture(req);
  f.ready.kind = "pending";
  f.ready.code = "APPROVAL_PENDING";
  assert.equal((await runGovernedRunnerAction(req, f.ports)).status, "pending");
  assert.deepEqual(f.events, ["verify", "ensure"]);
});

test("runner action is bound to exact generation, snapshot, resource budget and policy", async () => {
  const req = input();
  const start = await runnerGateIntent(req);
  const changed = structuredClone(req);
  changed.subject.generation++;
  assert.notEqual((await runnerGateIntent(changed)).intentDigest, start.intentDigest);
  const budget = structuredClone(req);
  budget.subject.resourceBudget.scratchMiB++;
  assert.notEqual((await runnerGateIntent(budget)).subjectDigest, start.subjectDigest);
});

test("stale or mismatched Verify evidence prevents approval", async () => {
  for (const mutate of [
    (f: Awaited<ReturnType<typeof fixture>>) => {
      f.verdict.expiresAt = now - 1;
    },
    (f: Awaited<ReturnType<typeof fixture>>) => {
      f.verdict.subjectDigest = hash("0");
    },
    (f: Awaited<ReturnType<typeof fixture>>) => {
      f.verdict.checks = f.verdict.checks.slice(1);
    },
  ]) {
    const req = input();
    const f = await fixture(req);
    mutate(f);
    await assert.rejects(runGovernedRunnerAction(req, f.ports));
    assert.deepEqual(f.events, ["verify"]);
  }
});

test("policy denial, unavailable and claimed replay never cause repeated runner mutation", async () => {
  const req = input();
  for (const kind of ["denied", "unavailable", "claimed"] as const) {
    const f = await fixture(req);
    f.ready.kind = kind;
    f.ready.code =
      kind === "denied"
        ? "APPROVAL_DENIED"
        : kind === "unavailable"
          ? "GATE_UNAVAILABLE"
          : "EXECUTION_CLAIMED";
    if (kind === "claimed") f.ready.claimId = "claim-1";
    assert.equal(
      (await runGovernedRunnerAction(req, f.ports)).status,
      kind === "claimed" ? "reconcile" : "blocked",
    );
    assert.ok(!f.events.includes("execute"));
  }
});

test("partial effects or mismatched host readback retain consumed claim", async () => {
  const req = input();
  const f = await fixture(req);
  f.observed.runnerId = "wrong-mac";
  assert.equal((await runGovernedRunnerAction(req, f.ports)).status, "reconcile");
  assert.ok(f.events.includes("uncertain"));
  assert.ok(!f.events.includes("observe"));
  const timeout = await fixture(req);
  timeout.ports.executor.executeOnce = async () => {
    throw new Error("native host timeout");
  };
  assert.equal((await runGovernedRunnerAction(req, timeout.ports)).status, "reconcile");
  assert.equal(timeout.events.includes("uncertain"), true);
});
