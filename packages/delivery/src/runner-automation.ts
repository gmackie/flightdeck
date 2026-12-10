import { requireCondition as ensure } from "./errors.ts";
import { digest } from "./hash.ts";
import { validDigest, validId } from "./plan.ts";
import type { TrustedGateResult, TrustedVerifyEvidence } from "./release-automation.ts";
import type { RunnerBudget } from "./runner-fleet.ts";

/**
 * Verify + OpenApproval automation for privileged runner mutations.
 *
 * Not for passive telemetry or immediate fail-safe denial of new work.
 * A quarantined host stays unavailable even while policy services are down.
 * No native runner effects are performed by this module itself.
 */
export type RunnerGovernedAction =
  | "enroll"
  | "activate"
  | "reserve"
  | "drain"
  | "reboot"
  | "patch"
  | "resize"
  | "cleanup"
  | "retire";

export type RunnerActionSubject = {
  schemaVersion: 1;
  workspaceId: string;
  operationId: string;
  runnerId: string;
  generation: number;
  fleetRevision: number;
  action: RunnerGovernedAction;
  runnerIdentityDigest: string;
  capabilityDigest: string;
  evidenceSnapshotDigest: string;
  resourceBudget: RunnerBudget;
  targetRevision: string;
};

export type RunnerActionGate = {
  subject: RunnerActionSubject;
  verdictId: string;
  verifyPolicyRevision: string;
  requiredChecks: string[];
  approvalPolicyRevision: string;
  approvalGateId: string;
  requesterId: string;
  beneficiaryId: string;
  maxProofAgeMs: number;
};

export type RunnerGateIntent = {
  schema: "openapproval.gate-intent.v1";
  tenantId: string;
  serviceId: "runway";
  action: string;
  operationId: string;
  idempotencyKey: string;
  intentRevision: 1;
  requesterId: string;
  beneficiaryId: string;
  gateId: string;
  policyRevision: string;
  scope: {
    runnerId: string;
    generation: number;
    fleetRevision: number;
    subjectDigest: string;
    action: RunnerGovernedAction;
    targetRevision: string;
  };
  payload: {
    verdictId: string;
    verificationPolicy: string;
    requiredChecks: string[];
    evidenceSnapshotDigest: string;
    capabilityDigest: string;
    runnerIdentityDigest: string;
    resourceBudget: RunnerBudget;
  };
};

export type RunnerActionObservation = {
  operationId: string;
  subjectDigest: string;
  runnerId: string;
  generation: number;
  stateRevision: number;
  outcome: "applied";
  evidenceDigest: string;
};

export interface RunnerActionAuthority {
  now(): number;
  verify: {
    getTrustedVerdict(
      id: string,
      workspaceId: string,
      subjectDigest: string,
    ): Promise<TrustedVerifyEvidence>;
  };
  approval: {
    ensure(intent: RunnerGateIntent): Promise<TrustedGateResult>;
    claim(
      intent: RunnerGateIntent,
      approvalId: string,
      revision: number,
    ): Promise<TrustedGateResult>;
    observe(
      intent: RunnerGateIntent,
      approvalId: string,
      claimId: string,
      evidence: RunnerActionObservation,
    ): Promise<TrustedGateResult>;
    uncertain(
      intent: RunnerGateIntent,
      approvalId: string,
      claimId: string,
    ): Promise<TrustedGateResult>;
  };
  executor: {
    executeOnce(
      subject: RunnerActionSubject,
      subjectDigest: string,
      claim: TrustedGateResult,
    ): Promise<{ providerOperationId: string }>;
    readback(
      subject: RunnerActionSubject,
      subjectDigest: string,
      providerOperationId: string,
    ): Promise<RunnerActionObservation | null>;
  };
}

export type RunnerActionResult =
  | { status: "pending"; approvalId: string; approvalUrl: string }
  | { status: "blocked"; reason: string }
  | { status: "reconcile"; operationId: string; claimId: string | null }
  | { status: "applied"; operationId: string; evidenceDigest: string };

