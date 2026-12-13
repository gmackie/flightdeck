import { Schema as S } from "effect";
export const Id = S.String.check(S.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,255}$/));
export const Digest = S.String.check(S.isPattern(/^sha256:[a-f0-9]{64}$/));
const array = <T extends S.Constraint>(item: T) => S.mutable(S.Array(item));
export const Principal = S.Struct({ issuer: S.String, subject: S.String });
export const Reference = S.Struct({
  workspaceId: Id,
  authority: Id,
  kind: Id,
  id: Id,
  revision: S.String,
});
export const Candidate = S.Struct({
  repositoryId: Id,
  baseRevision: S.String,
  headRevision: S.String,
  treeDigest: Digest,
});
export const Artifact = S.Struct({
  digest: Digest,
  buildRecipeDigest: Digest,
  sourceTreeDigest: Digest,
  manifestRef: Reference,
});
export const Adapter = S.Struct({ id: Id, revision: S.String });
export const Policy = S.Struct({
  mode: S.Literals(["auto", "manual"]),
  requiredApprovals: S.Int,
  policyRevision: Id,
  maxAgeSeconds: S.Int,
});
export const LegKind = S.Literals([
  "source",
  "build",
  "release",
  "preview",
  "verify",
  "deploy",
  "observe",
  "publish",
]);
export const Leg = S.Struct({
  id: Id,
  name: S.String,
  kind: LegKind,
  dependsOn: array(Id),
  environmentId: S.optionalKey(Id),
  adapter: Adapter,
  requiredChecks: array(Id),
  clearance: Policy,
  maxAttempts: S.Int,
});
export const PlanInput = S.Struct({
  workspaceId: Id,
  id: Id,
  name: S.String,
  maxConcurrentLegs: S.Int,
  legs: array(Leg),
});
export const Plan = S.Struct({ ...PlanInput.fields, revision: Digest });
export const Inputs = S.Struct({
  specification: Reference,
  candidate: Candidate,
  configurationDigest: Digest,
  artifact: S.NullOr(Artifact),
});
export const Environment = S.Struct({ id: Id, epoch: S.Int });
export const Subject = S.Struct({
  schemaVersion: S.Literal(1),
  workspaceId: Id,
  runId: Id,
  plan: S.Struct({ id: Id, revision: Digest }),
  leg: S.Struct({ id: Id, attempt: S.Int, kind: LegKind, adapter: Adapter }),
  specification: Reference,
  candidate: Candidate,
  artifact: S.NullOr(Artifact),
  configurationDigest: Digest,
  environment: S.NullOr(Environment),
  predecessors: array(S.Struct({ legId: Id, attempt: S.Int, receiptDigest: Digest })),
  policy: Policy,
  requiredChecks: array(Id),
});
export const Verdict = S.Struct({
  id: Id,
  authority: S.Literal("verify"),
  workspaceId: Id,
  subjectDigest: Digest,
  status: S.Literals(["pass", "fail", "unknown"]),
  checks: array(
    S.Struct({ id: Id, status: S.Literals(["pass", "fail", "unknown"]), evidenceRef: Reference }),
  ),
  issuedAt: S.Int,
  expiresAt: S.Int,
});
export const Approval = S.Struct({
  id: Id,
  authority: S.Literal("open-approval"),
  workspaceId: Id,
  subjectDigest: Digest,
  action: S.Literal("flightdeck.leg.dispatch"),
  decision: S.Literals(["approved", "rejected"]),
  approver: Principal,
  issuedAt: S.Int,
  expiresAt: S.Int,
});
export const Receipt = S.Struct({
  id: Id,
  operationId: Id,
  workspaceId: Id,
  runId: Id,
  legId: Id,
  attempt: S.Int,
  subjectDigest: Digest,
  adapter: Adapter,
  status: S.Literals(["succeeded", "failed", "unknown"]),
  observedAt: S.Int,
  artifact: S.NullOr(Artifact),
  environmentEpoch: S.NullOr(S.Int),
  externalReference: S.String,
  details: S.String,
  effects: S.Literals(["none", "applied", "unknown"]),
  digest: Digest,
});
export const Clearance = S.Struct({
  id: Id,
  subjectDigest: Digest,
  subject: Subject,
  status: S.Literals(["granted", "consumed", "revoked"]),
  createdAt: S.Int,
  expiresAt: S.Int,
  verdictId: S.NullOr(Id),
  approvalIds: array(Id),
  openApproval: S.optionalKey(S.Unknown),
  actor: Principal,
  consumedAt: S.NullOr(S.Int),
  authorizationId: S.NullOr(Id),
  authorizationExpiresAt: S.NullOr(S.Int),
  operationId: S.NullOr(Id),
});
export const Attempt = S.Struct({
  attempt: S.Int,
  status: S.Literals([
    "waiting",
    "ready",
    "running",
    "succeeded",
    "failed",
    "unknown",
    "cancelled",
  ]),
  operationId: S.NullOr(Id),
  startedAt: S.NullOr(S.Int),
  finishedAt: S.NullOr(S.Int),
  clearance: S.NullOr(Clearance),
  clearanceHistory: array(Clearance),
  receipt: S.NullOr(Receipt),
});
export const Event = S.Struct({
  id: S.String,
  schemaVersion: S.Literal(1),
  sequence: S.Int,
  workspaceId: Id,
  runId: Id,
  aggregateVersion: S.Int,
  type: S.String,
  occurredAt: S.Int,
  actor: Principal,
  legId: S.NullOr(Id),
  references: array(S.String),
});
export const Run = S.Struct({
  id: Id,
  workspaceId: Id,
  version: S.Int,
  status: S.Literals(["running", "held", "failed", "succeeded", "cancelling", "cancelled"]),
  plan: Plan,
  inputs: Inputs,
  initiatedBy: Principal,
  createdAt: S.Int,
  updatedAt: S.Int,
  legs: array(S.Struct({ id: Id, current: Attempt, history: array(Attempt) })),
  events: array(Event),
});
export const Result = S.Struct({ run: Run, operationId: S.NullOr(Id), events: array(Event) });
export const Binding = S.Struct({ subject: Subject, subjectDigest: Digest });
export const StartInput = S.Struct({ planId: Id, planRevision: Digest, runId: Id, inputs: Inputs });
export const Command = S.Struct({
  type: S.Literals(["grant", "dispatch", "hold", "resume", "cancel", "retry", "revoke"]),
  expectedVersion: S.Int,
  legId: S.optionalKey(Id),
  expectedAttempt: S.optionalKey(S.Int),
  subjectDigest: S.optionalKey(Digest),
  verdictId: S.optionalKey(Id),
  approvalIds: S.optionalKey(array(Id)),
  approvalRequestId: S.optionalKey(Id),
});
export const ClearanceRequestInput = S.Struct({
  legId: Id,
  subjectDigest: Digest,
  expectedVersion: S.Int,
  verdictId: S.optionalKey(Id),
});
export const ClearanceReadInput = S.Struct({
  ...ClearanceRequestInput.fields,
  requestId: Id,
});
export const RecordInput = S.Struct({ legId: Id, receiptId: Id, expectedVersion: S.Int });
export const Workspace = { workspaceId: Id };
export const Flight = { ...Workspace, runId: Id };
export const Plans = array(Plan);
export const Runs = array(Run);
export const Events = array(Event);

