import { requireCondition as ensure } from "./errors.ts";
import { digest } from "./hash.ts";
import type {
  Artifact,
  FlightInputs,
  FlightPlan,
  ObjectRef,
  PlanInput,
  Principal,
} from "./types.ts";

const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,255}$/;
const hashPattern = /^sha256:[a-f0-9]{64}$/;
const revisionPattern = /^[a-f0-9]{40,64}$/;
export function validId(value: unknown): value is string {
  return typeof value === "string" && idPattern.test(value);
}
export function validDigest(value: unknown): value is string {
  return typeof value === "string" && hashPattern.test(value);
}
export function validatePrincipal(actor: Principal): void {
  ensure(
    actor &&
      typeof actor.issuer === "string" &&
      actor.issuer.length <= 512 &&
      typeof actor.subject === "string" &&
      actor.subject.length > 0 &&
      actor.subject.length <= 255,
    "invalid_actor",
    "An issuer and subject are required.",
    400,
  );
  let issuer: URL;
  try {
    issuer = new URL(actor.issuer);
  } catch {
    ensure(false, "invalid_actor", "Issuer must be a URL.", 400);
  }
  ensure(
    issuer!.protocol === "https:" && !issuer!.username && !issuer!.password,
    "invalid_actor",
    "Issuer must use HTTPS without embedded credentials.",
    400,
  );
}
export function validateReference(ref: ObjectRef, workspaceId: string): void {
  ensure(
    ref &&
      ref.workspaceId === workspaceId &&
      validId(ref.authority) &&
      validId(ref.kind) &&
      validId(ref.id) &&
      typeof ref.revision === "string" &&
      ref.revision.length > 0 &&
      ref.revision.length <= 256,
    "invalid_reference",
    "An exact in-workspace object reference is required.",
    400,
  );
}
export function validateArtifact(artifact: Artifact, workspaceId: string): void {
  ensure(
    artifact &&
      validDigest(artifact.digest) &&
      validDigest(artifact.buildRecipeDigest) &&
      validDigest(artifact.sourceTreeDigest),
    "invalid_artifact",
    "Artifacts require immutable digests.",
    400,
  );
  validateReference(artifact.manifestRef, workspaceId);
}
export function validateInputs(inputs: FlightInputs, workspaceId: string): void {
  ensure(inputs && inputs.candidate, "invalid_inputs", "Pinned source inputs are required.", 400);
  validateReference(inputs.specification, workspaceId);
  ensure(
    inputs.specification.authority === "kanbanger",
    "invalid_specification",
    "Specifications must retain Kanbanger authority.",
    400,
  );
  ensure(
    validId(inputs.candidate.repositoryId) &&
      revisionPattern.test(inputs.candidate.baseRevision) &&
      revisionPattern.test(inputs.candidate.headRevision) &&
      validDigest(inputs.candidate.treeDigest) &&
      validDigest(inputs.configurationDigest),
    "invalid_inputs",
    "Source revisions, tree and configuration digests must be pinned.",
    400,
  );
  if (inputs.artifact) {
    validateArtifact(inputs.artifact, workspaceId);
    ensure(
      inputs.artifact.sourceTreeDigest === inputs.candidate.treeDigest,
      "artifact_source_mismatch",
      "The artifact must come from the pinned source tree.",
      400,
    );
  }
}