function validateInput(req: RunnerActionGate): void {
  const s = req.subject;
  ensure(
    s &&
      s.schemaVersion === 1 &&
      [s.workspaceId, s.operationId, s.runnerId].every(validId) &&
      [
        "enroll",
        "activate",
        "reserve",
        "drain",
        "reboot",
        "patch",
        "resize",
        "cleanup",
        "retire",
      ].includes(s.action) &&
      Number.isSafeInteger(s.generation) &&
      s.generation > 0 &&
      Number.isSafeInteger(s.fleetRevision) &&
      s.fleetRevision >= 0 &&
      [
        s.runnerIdentityDigest,
        s.capabilityDigest,
        s.evidenceSnapshotDigest,
        s.targetRevision,
      ].every(validDigest) &&
      s.resourceBudget &&
      Number.isSafeInteger(s.resourceBudget.cpuMillicores) &&
      s.resourceBudget.cpuMillicores >= 0 &&
      s.resourceBudget.cpuMillicores <= 10_000_000 &&
      Number.isSafeInteger(s.resourceBudget.memoryMiB) &&
      s.resourceBudget.memoryMiB >= 0 &&
      s.resourceBudget.memoryMiB <= 1_000_000_000 &&
      Number.isSafeInteger(s.resourceBudget.scratchMiB) &&
      s.resourceBudget.scratchMiB >= 0 &&
      s.resourceBudget.scratchMiB <= 1_000_000_000 &&
      [
        req.verdictId,
        req.approvalGateId,
        req.requesterId,
        req.beneficiaryId,
        req.approvalPolicyRevision,
      ].every(validId) &&
      validDigest(req.verifyPolicyRevision) &&
      Number.isSafeInteger(req.maxProofAgeMs) &&
      req.maxProofAgeMs >= 1000 &&
      req.maxProofAgeMs <= 86_400_000 &&
      Array.isArray(req.requiredChecks) &&
      req.requiredChecks.length > 0 &&
      req.requiredChecks.length <= 32 &&
      req.requiredChecks.every(validId) &&
      new Set(req.requiredChecks).size === req.requiredChecks.length,
    "invalid_runner_gate",
    "Runner automation needs a pinned action, current generation, capacity budget and exact policies.",
    400,
  );
}

export async function runnerGateIntent(req: RunnerActionGate): Promise<{
  subjectDigest: string;
  intentDigest: string;
  intent: RunnerGateIntent;
}> {
  validateInput(req);
  const s = req.subject;
  const subjectDigest = await digest(s);
  const intent: RunnerGateIntent = {
    schema: "openapproval.gate-intent.v1",
    tenantId: s.workspaceId,
    serviceId: "runway",
    action: `runway.runner.${s.action}`,
    operationId: s.operationId,
    idempotencyKey: s.operationId,
    intentRevision: 1,
    requesterId: req.requesterId,
    beneficiaryId: req.beneficiaryId,
    gateId: req.approvalGateId,
    policyRevision: req.approvalPolicyRevision,
    scope: {
      runnerId: s.runnerId,
      generation: s.generation,
      fleetRevision: s.fleetRevision,
      subjectDigest,
      action: s.action,
      targetRevision: s.targetRevision,
    },
    payload: {
      verdictId: req.verdictId,
      verificationPolicy: req.verifyPolicyRevision,
      requiredChecks: [...req.requiredChecks].sort(),
      evidenceSnapshotDigest: s.evidenceSnapshotDigest,
      capabilityDigest: s.capabilityDigest,
      runnerIdentityDigest: s.runnerIdentityDigest,
      resourceBudget: structuredClone(s.resourceBudget),
    },
  };
  return { subjectDigest, intent, intentDigest: await digest(intent) };
}

function checkVerify(
  req: RunnerActionGate,
  verdict: TrustedVerifyEvidence,
  digestValue: string,
  now: number,
): void {
  ensure(
    verdict &&
      verdict.authority === "verify" &&
      verdict.id === req.verdictId &&
      verdict.workspaceId === req.subject.workspaceId &&
      verdict.subjectDigest === digestValue &&
      verdict.policyRevision === req.verifyPolicyRevision &&
      verdict.status === "pass" &&
      Number.isSafeInteger(verdict.issuedAt) &&
      verdict.issuedAt <= now &&
      now - verdict.issuedAt <= req.maxProofAgeMs &&
      Number.isSafeInteger(verdict.expiresAt) &&
      verdict.expiresAt > now &&
      Array.isArray(verdict.checks) &&
      new Set(verdict.checks.map((x) => x.id)).size === verdict.checks.length,
    "runner_not_verified",
    "A current trusted Verify verdict for this runner action is required.",
    409,
  );
  for (const needed of req.requiredChecks) {
    const check = verdict.checks.find((row) => row.id === needed);
    ensure(
      check?.status === "pass" && validDigest(check.evidenceDigest),
      "runner_check_missing",
      "Runner automation requires each pinned, passing check.",
      409,
    );
  }
}

const acceptedGateCodes: Record<string, string> = {
  ready: "APPROVAL_READY",
  pending: "APPROVAL_PENDING",
  claimed: "EXECUTION_CLAIMED",
  uncertain: "EXECUTION_UNCERTAIN",
  observed: "EXECUTION_OBSERVED",
  denied: "APPROVAL_DENIED",
  expired: "APPROVAL_EXPIRED",
  cancelled: "APPROVAL_CANCELLED",
  unavailable: "GATE_UNAVAILABLE",
  conflict: "IDEMPOTENCY_CONFLICT",
  activation_required: "EMERGENCY_ACTIVATION_REQUIRED",
};

