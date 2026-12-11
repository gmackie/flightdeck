import assert from "node:assert/strict";
import test from "node:test";
import type {
  OpenApprovalIntent,
  ReleaseAutomationPorts,
  ReleaseGateRequest,
  ReleaseObservation,
  ReleaseTarget,
  TrustedGateResult,
  TrustedVerifyEvidence,
} from "../src/release-automation.ts";
import { releaseIntent, runAutomatedRelease } from "../src/release-automation.ts";

const h = (c: string) => `sha256:${c.repeat(64)}`;
const now = 1_000_000;
function request(
  target: ReleaseTarget = {
    kind: "testflight",
    appId: "app-1",
    appleTeamId: "team-1",
    bundleId: "com.example.app",
    audience: "internal",
  },
): ReleaseGateRequest {
  return {
    subject: {
      schemaVersion: 2,
      workspaceId: "acme",
      runId: "flight-1",
      legId: "publish-1",
      operationId: "operation:flight-1:publish-1:1",
      planRevision: h("a"),
      sourceTreeDigest: h("b"),
      configurationDigest: h("c"),
      artifactDigest: h("d"),
      environmentEpoch: 7,
      target,
    },
    verdictId: "verify-1",
    verifyPolicyRevision: h("e"),
    approvalPolicyRevision: "policy-release-r4",
    approvalGateId: "release-routine",
    requesterId: "machine:runway",
    beneficiaryId: "application:example",
    requiredChecks: ["unit", "maestro", "supply-chain"],
    maxProofAgeMs: 300_000,
  };
}
function expectedStatus(target: ReleaseTarget): ReleaseObservation["status"] {
  if (target.kind === "testflight") return "testers-available";
  if (target.kind === "npm") return "npm-published";
  if (target.kind === "google-play") return "google-play-available";
  if (target.kind === "registry") return "registry-available";
  if (target.action === "submit-review") return "review-submitted";
  return "app-store-available";
}
type Fixture = {
  ports: ReleaseAutomationPorts;
  log: string[];
  verdict: TrustedVerifyEvidence;
  gate: TrustedGateResult;
  claim: TrustedGateResult;
  observation: ReleaseObservation;
};
async function fixture(req: ReleaseGateRequest): Promise<Fixture> {
  const { subjectDigest, intentDigest } = await releaseIntent(req);
  const verdict: TrustedVerifyEvidence = {
    id: req.verdictId,
    authority: "verify",
    workspaceId: req.subject.workspaceId,
    subjectDigest,
    policyRevision: req.verifyPolicyRevision,
    status: "pass",
    issuedAt: now - 5000,
    expiresAt: now + 300000,
    checks: req.requiredChecks.map((id, i) => ({
      id,
      status: "pass",
      evidenceDigest: h(String((i + 1) % 10)),
    })),
  };
  const gate: TrustedGateResult = {
    kind: "ready",
    code: "APPROVAL_READY",
    operationId: req.subject.operationId,
    intentDigest,
    policyRevision: req.approvalPolicyRevision,
    intentRevision: 1,
    approvalId: "approval-1",
    approvalUrl: "https://approvals.example.com/approvals/approval-1",
    revision: 1,
    dispatchAllowed: false,
  };
  const claim: TrustedGateResult = {
    ...gate,
    kind: "claimed",
    code: "EXECUTION_CLAIMED",
    claimId: "claim-1",
    dispatchAllowed: true,
  };
  const observation: ReleaseObservation = {
    operationId: req.subject.operationId,
    subjectDigest,
    artifactDigest: req.subject.artifactDigest,
    destination: req.subject.target.kind,
    status: expectedStatus(req.subject.target),
    providerReference: "provider-build-1",
    ...(req.subject.target.kind === "registry"
      ? { publishedDigest: req.subject.artifactDigest }
      : {}),
    observedAt: now,
  };
  const log: string[] = [];
  const ports: ReleaseAutomationPorts = {
    now: () => now,
    verify: {
      getTrustedVerdict: async () => {
        log.push("verify");
        return verdict;
      },
    },
    approval: {
      ensure: async (_intent: OpenApprovalIntent) => {
        log.push("ensure");
        return gate;
      },
      claim: async () => {
        log.push("claim");
        return claim;
      },
      observe: async () => {
        log.push("observe");
        return {
          ...claim,
          kind: "observed",
          code: "EXECUTION_OBSERVED",
          dispatchAllowed: false,
        };
      },
      uncertain: async () => {
        log.push("uncertain");
        return {
          ...claim,
          kind: "uncertain",
          code: "EXECUTION_UNCERTAIN",
          dispatchAllowed: false,
        };
      },
    },
    executor: {
      executeOnce: async () => {
        log.push("execute");
        return { providerOperationId: "provider-operation-1" };
      },
      readback: async () => {
        log.push("readback");
        return observation;
      },
    },
  };
  return { ports, log, verdict, gate, claim, observation };
}

