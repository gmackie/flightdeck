/** OpenApproval private Runway clearance bridge v1. Epoch milliseconds; sha256:64hex digests. */
export type Principal = { issuer: string; subject: string };
export type ObjectRef = {
  workspaceId: string;
  authority: string;
  kind: string;
  id: string;
  revision: string;
};
export type RunwaySubjectV1 = {
  schemaVersion: 1;
  workspaceId: string;
  runId: string;
  plan: { id: string; revision: string };
  leg: { id: string; attempt: number; kind: string; adapter: { id: string; revision: string } };
  specification: ObjectRef;
  candidate: {
    repositoryId: string;
    baseRevision: string;
    headRevision: string;
    treeDigest: string;
  };
  artifact: {
    digest: string;
    buildRecipeDigest: string;
    sourceTreeDigest: string;
    manifestRef: ObjectRef;
  } | null;
  configurationDigest: string;
  environment: { id: string; epoch: number } | null;
  predecessors: { legId: string; attempt: number; receiptDigest: string }[];
  policy: {
    mode: "auto" | "manual";
    requiredApprovals: number;
    policyRevision: string;
    maxAgeSeconds: number;
  };
  requiredChecks: string[];
};
export type PolicyRef = { id: string; revision: string };
export type VerificationRef = { verdictId: string | null; verdictDigest: string };
export type RunwayClearanceInput = {
  workspaceId: string;
  subject: RunwaySubjectV1;
  subjectDigest: string;
  initiator: Principal;
  requester: Principal;
  policy: PolicyRef;
  verification: VerificationRef;
};
export type HumanApproval = {
  id: string;
  actor: Principal;
  personId: string;
  authorityRevision: string;
  assuranceProfile: string;
  decidedAt: number;
};
export type ExecutionClaim = {
  operationId: string;
  permitId: string;
  claimedAt: number;
  expiresAt: number;
  state: "claimed" | "uncertain" | "settled";
  result: "succeeded" | "failed" | "unknown" | null;
  receiptId: string | null;
};
export type RunwayClearanceRecord = {
  schema: "openapproval.runway-clearance/v1";
  id: string;
  revision: number;
  workspaceId: string;
  subjectDigest: string;
  action: "flightdeck.leg.dispatch";
  policy: PolicyRef & { digest: string };
  mode: "auto" | "manual";
  state: "pending" | "approved" | "rejected" | "expired" | "revoked" | "stale";
  requester: Principal;
  initiator: Principal;
  verification: VerificationRef;
  /** Exactly SHA-256 of Runway's canonical resolved Verify Verdict, or canonical null. */
  evidenceDigest: string;
  authorityEpoch: string;
  requiredApprovals: number;
  approvals: HumanApproval[];
  reasonCodes: string[];
  createdAt: number;
  updatedAt: number;
  issuedAt: number;
  expiresAt: number;
  observedAt: number;
  decisionId: string | null;
  claim: ExecutionClaim | null;
};
export type SubmitBody = RunwayClearanceInput & { version: 1 };
export type ReadBody = { version: 1; workspaceId: string; requestId: string; actor: Principal };
export type DecideBody = ReadBody & {
  expectedRevision: number;
  idempotencyKey: string;
  decision: "approve" | "reject";
  /** Private authorization reference resolved independently by the authority adapter; never persisted or echoed. */
  reviewAuthorizationRef: string;
};
export type RevokeBody = ReadBody & {
  expectedRevision: number;
  idempotencyKey: string;
  reasonCode: string;
};
export type ClaimBody = ReadBody & {
  expectedRevision: number;
  idempotencyKey: string;
  operationId: string;
};
export type ResultBody = ReadBody & {
  idempotencyKey: string;
  operationId: string;
  permitId: string;
  result: "succeeded" | "failed" | "unknown";
  receiptId: string | null;
};
export type RunwayOperation =
  | "submit"
  | "read"
  | "decide"
  | "revoke"
  | "claim-execution"
  | "record-result";
export type RunwayBody = SubmitBody | ReadBody | DecideBody | RevokeBody | ClaimBody | ResultBody;
export type RunwayReply =
  | { ok: true; data: { request: RunwayClearanceRecord } }
  | { ok: false; error: { code: string; message: string } };

/** This separate private authority binding must independently resolve current facts. No production adapter supplied. */
export type AuthorityQuery = {
  version: 1;
  operation: RunwayOperation;
  requestId: string;
  input: RunwayClearanceInput;
  actor: Principal;
  reviewAuthorizationRef?: string;
  approvals: HumanApproval[];
};
export type AuthorityObservation = {
  schema: "openapproval.runway-authority/v1";
  requestId: string;
  workspaceId: string;
  subjectDigest: string;
  actor: Principal;
  operation: RunwayOperation;
  allowed: boolean;
  observedAt: number;
  expiresAt: number;
  policy: PolicyRef & { digest: string };
  mode: "auto" | "manual";
  policyOutcome: "permit" | "require-approval" | "deny" | "indeterminate";
  verification: VerificationRef;
  evidenceDigest: string;
  authorityEpoch: string;
  requiredApprovals: number;
  requestExpiresAt: number;
  reasonCodes: string[];
  /** Current revalidation for every recorded human approval; stale/removed people invalidate the request. */
  validApprovalIds: string[];
  reviewer: null | {
    actor: Principal;
    personId: string;
    authorityRevision: string;
    assuranceProfile: string;
    humanVerified: true;
    eligible: true;
    independent: true;
    authenticatedAt: number;
    authorizationExpiresAt: number;
    subjectDigest: string;
  };
};