export async function publishPlan(input: PlanInput): Promise<FlightPlan> {
  ensure(
    input &&
      validId(input.workspaceId) &&
      validId(input.id) &&
      typeof input.name === "string" &&
      input.name.trim().length > 0 &&
      input.name.length <= 160,
    "invalid_plan",
    "A named, scoped plan is required.",
    400,
  );
  ensure(
    Array.isArray(input.legs) && input.legs.length > 0 && input.legs.length <= 64,
    "invalid_plan",
    "A plan must contain between 1 and 64 legs.",
    400,
  );
  ensure(
    Number.isInteger(input.maxConcurrentLegs) &&
      input.maxConcurrentLegs > 0 &&
      input.maxConcurrentLegs <= 16,
    "invalid_concurrency",
    "Leg concurrency must be between 1 and 16.",
    400,
  );
  const legs = new Map(input.legs.map((leg) => [leg.id, leg]));
  ensure(legs.size === input.legs.length, "duplicate_leg", "Leg identifiers must be unique.", 400);
  ensure(
    input.legs.filter((leg) => leg.kind === "build").length <= 1,
    "unsupported_artifact_graph",
    "This delivery slice supports one artifact-producing build leg per flight.",
    400,
  );
  for (const leg of input.legs) {
    ensure(
      validId(leg.id) &&
        typeof leg.name === "string" &&
        leg.name.trim().length > 0 &&
        leg.name.length <= 160,
      "invalid_leg",
      "Every leg must have an identifier and name.",
      400,
    );
    ensure(
      ["source", "build", "release", "preview", "verify", "deploy", "observe", "publish"].includes(
        leg.kind,
      ),
      "invalid_leg_kind",
      "Unsupported leg kind.",
      400,
    );
    ensure(
      leg.adapter &&
        validId(leg.adapter.id) &&
        typeof leg.adapter.revision === "string" &&
        leg.adapter.revision.length > 0 &&
        leg.adapter.revision.length <= 256,
      "invalid_adapter",
      "Every adapter must be pinned to a revision.",
      400,
    );
    ensure(
      Array.isArray(leg.dependsOn) &&
        new Set(leg.dependsOn).size === leg.dependsOn.length &&
        leg.dependsOn.every((id) => id !== leg.id && legs.has(id)),
      "invalid_dependency",
      "Dependencies must identify distinct other legs in the plan.",
      400,
    );
    ensure(
      Array.isArray(leg.requiredChecks) &&
        new Set(leg.requiredChecks).size === leg.requiredChecks.length &&
        leg.requiredChecks.every(validId),
      "invalid_checks",
      "Required check IDs must be distinct.",
      400,
    );
    ensure(
      Number.isInteger(leg.maxAttempts) && leg.maxAttempts >= 1 && leg.maxAttempts <= 10,
      "invalid_attempt_limit",
      "Attempts must be bounded between 1 and 10.",
      400,
    );
    const policy = leg.clearance;
    ensure(
      policy &&
        ["auto", "manual"].includes(policy.mode) &&
        validId(policy.policyRevision) &&
        Number.isInteger(policy.requiredApprovals) &&
        policy.requiredApprovals >= 0 &&
        policy.requiredApprovals <= 5 &&
        Number.isInteger(policy.maxAgeSeconds) &&
        policy.maxAgeSeconds >= 10 &&
        policy.maxAgeSeconds <= 86400,
      "invalid_clearance_policy",
      "Clearance policy must have a revision, bounded expiry and review count.",
      400,
    );
    ensure(
      policy.mode === "manual" ? policy.requiredApprovals >= 1 : policy.requiredApprovals === 0,
      "invalid_review_rule",
      "Manual mode needs reviewers; auto mode has no human-review requirement.",
      400,
    );
    if (leg.requiredChecks.length > 0)
      ensure(
        validDigest(policy.policyRevision),
        "verification_policy_required",
        "A leg with required checks must bind the exact published Verify policy digest.",
        400,
      );
    if (["deploy", "preview", "observe"].includes(leg.kind))
      ensure(
        validId(leg.environmentId),
        "missing_environment",
        "Environment legs require an exact environment ID.",
        400,
      );
    if (["deploy", "publish"].includes(leg.kind))
      ensure(
        leg.requiredChecks.length > 0,
        "unguarded_effect",
        "Deploy and publish legs need explicit verification checks.",
        400,
      );
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function visit(id: string): void {
    ensure(!visiting.has(id), "cyclic_plan", "Flight plans must be acyclic.", 400);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of legs.get(id)!.dependsOn) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  }
  for (const leg of input.legs) visit(leg.id);
  const normalized = structuredClone(input);
  normalized.name = normalized.name.trim();
  return { ...normalized, revision: await digest(normalized) };
}