test("TestFlight and npm release use Verify, OpenApproval one-use claim and provider readback", async () => {
  for (const target of [
    request().subject.target,
    {
      kind: "npm",
      packageName: "@gmacko/my-package",
      packageVersion: "1.2.3",
      registry: "https://registry.npmjs.org",
      distTag: "latest",
      workflowRef: "gmackie/mono/.github/workflows/publish.yml@v1",
      workflowDigest: h("9"),
      publisher: "github-actions",
    } as const,
  ]) {
    const req = request(target);
    const f = await fixture(req);
    const result = await runAutomatedRelease(req, f.ports);
    assert.deepEqual(result, {
      status: "observed",
      operationId: req.subject.operationId,
      providerReference: "provider-build-1",
    });
    assert.deepEqual(f.log, [
      "verify",
      "ensure",
      "claim",
      "verify",
      "execute",
      "readback",
      "observe",
    ]);
  }
});

test("App Store review submission and release require distinct provider readback", async () => {
  const base = {
    kind: "app-store",
    appId: "app-1",
    appleTeamId: "team-1",
    bundleId: "com.example.app",
    version: "1.2.3",
  } as const;
  for (const action of ["submit-review", "release"] as const) {
    const req = request({ ...base, action });
    const f = await fixture(req);
    assert.equal((await runAutomatedRelease(req, f.ports)).status, "observed");
  }
  const req = request({ ...base, action: "release" });
  const f = await fixture(req);
  f.observation.status = "review-submitted";
  assert.equal((await runAutomatedRelease(req, f.ports)).status, "reconcile");
  assert.ok(f.log.includes("uncertain"));
  assert.ok(!f.log.includes("observe"));
});

test("pending review/attestation never dispatches a release", async () => {
  const req = request();
  const f = await fixture(req);
  f.gate.kind = "pending";
  f.gate.code = "APPROVAL_PENDING";
  assert.deepEqual(await runAutomatedRelease(req, f.ports), {
    status: "pending",
    approvalId: "approval-1",
    approvalUrl: f.gate.approvalUrl,
  });
  assert.deepEqual(f.log, ["verify", "ensure"]);
});

test("OpenApproval denial, unavailable service or mismatched binding fail closed", async () => {
  for (const kind of ["denied", "unavailable"] as const) {
    const req = request();
    const f = await fixture(req);
    f.gate.kind = kind;
    f.gate.code = kind === "denied" ? "APPROVAL_DENIED" : "GATE_UNAVAILABLE";
    assert.equal((await runAutomatedRelease(req, f.ports)).status, "blocked");
    assert.ok(!f.log.includes("execute"));
  }
  const req = request();
  const f = await fixture(req);
  f.gate.operationId = "other-operation";
  await assert.rejects(runAutomatedRelease(req, f.ports), { code: "invalid_openapproval_result" });
  assert.ok(!f.log.includes("execute"));
});

test("stale, wrong-subject or incomplete Verify evidence does not reach OpenApproval", async () => {
  for (const mutation of [
    (f: Fixture) => {
      f.verdict.subjectDigest = h("0");
    },
    (f: Fixture) => {
      f.verdict.expiresAt = now - 1;
    },
    (f: Fixture) => {
      f.verdict.status = "fail";
    },
    (f: Fixture) => {
      f.verdict.policyRevision = h("9");
    },
    (f: Fixture) => {
      f.verdict.checks = f.verdict.checks.slice(1);
    },
  ]) {
    const req = request();
    const f = await fixture(req);
    mutation(f);
    await assert.rejects(runAutomatedRelease(req, f.ports));
    assert.deepEqual(f.log, ["verify"]);
  }
});

test("only a fresh and exact one-use claim can authorize the provider effect", async () => {
  const req = request();
  const f = await fixture(req);
  f.claim.dispatchAllowed = false;
  assert.equal((await runAutomatedRelease(req, f.ports)).status, "reconcile");
  assert.ok(!f.log.includes("execute"));
  const mismatch = await fixture(req);
  mismatch.claim.intentDigest = h("0");
  await assert.rejects(runAutomatedRelease(req, mismatch.ports), {
    code: "invalid_openapproval_result",
  });
  assert.ok(!mismatch.log.includes("execute"));
});

