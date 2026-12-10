import { digest, type OpenApprovalContext, type RunwayClearanceRecord } from "../../src/index.ts";

/** Synthetic authority fixture. It never grants authority outside a test process. */
export async function openApprovalRecordFixture(
  context: OpenApprovalContext,
  issuedAt: number,
  overrides: Partial<RunwayClearanceRecord> = {},
): Promise<RunwayClearanceRecord> {
  const evidenceDigest = await digest(context.verdict);
  const manual = context.subject.policy.mode === "manual";
  return {
    schema: "openapproval.runway-clearance/v1",
    id: `rwc_${"a".repeat(64)}`,
    revision: 1,
    workspaceId: context.subject.workspaceId,
    subjectDigest: context.subjectDigest,
    action: "flightdeck.leg.dispatch",
    policy: {
      id: "test-clearance-policy",
      revision: `sha256:${"b".repeat(64)}`,
      digest: `sha256:${"c".repeat(64)}`,
    },
    mode: manual ? "manual" : "auto",
    state: "approved",
    requester: context.actor,
    initiator: context.initiatedBy,
    verification: { verdictId: context.verdict?.id ?? null, verdictDigest: evidenceDigest },
    evidenceDigest,
    authorityEpoch: "test-authority-1",
    requiredApprovals: manual ? context.subject.policy.requiredApprovals : 0,
    approvals: manual
      ? Array.from({ length: context.subject.policy.requiredApprovals }, (_, i) => ({
          id: `review-${i + 1}`,
          actor: { issuer: context.initiatedBy.issuer, subject: `reviewer-${i + 1}` },
          personId: `person-${i + 1}`,
          authorityRevision: "people-revision-1",
          assuranceProfile: "test-independent-human-v1",
          decidedAt: issuedAt,
        }))
      : [],
    reasonCodes: [manual ? "human-quorum-satisfied" : "policy-permitted"],
    createdAt: issuedAt,
    updatedAt: issuedAt,
    issuedAt,
    expiresAt: issuedAt + 60_000,
    observedAt: issuedAt,
    decisionId: "decision-test-1",
    claim: null,
    ...structuredClone(overrides),
  };
}
