export type ObjectRef = {
  workspaceId: string;
  authority: string;
  kind: string;
  id: string;
  revision: string;
};
export type Principal = { issuer: string; subject: string };
export type Candidate = {
  repositoryId: string;
  baseRevision: string;
  headRevision: string;
  treeDigest: string;
};
export type Artifact = {
  digest: string;
  buildRecipeDigest: string;
  sourceTreeDigest: string;
  manifestRef: ObjectRef;
};
export type LegKind =
  | "source"
  | "build"
  | "release"
  | "preview"
  | "verify"
  | "deploy"
  | "observe"
  | "publish";
export type LegDefinition = {
  id: string;
  name: string;
  kind: LegKind;
  dependsOn: string[];
  environmentId?: string;
  adapter: { id: string; revision: string };
  requiredChecks: string[];
  clearance: {
    mode: "auto" | "manual";
    requiredApprovals: number;
    policyRevision: string;
    maxAgeSeconds: number;
  };
  maxAttempts: number;
};
export type FlightPlan = {
  workspaceId: string;
  id: string;
  name: string;
  revision: string;
  maxConcurrentLegs: number;
  legs: LegDefinition[];
};
export type PlanInput = Omit<FlightPlan, "revision">;
export type FlightInputs = {
  specification: ObjectRef;
  candidate: Candidate;
  configurationDigest: string;
  artifact: Artifact | null;
};
export type Verdict = {
  id: string;
  authority: "verify";
  workspaceId: string;
  subjectDigest: string;
  status: "pass" | "fail" | "unknown";
  checks: { id: string; status: "pass" | "fail" | "unknown"; evidenceRef: ObjectRef }[];
  issuedAt: number;
  expiresAt: number;
};
export type ApprovalReceipt = {
  id: string;
  authority: "open-approval";
  workspaceId: string;
  subjectDigest: string;
  action: "flightdeck.leg.dispatch";
  decision: "approved" | "rejected";
  approver: Principal;
  issuedAt: number;
  expiresAt: number;
};
export type AuthorizationReceipt = {
  id: string;
  authority: "gatekeeper";
  workspaceId: string;
  subjectDigest: string;
  actor: Principal;
  action: "flightdeck.leg.dispatch";
  allowed: boolean;
  issuedAt: number;
  expiresAt: number;
};
export type ClearanceSubject = {
  schemaVersion: 1;
  workspaceId: string;
  runId: string;
  plan: { id: string; revision: string };
  leg: { id: string; attempt: number; kind: LegKind; adapter: LegDefinition["adapter"] };
  specification: ObjectRef;
  candidate: Candidate;
  artifact: Artifact | null;
  configurationDigest: string;
  environment: { id: string; epoch: number } | null;
  predecessors: { legId: string; attempt: number; receiptDigest: string }[];
  policy: LegDefinition["clearance"];
  requiredChecks: string[];
};
export type Clearance = {
  id: string;
  subjectDigest: string;
  subject: ClearanceSubject;
  status: "granted" | "consumed" | "revoked";
  createdAt: number;
  expiresAt: number;
  verdictId: string | null;
  approvalIds: string[];
  actor: Principal;
  consumedAt: number | null;
  authorizationId: string | null;
  authorizationExpiresAt: number | null;
  operationId: string | null;
  /** Present for new OpenApproval-backed admission; absent only on historical clearances. */
  openApproval?: OpenApprovalDecision;
};
export type OperationReceipt = {
  id: string;
  operationId: string;
  workspaceId: string;
  runId: string;
  legId: string;
  attempt: number;
  subjectDigest: string;
  adapter: LegDefinition["adapter"];
  status: "succeeded" | "failed" | "unknown";
  observedAt: number;
  artifact: Artifact | null;
  environmentEpoch: number | null;
  externalReference: string;
  details: string;
  effects: "none" | "applied" | "unknown";
  digest: string;
};
export type LegAttempt = {
  attempt: number;
  status: "waiting" | "ready" | "running" | "succeeded" | "failed" | "unknown" | "cancelled";
  operationId: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  clearance: Clearance | null;
  clearanceHistory: Clearance[];
  receipt: OperationReceipt | null;
};
export type FlightLeg = { id: string; current: LegAttempt; history: LegAttempt[] };
export type FlightEvent = {
  id: string;
  schemaVersion: 1;
  sequence: number;
  workspaceId: string;
  runId: string;
  aggregateVersion: number;
  type: string;
  occurredAt: number;
  actor: Principal;
  legId: string | null;
  references: string[];
};
export type FlightRun = {
  id: string;
  workspaceId: string;
  version: number;
  status: "running" | "held" | "failed" | "succeeded" | "cancelling" | "cancelled";
  plan: FlightPlan;
  inputs: FlightInputs;
  initiatedBy: Principal;
  createdAt: number;
  updatedAt: number;
  legs: FlightLeg[];
  events: FlightEvent[];
};
export type EnvironmentObservation = { id: string; epoch: number };
export type CommandMeta = {
  commandId: string;
  expectedVersion: number;
  actor: Principal;
  now: number;
};
export type GrantProofs = {
  verdict: Verdict | null;
  approvals: ApprovalReceipt[];
  environment: EnvironmentObservation | null;
  /** Trusted authority resolution. Public clients may supply only the request reference. */
  openApproval?: OpenApprovalDecision;
};
export type FlightCommand =
  | ({ type: "grant"; legId: string; proofs: GrantProofs; subjectDigest: string } & CommandMeta)
  | ({
      type: "dispatch";
      legId: string;
      subjectDigest: string;
      proofs: GrantProofs;
      authorization: AuthorizationReceipt;
    } & CommandMeta)
  | ({ type: "record"; legId: string; receipt: OperationReceipt } & CommandMeta)
  | ({ type: "hold" | "resume" | "cancel" } & CommandMeta)
  | ({ type: "retry"; legId: string; expectedAttempt: number } & CommandMeta)
  | ({ type: "revoke"; legId: string } & CommandMeta);
export type CommandResult = { run: FlightRun; operationId: string | null; events: FlightEvent[] };

import type { OpenApprovalDecision } from "./openapproval.ts";