test("claimed or uncertain replay never dispatches a second operation", async () => {
  const req = request();
  for (const kind of ["claimed", "uncertain", "observed"] as const) {
    const f = await fixture(req);
    f.gate.kind = kind;
    f.gate.code =
      kind === "claimed"
        ? "EXECUTION_CLAIMED"
        : kind === "uncertain"
          ? "EXECUTION_UNCERTAIN"
          : "EXECUTION_OBSERVED";
    f.gate.claimId = "claim-1";
    assert.equal((await runAutomatedRelease(req, f.ports)).status, "reconcile");
    assert.deepEqual(f.log, ["verify", "ensure"]);
  }
});

test("provider timeout or missing visibility marks the original claim uncertain", async () => {
  const req = request();
  const timedOut = await fixture(req);
  timedOut.ports.executor.executeOnce = async () => {
    timedOut.log.push("execute");
    throw new Error("lost response after upload");
  };
  assert.deepEqual(await runAutomatedRelease(req, timedOut.ports), {
    status: "reconcile",
    operationId: req.subject.operationId,
    approvalId: "approval-1",
    claimId: "claim-1",
  });
  assert.equal(timedOut.log.filter((x) => x === "execute").length, 1);
  assert.ok(timedOut.log.includes("uncertain"));
  const noReadback = await fixture(req);
  noReadback.ports.executor.readback = async () => null;
  assert.equal((await runAutomatedRelease(req, noReadback.ports)).status, "reconcile");
  assert.ok(noReadback.log.includes("uncertain"));
});

test("the OpenApproval intent is content-bound to destination, artifact, epoch and Verify policy", async () => {
  const req = request();
  const original = await releaseIntent(req);
  assert.equal(original.intent.action, "runway.release.testflight");
  assert.equal(original.intent.payload.verdictId, req.verdictId);
  const revised = structuredClone(req);
  revised.subject.artifactDigest = h("9");
  assert.notEqual((await releaseIntent(revised)).intentDigest, original.intentDigest);
  const changedTarget = structuredClone(req);
  changedTarget.subject.target = {
    kind: "npm",
    packageName: "pkg",
    packageVersion: "1.0.0",
    registry: "https://registry.npmjs.org",
    distTag: "latest",
    workflowRef: "org/repo/workflows/npm.yml@v1",
    workflowDigest: h("9"),
    publisher: "github-actions",
  };
  assert.notEqual((await releaseIntent(changedTarget)).subjectDigest, original.subjectDigest);
});

function registryRelease(): ReleaseTarget {
  return {
    kind: "registry",
    destination: {
      family: "oci",
      provider: "ghcr",
      connectionRef: {
        workspaceId: "acme",
        authority: "runway",
        kind: "registry-connection",
        id: "ghcr-production",
        revision: h("a"),
      },
      repository: "gmackie/services",
      packageName: "api",
      packageVersion: "1.2.3",
      visibility: "private",
      tag: "v1.2.3",
      tagPrecondition: { mode: "absent" },
    },
    authentication: {
      mode: "federated",
      issuer: "github-actions",
      identityRef: {
        workspaceId: "acme",
        authority: "runway",
        kind: "registry-identity",
        id: "ghcr-releaser",
        revision: h("b"),
      },
    },
  };
}
test("OCI registry publishing requires Verify, OpenApproval and observed exact remote bytes", async () => {
  const req = request(registryRelease());
  const f = await fixture(req);
  const decision = await runAutomatedRelease(req, f.ports);
  assert.equal(decision.status, "observed");
  assert.deepEqual(f.log, [
    "verify",
    "ensure",
    "claim",
    "verify",
    "execute",
    "readback",
    "observe",
  ]);
  assert.equal((await releaseIntent(req)).intent.action, "runway.release.registry.oci");
  const mismatch = await fixture(req);
  mismatch.observation.publishedDigest = h("1");
  assert.equal((await runAutomatedRelease(req, mismatch.ports)).status, "reconcile");
  assert.ok(mismatch.log.includes("uncertain"));
  assert.ok(!mismatch.log.includes("observe"));
});
test("registry publish rejects unreviewed connection and changed target before approval", async () => {
  const req = request(registryRelease());
  if (req.subject.target.kind !== "registry") throw new Error("unexpected target");
  req.subject.target.destination.connectionRef.authority = "external";
  const f = await fixture(request(registryRelease()));
  await assert.rejects(runAutomatedRelease(req, f.ports), { code: "invalid_registry_reference" });
  assert.deepEqual(f.log, []);
});
test("registry release policy digest changes with private connection and tag preconditions", async () => {
  const req = request(registryRelease());
  const original = await releaseIntent(req);
  const tagged = structuredClone(req);
  if (tagged.subject.target.kind !== "registry") throw new Error("unexpected target");
  tagged.subject.target.destination.tagPrecondition = {
    mode: "digest",
    expectedDigest: h("2"),
  };
  assert.notEqual((await releaseIntent(tagged)).subjectDigest, original.subjectDigest);
});