export const RunnerBudget = S.Struct({
  cpuMillicores: S.Int,
  memoryMiB: S.Int,
  scratchMiB: S.Int,
});
export const RunnerMetrics = S.Struct({
  cpuUtilization: S.Number,
  memoryAvailableMiB: S.Int,
  scratchAvailableMiB: S.Int,
  cpuLoad1: S.Number,
  swapUsedMiB: S.Int,
  diskIoUtilization: S.Number,
  memoryPressure: S.Number,
});
export const RunnerHost = S.Struct({
  id: Id,
  os: S.Literals(["macos", "linux", "windows"]),
  osVersion: S.String,
  arch: S.Literals(["arm64", "x64"]),
  pool: Id,
  provider: S.Literals(["mac-mini", "hetzner", "cloudflare", "self-hosted"]),
  capabilities: array(Id),
  status: S.Literals(["healthy", "pressure", "stale", "offline", "draining", "quarantined"]),
  reason: S.NullOr(S.String),
  observedAt: S.NullOr(S.Int),
  capacity: RunnerBudget,
  allocatable: RunnerBudget,
  metrics: S.NullOr(RunnerMetrics),
  outstanding: S.Int,
});
export const RunnerFleetView = S.Struct({
  workspaceId: Id,
  revision: S.Int,
  observedAt: S.Int,
  runners: array(RunnerHost),
  activeReservations: S.Int,
  reconcilingReservations: S.Int,
  eventsCursor: S.Int,
});
export const RunnerEvent = S.Struct({
  sequence: S.Int,
  type: S.String,
  runnerId: Id,
  operationId: S.NullOr(Id),
  recordedAt: S.Int,
  reason: S.NullOr(S.String),
});
export const RunnerEvents = array(RunnerEvent);
export const RunnerSamples = array(S.Struct({ observedAt: S.Int, metrics: RunnerMetrics }));

