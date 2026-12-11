import { requireCondition as ensure } from "./errors.ts";
import { digest } from "./hash.ts";
import { validDigest, validId } from "./plan.ts";
import type { RegistryDestinationV2, RegistryPublishingAuthV2 } from "./registry-flight-v2.ts";
import {
  validateRegistryAuthentication,
  validateRegistryDestination,
} from "./registry-flight-v2.ts";

/**
 * Trusted-port release automation over Verify and OpenApproval.
 *
 * All ports must authenticate to their own source authorities. This module
 * does not accept client-provided verdicts or approvals as authorization.
 * It never manufactures an approval or repeats a provider effect after an
 * uncertain claim. It is deliberately NOT wired into the v1 delivery bridge.
 */
export type ReleaseTarget =
  | {
      kind: "testflight";
      appId: string;
      appleTeamId: string;
      bundleId: string;
      audience: "internal" | "external";
    }
  | {
      kind: "app-store";
      appId: string;
      appleTeamId: string;
      bundleId: string;
      version: string;
      action: "submit-review" | "release";
    }
  | {
      kind: "google-play";
      packageId: string;
      track: "internal" | "closed" | "open" | "production";
      action: "upload" | "rollout";
    }
  | {
      kind: "registry";
      destination: RegistryDestinationV2;
      authentication: RegistryPublishingAuthV2;
    }
  | {
      kind: "npm";
      packageName: string;
      packageVersion: string;
      registry: "https://registry.npmjs.org";
      distTag: string;
      workflowRef: string;
      workflowDigest: string;
      publisher: "github-actions" | "gitlab-ci";
    };

export type ReleaseSubject = {
  schemaVersion: 2;
  workspaceId: string;
  runId: string;
  legId: string;
  operationId: string;
  planRevision: string;
  sourceTreeDigest: string;
  configurationDigest: string;
  artifactDigest: string;
  environmentEpoch: number;
  target: ReleaseTarget;
};

export type ReleaseGateRequest = {
  subject: ReleaseSubject;
  verdictId: string;
  verifyPolicyRevision: string;
  approvalPolicyRevision: string;
  approvalGateId: string;
  requesterId: string;
  beneficiaryId: string;
  requiredChecks: string[];
  maxProofAgeMs: number;
};

export type TrustedVerifyEvidence = {
  id: string;
  authority: "verify";
  workspaceId: string;
  subjectDigest: string;
  policyRevision: string;
  status: "pass" | "fail" | "unknown";
  checks: {
    id: string;
    status: "pass" | "fail" | "unknown";
    evidenceDigest: string;
  }[];
  issuedAt: number;
  expiresAt: number;
};

export type OpenApprovalIntent = {
  schema: "openapproval.gate-intent.v1";
  tenantId: string;
  serviceId: "runway";
  action: string;
  idempotencyKey: string;
  operationId: string;
  intentRevision: 1;
  requesterId: string;
  beneficiaryId: string;
  gateId: string;
  policyRevision: string;
  scope: {
    workspaceId: string;
    runId: string;
    legId: string;
    planRevision: string;
    subjectDigest: string;
    artifactDigest: string;
    target: ReleaseTarget;
  };
  payload: {
    verdictId: string;
    verifyPolicyRevision: string;
    requiredChecks: string[];
  };
};

export type TrustedGateState =
  | "ready"
  | "pending"
  | "claimed"
  | "uncertain"
  | "observed"
  | "denied"
  | "expired"
  | "cancelled"
  | "unavailable"
  | "conflict"
  | "activation_required";

export type TrustedGateResult = {
  kind: TrustedGateState;
  code: string;
  operationId: string;
  intentDigest: string;
  policyRevision: string;
  intentRevision: number;
  approvalId: string;
  approvalUrl: string;
  revision: number;
  dispatchAllowed: boolean;
  claimId?: string;
};

