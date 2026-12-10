import { DeliveryError, requireCondition as ensure } from "./errors.ts";
import { canonical, digest } from "./hash.ts";
import type { HumanApproval, RunwayClearanceRecord } from "./openapproval-wire.ts";
import { validatePrincipal, validDigest, validId } from "./plan.ts";
import type { ClearanceSubject, Principal, Verdict } from "./types.ts";

export type {
  AuthorityObservation as OpenApprovalAuthorityObservation,
  ClaimBody as OpenApprovalClaimBody,
  ExecutionClaim as OpenApprovalExecutionClaim,
  HumanApproval,
  PolicyRef as OpenApprovalPolicyRef,
  RunwayClearanceInput,
  RunwayClearanceRecord,
  RunwayReply as OpenApprovalReply,
} from "./openapproval-wire.ts";

/** The adapter resolves policy from deployment configuration and evidence from its authority. */
export type OpenApprovalContext = {
  actor: Principal;
  initiatedBy: Principal;
  subject: ClearanceSubject;
  subjectDigest: string;
  verdict: Verdict | null;
};
export type OpenApprovalView = {
  request: RunwayClearanceRecord;
  reviewUrl: string | null;
  retryAfterSeconds: number | null;
};
export interface OpenApprovalPort {
  request(context: OpenApprovalContext, commandId: string): Promise<OpenApprovalView>;
  read(requestId: string, context: OpenApprovalContext): Promise<OpenApprovalView>;
}
export type ClearanceRequestInput = {
  legId: string;
  subjectDigest: string;
  expectedVersion: number;
  verdictId?: string;
};
export type ClearanceReadInput = ClearanceRequestInput & { requestId: string };

/** Stable admitted evidence. Mutable read observations, revisions and execution claims are excluded. */
export type OpenApprovalDecision = {
  schema: "runway.openapproval-decision/v1";
  requestId: string;
  decisionId: string;
  workspaceId: string;
  subjectDigest: string;
  action: "flightdeck.leg.dispatch";
  policy: RunwayClearanceRecord["policy"];
  mode: RunwayClearanceRecord["mode"];
  requester: Principal;
  initiator: Principal;
  verification: RunwayClearanceRecord["verification"];
  evidenceDigest: string;
  authorityEpoch: string;
  requiredApprovals: number;
  approvals: HumanApproval[];
  issuedAt: number;
  expiresAt: number;
};