export const ExecutionRequest = S.Struct({
  providerId: Id,
  projectId: Id,
  buildId: Id,
  attemptId: Id,
  configurationDigest: Digest,
  source: S.Struct({
    authority: S.Literals(["source", "github", "gitlab", "artifacts", "origin"]),
    repositoryId: Id,
    revision: S.String.check(S.isPattern(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)),
    treeDigest: Digest,
  }),
  profile: S.Literals(["worker", "bazel", "native"]),
  platform: Id,
  cpu: S.Int,
  memoryMiB: S.Int,
  diskMiB: S.Int,
  timeoutSeconds: S.Int,
  targets: array(S.String),
});
export const ExecutionCatalog = S.Struct({
  workspaceId: Id,
  providers: array(S.Unknown),
  configuration: S.Literals(["configured", "unconfigured"]),
  dispatchEnabled: S.Literal(false),
  reason: S.String,
});
export const ExecutionProposal = S.Struct({
  workspaceId: Id,
  plan: S.Unknown,
  dispatchEnabled: S.Literal(false),
  operationCreated: S.Literal(false),
});
export const CatalogImport = S.Struct({ handoff: S.String, forgejo: S.String });
export const MigrationInput = S.Struct({ configuration: S.Unknown });
export const ManifestInspectInput = S.Struct({ manifest: S.Unknown });
export const ManifestLegInput = S.Struct({ sealed: S.Unknown, environmentId: Id, legId: Id });
export const SecretIntakeInput = S.Struct({
  systemId: Id,
  environmentId: Id,
  requirementId: Id,
  consumerId: Id,
  method: S.Literals(["cloudflare-mint", "protected-entry"]),
  accessTtlSeconds: S.Int,
});
export const Status = S.Struct({
  workspaceId: Id,
  activeOperations: S.Int,
  pendingEvents: S.Int,
  kanbangerConfigured: S.Boolean,
  executorConnected: S.Boolean,
  bazelExecutorConnected: S.Boolean,
  verificationConnected: S.Boolean,
  approvalConnected: S.Boolean,
  eventSinkConnected: S.Boolean,
});

/** Effect's validation and JSON Schema facets power the same MCP contracts. */
export function standard<T extends S.ConstraintDecoder<unknown>>(schema: T) {
  const validation = S.toStandardSchemaV1(schema, { parseOptions: { onExcessProperty: "error" } });
  const json = S.toStandardJSONSchemaV1(schema);
  return { "~standard": { ...validation["~standard"], ...json["~standard"] } };
}

/** Intake validation never reflects submitted values, property names or paths. */
export function opaqueIntakeStandard<T extends S.ConstraintDecoder<unknown>>(schema: T) {
  return opaqueStandard(
    schema,
    "Provide only the declared intake metadata. Credentials belong in the protected channel.",
  );
}

/** Closed metadata requests never reflect unexpected caller keys or values. */
export function opaqueStandard<T extends S.ConstraintDecoder<unknown>>(schema: T, message: string) {
  const base = standard(schema)["~standard"];
  const failure = () => ({
    issues: [
      {
        message,
      },
    ],
  });
  return {
    "~standard": {
      ...base,
      validate: async (value: unknown) => {
        try {
          const result = await base.validate(value);
          return result.issues ? failure() : result;
        } catch {
          return failure();
        }
      },
    },
  };
}