export type ReleaseObservation = {
  operationId: string;
  subjectDigest: string;
  artifactDigest: string;
  destination: ReleaseTarget["kind"];
  status:
    | "testers-available"
    | "review-submitted"
    | "app-store-available"
    | "google-play-available"
    | "npm-published"
    | "registry-available";
  /** Registry adapter must independently check remote artifact bundle content. */
  publishedDigest?: string;
  providerReference: string;
  observedAt: number;
};

export type ReleaseAutomationPorts = {
  now(): number;
  /** Must resolve current producer trust/revocation and policy revision. */
  verify: {
    getTrustedVerdict(
      verdictId: string,
      workspaceId: string,
      subjectDigest: string,
    ): Promise<TrustedVerifyEvidence>;
  };
  /** Must be a real authenticated OpenApproval authority, never a local fake allow. */
  approval: {
    ensure(intent: OpenApprovalIntent): Promise<TrustedGateResult>;
    claim(
      intent: OpenApprovalIntent,
      approvalId: string,
      revision: number,
    ): Promise<TrustedGateResult>;
    observe(
      intent: OpenApprovalIntent,
      approvalId: string,
      claimId: string,
      observation: ReleaseObservation,
    ): Promise<TrustedGateResult>;
    uncertain(
      intent: OpenApprovalIntent,
      approvalId: string,
      claimId: string,
    ): Promise<TrustedGateResult>;
  };
  /** Must durably deduplicate by operation ID and independently check gate permit. */
  executor: {
    executeOnce(
      subject: ReleaseSubject,
      subjectDigest: string,
      gate: TrustedGateResult,
    ): Promise<{ providerOperationId: string }>;
    readback(
      subject: ReleaseSubject,
      subjectDigest: string,
      providerOperationId: string,
    ): Promise<ReleaseObservation | null>;
  };
};

export type ReleaseAutomationResult =
  | { status: "pending"; approvalId: string; approvalUrl: string }
  | { status: "blocked"; reason: string }
  | { status: "reconcile"; operationId: string; approvalId: string; claimId: string | null }
  | { status: "observed"; operationId: string; providerReference: string };