const integer = (value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number =>
  Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
const requestId = (value: unknown): value is string =>
  typeof value === "string" && /^rwc_[a-f0-9]{64}$/.test(value);
const samePrincipal = (a: Principal, b: Principal): boolean => canonical(a) === canonical(b);
function invalid(condition: unknown): asserts condition {
  if (!condition)
    throw new DeliveryError(
      "openapproval_invalid_response",
      "OpenApproval returned a record outside the registered clearance contract.",
      502,
    );
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  invalid(value !== null && typeof value === "object" && !Array.isArray(value));
  invalid(Object.getPrototypeOf(value) === Object.prototype);
  const row = value as Record<string, unknown>;
  invalid(Object.keys(row).length === keys.length && keys.every((key) => Object.hasOwn(row, key)));
  return row;
}
function principal(value: unknown): void {
  const row = object(value, ["issuer", "subject"]);
  try {
    validatePrincipal(row as Principal);
  } catch {
    invalid(false);
  }
}
function common(value: Record<string, unknown>): void {
  invalid(validId(value.workspaceId) && validDigest(value.subjectDigest));
  invalid(value.action === "flightdeck.leg.dispatch");
  const policy = object(value.policy, ["id", "revision", "digest"]);
  invalid(validId(policy.id) && validDigest(policy.revision) && validDigest(policy.digest));
  invalid(value.mode === "auto" || value.mode === "manual");
  principal(value.requester);
  principal(value.initiator);
  const verification = object(value.verification, ["verdictId", "verdictDigest"]);
  invalid(verification.verdictId === null || validId(verification.verdictId));
  invalid(validDigest(verification.verdictDigest));
  invalid(validDigest(value.evidenceDigest) && value.evidenceDigest === verification.verdictDigest);
  invalid(validId(value.authorityEpoch) && integer(value.requiredApprovals, 0, 32));
  invalid(Array.isArray(value.approvals) && value.approvals.length <= 32);
  for (const item of value.approvals) {
    const approval = object(item, [
      "id",
      "actor",
      "personId",
      "authorityRevision",
      "assuranceProfile",
      "decidedAt",
    ]);
    invalid(
      validId(approval.id) &&
        validId(approval.personId) &&
        validId(approval.authorityRevision) &&
        validId(approval.assuranceProfile) &&
        integer(approval.decidedAt),
    );
    principal(approval.actor);
  }
  invalid(integer(value.issuedAt) && integer(value.expiresAt));
}

/** Closed parsing prevents extra provider data from entering persisted clearance and agent results. */
export function parseOpenApprovalRecord(value: unknown): RunwayClearanceRecord {
  const row = object(value, [
    "schema",
    "id",
    "revision",
    "workspaceId",
    "subjectDigest",
    "action",
    "policy",
    "mode",
    "state",
    "requester",
    "initiator",
    "verification",
    "evidenceDigest",
    "authorityEpoch",
    "requiredApprovals",
    "approvals",
    "reasonCodes",
    "createdAt",
    "updatedAt",
    "issuedAt",
    "expiresAt",
    "observedAt",
    "decisionId",
    "claim",
  ]);
  invalid(row.schema === "openapproval.runway-clearance/v1" && requestId(row.id));
  invalid(integer(row.revision, 1));
  common(row);
  invalid(
    ["pending", "approved", "rejected", "expired", "revoked", "stale"].includes(String(row.state)),
  );
  invalid(
    Array.isArray(row.reasonCodes) &&
      row.reasonCodes.length <= 32 &&
      row.reasonCodes.every(validId),
  );
  invalid(integer(row.createdAt) && integer(row.updatedAt) && integer(row.observedAt));
  invalid(row.decisionId === null || validId(row.decisionId));
  if (row.claim !== null) {
    const claim = object(row.claim, [
      "operationId",
      "permitId",
      "claimedAt",
      "expiresAt",
      "state",
      "result",
      "receiptId",
    ]);
    invalid(validId(claim.operationId) && validId(claim.permitId));
    invalid(
      integer(claim.claimedAt) && integer(claim.expiresAt) && claim.expiresAt > claim.claimedAt,
    );
    invalid(["claimed", "uncertain", "settled"].includes(String(claim.state)));
    invalid(
      claim.result === null || ["succeeded", "failed", "unknown"].includes(String(claim.result)),
    );
    invalid(claim.receiptId === null || validId(claim.receiptId));
    invalid(
      (claim.state === "claimed" && claim.result === null && claim.receiptId === null) ||
        (claim.state === "uncertain" &&
          ((claim.result === null && claim.receiptId === null) || claim.result === "unknown")) ||
        (claim.state === "settled" &&
          (claim.result === "succeeded" || claim.result === "failed") &&
          claim.receiptId !== null),
    );
  }
  invalid(row.state !== "approved" || row.decisionId !== null);
  invalid(row.state !== "pending" || row.decisionId === null);
  return structuredClone(row) as RunwayClearanceRecord;
}

export function parseOpenApprovalDecision(value: unknown): OpenApprovalDecision {
  const row = object(value, [
    "schema",
    "requestId",
    "decisionId",
    "workspaceId",
    "subjectDigest",
    "action",
    "policy",
    "mode",
    "requester",
    "initiator",
    "verification",
    "evidenceDigest",
    "authorityEpoch",
    "requiredApprovals",
    "approvals",
    "issuedAt",
    "expiresAt",
  ]);
  invalid(
    row.schema === "runway.openapproval-decision/v1" &&
      requestId(row.requestId) &&
      validId(row.decisionId),
  );
  common(row);
  return structuredClone(row) as OpenApprovalDecision;
}

export function validateClearanceInput(
  value: ClearanceRequestInput | ClearanceReadInput,
  reading = false,
): void {
  const allowed = [
    "legId",
    "subjectDigest",
    "expectedVersion",
    "verdictId",
    ...(reading ? ["requestId"] : []),
  ];
  ensure(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).every((key) => allowed.includes(key)) &&
      validId(value.legId) &&
      validDigest(value.subjectDigest) &&
      integer(value.expectedVersion, 1) &&
      (value.verdictId === undefined || validId(value.verdictId)) &&
      (!reading || requestId((value as ClearanceReadInput).requestId)),
    "clearance_request_invalid",
    "Provide only the exact flight binding, revision and evidence references.",
    400,
  );
}