function checkApproval(req: RunnerActionGate, gate: TrustedGateResult, intentDigest: string): void {
  ensure(
    gate &&
      gate.operationId === req.subject.operationId &&
      gate.intentDigest === intentDigest &&
      gate.policyRevision === req.approvalPolicyRevision &&
      gate.intentRevision === 1 &&
      validId(gate.approvalId) &&
      Number.isSafeInteger(gate.revision) &&
      gate.revision > 0 &&
      typeof gate.dispatchAllowed === "boolean" &&
      (gate.code === acceptedGateCodes[gate.kind] ||
        (gate.kind === "cancelled" && gate.code === "APPROVAL_REVOKED") ||
        (gate.kind === "unavailable" && gate.code === "APPROVAL_INVALIDATED")) &&
      typeof gate.approvalUrl === "string" &&
      gate.approvalUrl.startsWith("https://"),
    "runner_policy_binding_mismatch",
    "OpenApproval returned a different runner action or policy binding.",
    502,
  );
  if (gate.kind === "claimed")
    ensure(
      validId(gate.claimId),
      "runner_claim_id_missing",
      "Claimed operations must identify their original claim.",
      502,
    );
  if (gate.dispatchAllowed)
    ensure(
      gate.kind === "claimed" && validId(gate.claimId),
      "runner_unclaimed_mutation",
      "Only a valid one-use OpenApproval claim can enable an action.",
      502,
    );
}

export async function runGovernedRunnerAction(
  req: RunnerActionGate,
  ports: RunnerActionAuthority,
): Promise<RunnerActionResult> {
  const { subjectDigest, intent, intentDigest } = await runnerGateIntent(req);
  const proof = await ports.verify.getTrustedVerdict(
    req.verdictId,
    req.subject.workspaceId,
    subjectDigest,
  );
  checkVerify(req, proof, subjectDigest, ports.now());
  const decision = await ports.approval.ensure(intent);
  checkApproval(req, decision, intentDigest);
  ensure(
    !decision.dispatchAllowed,
    "runner_unclaimed_mutation",
    "OpenApproval ensure is not an execution permit.",
    502,
  );
  if (decision.kind === "pending")
    return {
      status: "pending",
      approvalId: decision.approvalId,
      approvalUrl: decision.approvalUrl,
    };
  if (
    ["denied", "unavailable", "cancelled", "expired", "conflict", "activation_required"].includes(
      decision.kind,
    )
  )
    return { status: "blocked", reason: decision.code };
  if (["claimed", "uncertain", "observed"].includes(decision.kind))
    return {
      status: "reconcile",
      operationId: req.subject.operationId,
      claimId: decision.claimId ?? null,
    };
  ensure(decision.kind === "ready", "runner_policy_unavailable", "Runner gate is not ready.", 503);
  const claim = await ports.approval.claim(intent, decision.approvalId, decision.revision);
  checkApproval(req, claim, intentDigest);
  if (claim.kind !== "claimed" || !claim.dispatchAllowed)
    return {
      status: "reconcile",
      operationId: req.subject.operationId,
      claimId: claim.claimId ?? null,
    };
  try {
    const fresh = await ports.verify.getTrustedVerdict(
      req.verdictId,
      req.subject.workspaceId,
      subjectDigest,
    );
    checkVerify(req, fresh, subjectDigest, ports.now());
    const submitted = await ports.executor.executeOnce(req.subject, subjectDigest, claim);
    ensure(
      submitted && validId(submitted.providerOperationId),
      "runner_provider_identity_missing",
      "The runner executor must persist its native operation reference.",
      502,
    );
    const observed = await ports.executor.readback(
      req.subject,
      subjectDigest,
      submitted.providerOperationId,
    );
    ensure(
      observed &&
        observed.outcome === "applied" &&
        observed.operationId === req.subject.operationId &&
        observed.subjectDigest === subjectDigest &&
        observed.runnerId === req.subject.runnerId &&
        observed.generation === req.subject.generation &&
        observed.stateRevision >= req.subject.fleetRevision &&
        validDigest(observed.evidenceDigest),
      "runner_readback_missing",
      "Independent runner actuation evidence has not been established.",
      503,
    );
    const final = await ports.approval.observe(intent, claim.approvalId, claim.claimId!, observed);
    checkApproval(req, final, intentDigest);
    ensure(
      final.kind === "observed" && !final.dispatchAllowed,
      "runner_observation_unconfirmed",
      "OpenApproval did not retain a trustworthy action observation.",
      503,
    );
    return {
      status: "applied",
      operationId: req.subject.operationId,
      evidenceDigest: observed.evidenceDigest,
    };
  } catch {
    try {
      await ports.approval.uncertain(intent, claim.approvalId, claim.claimId!);
    } catch {
      // A lost uncertainty response is not permission to repeat a native effect.
    }
    return {
      status: "reconcile",
      operationId: req.subject.operationId,
      claimId: claim.claimId ?? null,
    };
  }
}
