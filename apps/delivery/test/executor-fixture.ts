import {
  type Artifact,
  clearanceSubject,
  digest,
  publishPlan,
  startFlight,
} from "@flightdeckhq/delivery";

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
async function execute(runId = "run-1", epoch = 7, artifact?: Artifact) {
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
      artifact: artifact ?? {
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
function approvalRecord(input, patch = {}) {
  const { requestId, decisionId, schema: _, ...claim } = input.approvalClaim;
  return {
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
  };
}

export { approvalRecord, execute, h, plan, reader, target, workspaceId };