/** Verify remains independently required even when OpenApproval issues a manual decision. */
export function assertClearanceVerification(context: OpenApprovalContext, now: number): void {
  const { subject, subjectDigest, verdict } = context;
  if (!subject.requiredChecks.length) {
    ensure(
      verdict === null,
      "unexpected_verdict",
      "This leg does not accept an unrelated verdict.",
      400,
    );
    return;
  }
  ensure(
    verdict &&
      validId(verdict.id) &&
      verdict.authority === "verify" &&
      verdict.workspaceId === subject.workspaceId &&
      verdict.subjectDigest === subjectDigest &&
      verdict.status === "pass" &&
      Array.isArray(verdict.checks) &&
      new Set(verdict.checks.map((check) => check.id)).size === verdict.checks.length,
    "verification_required",
    "A current passing Verify verdict for this exact subject is required.",
  );
  ensure(
    integer(verdict.issuedAt) &&
      integer(verdict.expiresAt) &&
      verdict.issuedAt <= now &&
      verdict.expiresAt > now &&
      now - verdict.issuedAt <= subject.policy.maxAgeSeconds * 1000,
    "stale_proof",
    "The Verify evidence is expired, future-dated or older than policy permits.",
  );
  for (const id of subject.requiredChecks) {
    const check = verdict.checks.find((candidate) => candidate.id === id);
    ensure(
      check &&
        check.status === "pass" &&
        check.evidenceRef?.workspaceId === subject.workspaceId &&
        check.evidenceRef.authority === "verify" &&
        typeof check.evidenceRef.revision === "string" &&
        check.evidenceRef.revision.length > 0,
      "required_check_missing",
      "A required Verify check lacks passing, revisioned evidence.",
    );
  }
}

export async function validateOpenApprovalView(
  value: OpenApprovalView,
  context: OpenApprovalContext,
  now: number,
  submitted = false,
): Promise<OpenApprovalView> {
  const row = object(value, ["request", "reviewUrl", "retryAfterSeconds"]);
  const request = parseOpenApprovalRecord(row.request);
  invalid(
    row.reviewUrl === null || (typeof row.reviewUrl === "string" && row.reviewUrl.length <= 2048),
  );
  if (row.reviewUrl !== null) {
    try {
      const url = new URL(row.reviewUrl as string);
      invalid(
        url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash,
      );
    } catch {
      invalid(false);
    }
  }
  invalid(row.retryAfterSeconds === null || integer(row.retryAfterSeconds, 1, 300));
  ensure(
    request.workspaceId === context.subject.workspaceId &&
      request.subjectDigest === context.subjectDigest &&
      samePrincipal(request.initiator, context.initiatedBy) &&
      (!submitted || samePrincipal(request.requester, context.actor)) &&
      request.verification.verdictId === (context.verdict?.id ?? null) &&
      request.evidenceDigest === (await digest(context.verdict)),
    "approval_binding_mismatch",
    "OpenApproval returned a record for different flight inputs, identity or evidence.",
  );
  ensure(
    request.observedAt <= now &&
      now - request.observedAt <= 30_000 &&
      request.createdAt <= request.updatedAt &&
      request.updatedAt <= request.observedAt,
    "approval_observation_stale",
    "A fresh OpenApproval authority observation is required.",
  );
  return {
    request,
    reviewUrl: row.reviewUrl as string | null,
    retryAfterSeconds: row.retryAfterSeconds as number | null,
  };
}