const gateCodes: Partial<Record<TrustedGateState, string>> = {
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

function textId(value: unknown): value is string {
  return validId(value);
}

function ensureSubject(subject: ReleaseSubject): void {
  ensure(
    subject?.schemaVersion === 2 &&
      [subject.workspaceId, subject.runId, subject.legId, subject.operationId].every(textId) &&
      [
        subject.planRevision,
        subject.sourceTreeDigest,
        subject.configurationDigest,
        subject.artifactDigest,
      ].every(validDigest) &&
      Number.isSafeInteger(subject.environmentEpoch) &&
      subject.environmentEpoch >= 0,
    "invalid_release_subject",
    "Release needs a pinned subject, operation identity and target epoch.",
    400,
  );
  const target = subject.target;
  ensure(
    target && ["testflight", "app-store", "google-play", "npm", "registry"].includes(target.kind),
    "invalid_release_target",
    "A supported, named release target is required.",
    400,
  );
  if (target.kind === "testflight" || target.kind === "app-store") {
    ensure(
      textId(target.appId) && textId(target.appleTeamId) && textId(target.bundleId),
      "invalid_release_target",
      "Apple releases require app, team, and bundle identities.",
      400,
    );
    if (target.kind === "testflight")
      ensure(
        ["internal", "external"].includes(target.audience),
        "invalid_release_target",
        "Invalid TestFlight audience.",
        400,
      );
    else
      ensure(
        textId(target.version) && ["submit-review", "release"].includes(target.action),
        "invalid_release_target",
        "App Store action and version are required.",
        400,
      );
  } else if (target.kind === "google-play") {
    ensure(
      textId(target.packageId) &&
        ["internal", "closed", "open", "production"].includes(target.track) &&
        ["upload", "rollout"].includes(target.action),
      "invalid_release_target",
      "Google Play release track and action are required.",
      400,
    );
  } else if (target.kind === "registry") {
    validateRegistryDestination(target.destination, subject.workspaceId);
    validateRegistryAuthentication(target.authentication, target.destination, subject.workspaceId);
  } else {
    ensure(
      target.registry === "https://registry.npmjs.org" &&
        textId(target.workflowRef) &&
        validDigest(target.workflowDigest) &&
        typeof target.packageName === "string" &&
        target.packageName.length <= 214 &&
        /^(@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|[a-z0-9][a-z0-9._-]*)$/.test(
          target.packageName,
        ) &&
        typeof target.packageVersion === "string" &&
        /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(
          target.packageVersion,
        ) &&
        /^[a-z][a-z0-9._-]{0,63}$/.test(target.distTag) &&
        ["github-actions", "gitlab-ci"].includes(target.publisher),
      "invalid_release_target",
      "npm needs an exact package/version, dist-tag, hosted OIDC workflow and registry.",
      400,
    );
  }
}

function ensureRequest(request: ReleaseGateRequest): void {
  ensureSubject(request.subject);
  ensure(
    [request.verdictId, request.approvalGateId, request.requesterId, request.beneficiaryId].every(
      textId,
    ) &&
      validDigest(request.verifyPolicyRevision) &&
      textId(request.approvalPolicyRevision) &&
      Number.isSafeInteger(request.maxProofAgeMs) &&
      request.maxProofAgeMs > 0 &&
      request.maxProofAgeMs <= 86400000 &&
      Array.isArray(request.requiredChecks) &&
      request.requiredChecks.length > 0 &&
      request.requiredChecks.length <= 32 &&
      request.requiredChecks.every(textId) &&
      request.requiredChecks.length === new Set(request.requiredChecks).size,
    "invalid_release_policy",
    "Release requires exact Verify and OpenApproval policy references and required checks.",
    400,
  );
}

function verifyEvidence(
  evidence: TrustedVerifyEvidence,
  request: ReleaseGateRequest,
  subjectDigest: string,
  now: number,
): void {
  ensure(
    evidence &&
      evidence.authority === "verify" &&
      evidence.id === request.verdictId &&
      evidence.workspaceId === request.subject.workspaceId &&
      evidence.subjectDigest === subjectDigest &&
      evidence.policyRevision === request.verifyPolicyRevision &&
      evidence.status === "pass" &&
      Number.isSafeInteger(evidence.issuedAt) &&
      Number.isSafeInteger(evidence.expiresAt) &&
      evidence.issuedAt <= now &&
      now - evidence.issuedAt <= request.maxProofAgeMs &&
      evidence.expiresAt > now &&
      Array.isArray(evidence.checks) &&
      evidence.checks.length <= 128,
    "unqualified_release_evidence",
    "A fresh trusted Verify verdict for the exact release binding is required.",
    409,
  );
  ensure(
    evidence.checks.length === new Set(evidence.checks.map((check) => check.id)).size,
    "unqualified_release_evidence",
    "Duplicate check identity in Verify evidence.",
    409,
  );
  for (const checkId of request.requiredChecks) {
    const check = evidence.checks.find((value) => value.id === checkId);
    ensure(
      check?.status === "pass" && validDigest(check.evidenceDigest),
      "missing_release_check",
      "Every required Verify check needs an immutable passing evidence digest.",
      409,
    );
  }
}

function actionFor(target: ReleaseTarget): string {
  switch (target.kind) {
    case "testflight":
      return "runway.release.testflight";
    case "app-store":
      return target.action === "submit-review"
        ? "runway.release.app-store.submit"
        : "runway.release.app-store.publish";
    case "google-play":
      return "runway.release.google-play";
    case "npm":
      return "runway.release.npm.publish";
    case "registry":
      return "runway.release.registry." + target.destination.family;
  }
}

export async function releaseIntent(
  request: ReleaseGateRequest,
): Promise<{ subjectDigest: string; intent: OpenApprovalIntent; intentDigest: string }> {
  ensureRequest(request);
  const subjectDigest = await digest(request.subject);
  const intent: OpenApprovalIntent = {
    schema: "openapproval.gate-intent.v1",
    tenantId: request.subject.workspaceId,
    serviceId: "runway",
    action: actionFor(request.subject.target),
    idempotencyKey: request.subject.operationId,
    operationId: request.subject.operationId,
    intentRevision: 1,
    requesterId: request.requesterId,
    beneficiaryId: request.beneficiaryId,
    gateId: request.approvalGateId,
    policyRevision: request.approvalPolicyRevision,
    scope: {
      workspaceId: request.subject.workspaceId,
      runId: request.subject.runId,
      legId: request.subject.legId,
      planRevision: request.subject.planRevision,
      subjectDigest,
      artifactDigest: request.subject.artifactDigest,
      target: structuredClone(request.subject.target),
    },
    payload: {
      verdictId: request.verdictId,
      verifyPolicyRevision: request.verifyPolicyRevision,
      requiredChecks: [...request.requiredChecks].sort(),
    },
  };
  return { subjectDigest, intent, intentDigest: await digest(intent) };
}

function checkGate(
  result: TrustedGateResult,
  request: ReleaseGateRequest,
  intentDigest: string,
  stage: "ensure" | "claim" | "observe",
): void {
  ensure(
    result &&
      result.operationId === request.subject.operationId &&
      result.intentDigest === intentDigest &&
      result.policyRevision === request.approvalPolicyRevision &&
      result.intentRevision === 1 &&
      textId(result.approvalId) &&
      Number.isSafeInteger(result.revision) &&
      result.revision >= 1 &&
      typeof result.dispatchAllowed === "boolean" &&
      (result.code === gateCodes[result.kind] ||
        (result.kind === "cancelled" && result.code === "APPROVAL_REVOKED") ||
        (result.kind === "unavailable" && result.code === "APPROVAL_INVALIDATED")) &&
      (result.dispatchAllowed === false || (stage === "claim" && result.kind === "claimed")),
    "invalid_openapproval_result",
    "OpenApproval returned a decision for different policy, scope, operation or state.",
    502,
  );
  if (result.kind === "claimed") {
    ensure(
      textId(result.claimId) &&
        typeof result.approvalUrl === "string" &&
        result.approvalUrl.startsWith("https://"),
      "invalid_openapproval_claim",
      "Only a fresh exact OpenApproval claim can authorize a single dispatch.",
      502,
    );
  } else {
    ensure(
      result.dispatchAllowed === false,
      "unexpected_dispatch_permission",
      "Only claim may authorize a provider effect.",
      502,
    );
  }
}

function checkObservation(
  observation: ReleaseObservation | null,
  subject: ReleaseSubject,
  subjectDigest: string,
  now: number,
): observation is ReleaseObservation {
  if (!observation) return false;
  const expected =
    subject.target.kind === "testflight"
      ? "testers-available"
      : subject.target.kind === "app-store"
        ? subject.target.action === "submit-review"
          ? "review-submitted"
          : "app-store-available"
        : subject.target.kind === "npm"
          ? "npm-published"
          : subject.target.kind === "registry"
            ? "registry-available"
            : "google-play-available";
  return (
    observation.operationId === subject.operationId &&
    observation.subjectDigest === subjectDigest &&
    observation.artifactDigest === subject.artifactDigest &&
    (subject.target.kind !== "registry" ||
      observation.publishedDigest === subject.artifactDigest) &&
    observation.destination === subject.target.kind &&
    observation.status === expected &&
    textId(observation.providerReference) &&
    Number.isSafeInteger(observation.observedAt) &&
    observation.observedAt <= now
  );
}

/**
 * Executes only after trusted Verify evidence and an OpenApproval one-use claim.
 * The external executor must verify permit, artifact, target identity, and
 * environment epoch again at the effect boundary, and persist operation ID
 * before network I/O. A claimed operation that becomes uncertain is NEVER
 * automatically dispatched again. Reconcile with provider readback instead.
 */
export async function runAutomatedRelease(
  request: ReleaseGateRequest,
  ports: ReleaseAutomationPorts,
): Promise<ReleaseAutomationResult> {
  const { subjectDigest, intent, intentDigest } = await releaseIntent(request);
  const evidence = await ports.verify.getTrustedVerdict(
    request.verdictId,
    request.subject.workspaceId,
    subjectDigest,
  );
  verifyEvidence(evidence, request, subjectDigest, ports.now());
  const ready = await ports.approval.ensure(intent);
  checkGate(ready, request, intentDigest, "ensure");
  if (ready.kind === "pending")
    return { status: "pending", approvalId: ready.approvalId, approvalUrl: ready.approvalUrl };
  if (
    ready.kind === "denied" ||
    ready.kind === "expired" ||
    ready.kind === "cancelled" ||
    ready.kind === "unavailable" ||
    ready.kind === "conflict" ||
    ready.kind === "activation_required"
  )
    return { status: "blocked", reason: ready.code };
  if (ready.kind === "claimed" || ready.kind === "uncertain" || ready.kind === "observed")
    return {
      status: "reconcile",
      operationId: request.subject.operationId,
      approvalId: ready.approvalId,
      claimId: ready.claimId ?? null,
    };
  ensure(
    ready.kind === "ready",
    "invalid_openapproval_state",
    "OpenApproval did not grant a claimable decision.",
    502,
  );
  const claim = await ports.approval.claim(intent, ready.approvalId, ready.revision);
  checkGate(claim, request, intentDigest, "claim");
  if (claim.kind !== "claimed" || !claim.dispatchAllowed)
    return {
      status: "reconcile",
      operationId: request.subject.operationId,
      approvalId: claim.approvalId,
      claimId: claim.claimId ?? null,
    };
  try {
    // The grant can go stale while waiting for the claim. Recheck it before I/O.
    const latest = await ports.verify.getTrustedVerdict(
      request.verdictId,
      request.subject.workspaceId,
      subjectDigest,
    );
    verifyEvidence(latest, request, subjectDigest, ports.now());
    const result = await ports.executor.executeOnce(request.subject, subjectDigest, claim);
    ensure(
      result && textId(result.providerOperationId),
      "unverified_provider_operation",
      "Provider did not return a stable operation ID.",
      502,
    );
    const observation = await ports.executor.readback(
      request.subject,
      subjectDigest,
      result.providerOperationId,
    );
    ensure(
      checkObservation(observation, request.subject, subjectDigest, ports.now()),
      "release_observation_required",
      "Provider readback has not established actual destination availability or submission.",
      503,
    );
    const completed = await ports.approval.observe(
      intent,
      claim.approvalId,
      claim.claimId!,
      observation,
    );
    checkGate(completed, request, intentDigest, "observe");
    ensure(
      completed.kind === "observed",
      "release_observation_unconfirmed",
      "OpenApproval did not persist the observed provider result.",
      503,
    );
    return {
      status: "observed",
      operationId: request.subject.operationId,
      providerReference: observation.providerReference,
    };
  } catch {
    // At this point the OpenApproval claim may have been consumed. Do not
    // redispatch: evidence revocation, response loss, or readback failure all
    // require reconciliation of the original operation and recorded claim.
    try {
      await ports.approval.uncertain(intent, claim.approvalId, claim.claimId!);
    } catch {
      // Preserve the claim and operation identity for later readback.
    }
    return {
      status: "reconcile",
      operationId: request.subject.operationId,
      approvalId: claim.approvalId,
      claimId: claim.claimId ?? null,
    };
  }
}
