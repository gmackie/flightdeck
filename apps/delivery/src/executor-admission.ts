import {
  canonical,
  digest,
  requireCondition as ensure,
  publishPlan,
  validateInputs,
  validatePrincipal,
} from "@flightdeckhq/delivery";
import { Schema as S } from "effect";
import { openApprovalRequest } from "./openapproval.ts";
import { Digest, Id, Plan, Principal, Subject } from "./schemas.ts";

const Target = S.Struct({
  targetId: Id,
  plan: Plan,
  legId: Id,
  systemId: Id,
  repositoryId: Id,
  buildRecipeDigest: Digest,
  configurationDigest: Digest,
  reader: Principal,
  policy: S.Struct({ id: Id, revision: Digest, digest: Digest }),
});
export type Target = typeof Target.Type;

const Execute = S.Struct({
  schemaVersion: S.Literal(1),
  operationId: Id,
  workspaceId: Id,
  subjectDigest: Digest,
  subject: Subject,
  approvalClaim: S.Struct({
    schema: S.Literal("runway.openapproval-execution/v1"),
    requestId: S.String.check(S.isPattern(/^rwc_[a-f0-9]{64}$/)),
    decisionId: Id,
    permitId: Id,
    operationId: Id,
    claimedAt: S.Int,
    expiresAt: S.Int,
    state: S.Literal("claimed"),
    result: S.Null,
    receiptId: S.Null,
  }),
});
export type Execute = typeof Execute.Type;

const strict = { onExcessProperty: "error" } as const;
const decodeRegistry = S.decodeUnknownSync(S.Array(Target), strict);
export const decodeExecution = S.decodeUnknownSync(Execute, strict);

export async function registeredTargets(raw: string) {
  ensure(raw && raw.length <= 262144, "invalid_registration", "Expected registered targets.", 503);
  const rows = decodeRegistry(JSON.parse(raw));
  ensure(
    rows.length && rows.length <= 64,
    "invalid_registration",
    "Expected registered targets.",
    503,
  );
  const registry = new Map<string, Target>();
  const physical = new Set<string>();
  for (const row of rows) {
    validatePrincipal(row.reader);
    const { revision, ...input } = row.plan;
    const plan = await publishPlan(input);
    const leg = plan.legs.find((leg) => leg.id === row.legId);
    ensure(
      revision === plan.revision &&
        leg?.kind === "deploy" &&
        leg.environmentId &&
        /^(?:sha256:[a-f0-9]{64}|[a-f0-9]{40})$/.test(leg.adapter.revision),
      "invalid_registration",
      "Expected a pinned deploy adapter and published plan.",
      503,
    );
    const key = canonical([plan.workspaceId, leg.environmentId]);
    ensure(
      !registry.has(key) && !physical.has(row.targetId),
      "duplicate_target",
      "Duplicate deployment target.",
      503,
    );
    registry.set(key, row);
    physical.add(row.targetId);
  }
  return registry;
}

export async function validateExecution(input: Execute, target: Target) {
  const { workspaceId, operationId, subject, subjectDigest, approvalClaim } = input;
  const { leg, artifact, environment, specification } = subject;
  const spec = target.plan.legs.find((s) => s.id === target.legId)!;
  validateInputs(subject, workspaceId);
  ensure(
    subject.workspaceId === workspaceId &&
      target.plan.workspaceId === workspaceId &&
      operationId === `operation:${subject.runId}:${leg.id}:${leg.attempt}` &&
      approvalClaim.operationId === operationId &&
      (await digest(subject)) === subjectDigest &&
      environment &&
      environment.epoch >= 0 &&
      environment.id === spec.environmentId &&
      subject.plan.id === target.plan.id &&
      subject.plan.revision === target.plan.revision &&
      leg.kind === "deploy" &&
      leg.id === spec.id &&
      leg.attempt >= 1 &&
      leg.attempt <= spec.maxAttempts &&
      canonical(leg.adapter) === canonical(spec.adapter) &&
      canonical(subject.policy) === canonical(spec.clearance) &&
      canonical(subject.requiredChecks) === canonical([...spec.requiredChecks].sort()) &&
      canonical(subject.predecessors.map((p) => p.legId)) ===
        canonical([...spec.dependsOn].sort()) &&
      subject.predecessors.every(
        (p) =>
          p.attempt >= 1 &&
          p.attempt <= target.plan.legs.find((l) => l.id === p.legId)!.maxAttempts,
      ) &&
      subject.candidate.repositoryId === target.repositoryId &&
      subject.configurationDigest === target.configurationDigest &&
      specification.kind === "specification" &&
      /^[1-9]\d*$/.test(specification.revision) &&
      artifact &&
      artifact.buildRecipeDigest === target.buildRecipeDigest &&
      artifact.manifestRef.authority === "runway" &&
      artifact.manifestRef.kind === "flight-manifest" &&
      artifact.manifestRef.id === target.systemId &&
      artifact.manifestRef.revision === artifact.digest,
    "execution_mismatch",
    "Execution differs from the registered deployment.",
  );
}

// The private executor never mints or renews a permit. Confirmation comes from
// the same bridge that independently resolves current policy, quorum and Verify.
export async function verifyClaim(
  env: Parameters<typeof openApprovalRequest>[0],
  input: Execute,
  target: Pick<Target, "policy" | "reader">,
) {
  const { schema: _schema, requestId, decisionId, ...claim } = input.approvalClaim;
  const record = await openApprovalRequest(env, "read", {
    version: 1,
    workspaceId: input.workspaceId,
    requestId,
    actor: target.reader,
  });
  const now = Date.now();
  const ageLimit = input.subject.policy.maxAgeSeconds * 1000;
  const reviewers = record.approvals.map((a) => canonical(a.actor));
  const quorum =
    record.mode === "auto"
      ? input.subject.policy.mode === "auto" && record.requiredApprovals === 0 && !reviewers.length
      : record.requiredApprovals >= Math.max(1, input.subject.policy.requiredApprovals) &&
        reviewers.length >= record.requiredApprovals &&
        new Set(reviewers).size === reviewers.length &&
        new Set(record.approvals.map((a) => a.personId)).size === reviewers.length &&
        new Set(record.approvals.map((a) => a.id)).size === reviewers.length &&
        !reviewers.includes(canonical(record.initiator)) &&
        !reviewers.includes(canonical(record.requester)) &&
        record.approvals.every(
          (a) => a.decidedAt <= claim.claimedAt && now - a.decidedAt < ageLimit,
        );
  ensure(
    record.id === requestId &&
      record.decisionId === decisionId &&
      record.state === "approved" &&
      record.workspaceId === input.workspaceId &&
      record.subjectDigest === input.subjectDigest &&
      canonical(record.policy) === canonical(target.policy) &&
      record.verification.verdictId !== null &&
      quorum &&
      record.createdAt <= record.updatedAt &&
      record.updatedAt <= record.observedAt &&
      record.issuedAt <= claim.claimedAt &&
      claim.claimedAt <= record.observedAt &&
      record.observedAt <= now &&
      now - record.observedAt <= 30000 &&
      now - record.issuedAt < ageLimit &&
      record.expiresAt >= claim.expiresAt &&
      claim.expiresAt > now &&
      claim.expiresAt - claim.claimedAt <= 120000 &&
      canonical(record.claim) === canonical(claim),
    "claim_mismatch",
    "A current OpenApproval claim for the exact operation is required.",
    403,
  );
}