export async function assertOpenApprovalDecision(
  value: OpenApprovalDecision,
  context: OpenApprovalContext,
  now: number,
): Promise<number> {
  const decision = parseOpenApprovalDecision(value);
  ensure(
    decision.workspaceId === context.subject.workspaceId &&
      decision.subjectDigest === context.subjectDigest &&
      samePrincipal(decision.initiator, context.initiatedBy) &&
      decision.verification.verdictId === (context.verdict?.id ?? null) &&
      decision.evidenceDigest === (await digest(context.verdict)),
    "approval_binding_mismatch",
    "The decision does not authorize the exact current subject and evidence.",
  );
  ensure(
    decision.issuedAt <= now &&
      decision.expiresAt > now &&
      decision.expiresAt > decision.issuedAt &&
      now - decision.issuedAt <= context.subject.policy.maxAgeSeconds * 1000,
    "stale_proof",
    "The OpenApproval decision is expired, future-dated or older than policy permits.",
  );
  let expiresAt = Math.min(
    decision.expiresAt,
    decision.issuedAt + context.subject.policy.maxAgeSeconds * 1000,
  );
  if (decision.mode === "auto") {
    ensure(
      context.subject.policy.mode === "auto" &&
        decision.requiredApprovals === 0 &&
        decision.approvals.length === 0,
      "approval_policy_mismatch",
      "An automated decision cannot satisfy a required human quorum.",
    );
  } else {
    const required = Math.max(1, context.subject.policy.requiredApprovals);
    ensure(
      decision.requiredApprovals >= required &&
        decision.approvals.length >= decision.requiredApprovals,
      "approval_required",
      "The required independent human quorum has not approved the exact subject.",
    );
    const ids = new Set<string>();
    const people = new Set<string>();
    const actors = new Set<string>();
    for (const approval of decision.approvals) {
      ensure(
        !ids.has(approval.id) &&
          !people.has(approval.personId) &&
          !actors.has(canonical(approval.actor)),
        "duplicate_approval",
        "A human or approval identity cannot satisfy the quorum more than once.",
      );
      ensure(
        !samePrincipal(approval.actor, decision.initiator) &&
          !samePrincipal(approval.actor, decision.requester),
        "self_approval",
        "The request initiator and requester cannot satisfy an independent human review.",
      );
      ensure(
        approval.decidedAt <= now &&
          now - approval.decidedAt <= context.subject.policy.maxAgeSeconds * 1000,
        "stale_proof",
        "A human review is future-dated or older than the clearance policy permits.",
      );
      ids.add(approval.id);
      people.add(approval.personId);
      actors.add(canonical(approval.actor));
      expiresAt = Math.min(
        expiresAt,
        approval.decidedAt + context.subject.policy.maxAgeSeconds * 1000,
      );
    }
  }
  return expiresAt;
}

export async function admitOpenApprovalDecision(
  view: OpenApprovalView,
  context: OpenApprovalContext,
  now: number,
): Promise<OpenApprovalDecision> {
  const checked = await validateOpenApprovalView(view, context, now);
  const record = checked.request;
  if (record.state === "pending")
    throw new DeliveryError(
      "approval_pending",
      "OpenApproval is waiting for the required decision. Retry the same request.",
      409,
      {
        requestId: record.id,
        reviewUrl: checked.reviewUrl,
        retryAfterSeconds: checked.retryAfterSeconds ?? 5,
        retryable: true,
      },
    );
  ensure(
    record.state === "approved" && record.decisionId !== null,
    `approval_${record.state}`,
    "OpenApproval has not authorized this exact operation. Inspect its current request state.",
  );
  ensure(
    record.claim === null,
    "approval_already_claimed",
    "This approval already has an execution claim. Reconcile that operation instead of admitting another dispatch.",
  );
  const decision = openApprovalDecision(record);
  await assertOpenApprovalDecision(decision, context, now);
  return decision;
}

/** Project only the stable approved basis; authority read/claim revisions do not replace it. */
export function openApprovalDecision(value: RunwayClearanceRecord): OpenApprovalDecision {
  const record = parseOpenApprovalRecord(value);
  ensure(
    record.state === "approved" && record.decisionId !== null,
    "approval_not_approved",
    "A current approved OpenApproval decision is required.",
  );
  return {
    schema: "runway.openapproval-decision/v1",
    requestId: record.id,
    decisionId: record.decisionId,
    workspaceId: record.workspaceId,
    subjectDigest: record.subjectDigest,
    action: record.action,
    policy: structuredClone(record.policy),
    mode: record.mode,
    requester: structuredClone(record.requester),
    initiator: structuredClone(record.initiator),
    verification: structuredClone(record.verification),
    evidenceDigest: record.evidenceDigest,
    authorityEpoch: record.authorityEpoch,
    requiredApprovals: record.requiredApprovals,
    approvals: structuredClone(record.approvals).sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    ),
    issuedAt: record.issuedAt,
    expiresAt: record.expiresAt,
  };
}
