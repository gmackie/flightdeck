import { requireCondition as ensure } from "./errors.ts";
import { canonical, digest } from "./hash.ts";
import { assertOpenApprovalDecision } from "./openapproval.ts";
import {
  publishPlan,
  validateArtifact,
  validateInputs,
  validatePrincipal,
  validId,
} from "./plan.ts";
import type {
  AuthorizationReceipt,
  ClearanceSubject,
  CommandResult,
  EnvironmentObservation,
  FlightCommand,
  FlightInputs,
  FlightLeg,
  FlightPlan,
  FlightRun,
  GrantProofs,
  LegAttempt,
  LegDefinition,
  Principal,
} from "./types.ts";

const emptyAttempt = (attempt: number): LegAttempt => ({
  attempt,
  status: "waiting",
  operationId: null,
  startedAt: null,
  finishedAt: null,
  clearance: null,
  clearanceHistory: [],
  receipt: null,
});
const principalKey = (actor: Principal): string => canonical(actor);
const terminal = (run: FlightRun): boolean =>
  run.status === "succeeded" || run.status === "cancelled";
const definition = (run: FlightRun, legId: string): LegDefinition => {
  const value = run.plan.legs.find((leg) => leg.id === legId);
  ensure(value, "leg_not_found", "No such leg exists in this pinned plan.", 404);
  return value;
};
const getLeg = (run: FlightRun, legId: string): FlightLeg => {
  const value = run.legs.find((leg) => leg.id === legId);
  ensure(value, "leg_not_found", "No such leg exists in this flight.", 404);
  return value;
};
function validTime(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}
function assertFresh(issuedAt: number, expiresAt: number, now: number, maxAgeMs: number): void {
  ensure(
    validTime(issuedAt) &&
      validTime(expiresAt) &&
      issuedAt <= now &&
      expiresAt > now &&
      expiresAt > issuedAt &&
      now - issuedAt <= maxAgeMs,
    "stale_proof",
    "A proof is expired, future-dated or older than policy allows.",
  );
}

export async function startFlight(
  plan: FlightPlan,
  input: { id: string; inputs: FlightInputs; actor: Principal; now: number },
): Promise<FlightRun> {
  ensure(
    validId(input.id) && validTime(input.now),
    "invalid_flight",
    "Flight identity and time are required.",
    400,
  );
  const { revision: claimed, ...raw } = plan;
  const validated = await publishPlan(raw);
  ensure(
    claimed === validated.revision,
    "plan_revision_mismatch",
    "Published plan content no longer matches its revision.",
  );
  validatePrincipal(input.actor);
  validateInputs(input.inputs, plan.workspaceId);
  const run: FlightRun = {
    id: input.id,
    workspaceId: plan.workspaceId,
    version: 1,
    status: "running",
    plan: validated,
    inputs: structuredClone(input.inputs),
    initiatedBy: structuredClone(input.actor),
    createdAt: input.now,
    updatedAt: input.now,
    legs: plan.legs.map((leg) => ({ id: leg.id, current: emptyAttempt(1), history: [] })),
    events: [],
  };
  run.events.push({
    id: `${run.id}:created`,
    schemaVersion: 1,
    sequence: 1,
    workspaceId: run.workspaceId,
    runId: run.id,
    aggregateVersion: 1,
    type: "flight.started",
    occurredAt: input.now,
    actor: structuredClone(input.actor),
    legId: null,
    references: [plan.revision],
  });
  return run;
}

export async function clearanceSubject(
  run: FlightRun,
  legId: string,
  environment: EnvironmentObservation | null,
): Promise<{ subject: ClearanceSubject; subjectDigest: string }> {
  const leg = getLeg(run, legId);
  const spec = definition(run, legId);
  ensure(!terminal(run), "terminal_flight", "This flight cannot dispatch more work.");
  const predecessors = spec.dependsOn.map((id) => {
    const current = getLeg(run, id).current;
    ensure(
      current.status === "succeeded" && current.receipt?.status === "succeeded",
      "dependency_not_complete",
      "Every predecessor needs an observed successful receipt.",
    );
    return { legId: id, attempt: current.attempt, receiptDigest: current.receipt.digest };
  });
  if (spec.environmentId)
    ensure(
      environment &&
        environment.id === spec.environmentId &&
        Number.isSafeInteger(environment.epoch) &&
        environment.epoch >= 0,
      "environment_mismatch",
      "Current environment identity and fencing epoch are required.",
    );
  else
    ensure(environment === null, "unexpected_environment", "This leg has no environment target.");
  if (["release", "deploy", "publish"].includes(spec.kind))
    ensure(
      run.inputs.artifact,
      "artifact_missing",
      "This leg requires a registered immutable artifact.",
    );
  const subject: ClearanceSubject = {
    schemaVersion: 1,
    workspaceId: run.workspaceId,
    runId: run.id,
    plan: { id: run.plan.id, revision: run.plan.revision },
    leg: {
      id: legId,
      attempt: leg.current.attempt,
      kind: spec.kind,
      adapter: structuredClone(spec.adapter),
    },
    specification: structuredClone(run.inputs.specification),
    candidate: structuredClone(run.inputs.candidate),
    artifact: structuredClone(run.inputs.artifact),
    configurationDigest: run.inputs.configurationDigest,
    environment: environment ? structuredClone(environment) : null,
    predecessors: predecessors.sort((a, b) => (a.legId < b.legId ? -1 : a.legId > b.legId ? 1 : 0)),
    policy: structuredClone(spec.clearance),
    requiredChecks: [...spec.requiredChecks].sort(),
  };
  return { subject, subjectDigest: await digest(subject) };
}

async function checkProofs(
  run: FlightRun,
  spec: LegDefinition,
  subjectDigest: string,
  proofs: GrantProofs,
  now: number,
): Promise<number> {
  let expiry = now + spec.clearance.maxAgeSeconds * 1000;
  if (spec.requiredChecks.length > 0) {
    const verdict = proofs.verdict;
    ensure(
      verdict &&
        verdict.authority === "verify" &&
        verdict.workspaceId === run.workspaceId &&
        verdict.subjectDigest === subjectDigest &&
        verdict.status === "pass",
      "verification_required",
      "A passing Verify verdict for this exact binding is required.",
    );
    ensure(
      validId(verdict.id) &&
        new Set(verdict.checks.map((check) => check.id)).size === verdict.checks.length,
      "invalid_verdict",
      "Verify result contains invalid or duplicate check identities.",
    );
    assertFresh(verdict.issuedAt, verdict.expiresAt, now, spec.clearance.maxAgeSeconds * 1000);
    for (const checkId of spec.requiredChecks) {
      const check = verdict.checks.find((check) => check.id === checkId);
      ensure(
        check &&
          check.status === "pass" &&
          check.evidenceRef.workspaceId === run.workspaceId &&
          check.evidenceRef.authority === "verify" &&
          check.evidenceRef.revision,
        "required_check_missing",
        `Required check ${checkId} lacks passing, revisioned evidence.`,
      );
    }
    expiry = Math.min(
      expiry,
      verdict.expiresAt,
      verdict.issuedAt + spec.clearance.maxAgeSeconds * 1000,
    );
  }
  if (proofs.openApproval) {
    const { subject } = await clearanceSubject(run, spec.id, proofs.environment);
    expiry = Math.min(
      expiry,
      await assertOpenApprovalDecision(
        proofs.openApproval,
        {
          actor: run.initiatedBy,
          initiatedBy: run.initiatedBy,
          subject,
          subjectDigest,
          verdict: proofs.verdict,
        },
        now,
      ),
    );
    ensure(
      proofs.approvals.length === 0,
      "legacy_approval_mix",
      "New OpenApproval decisions cannot be mixed with legacy reviewer receipts.",
    );
  } else if (spec.clearance.mode === "manual") {
    const approvers = new Set<string>();
    const ids = new Set<string>();
    for (const approval of proofs.approvals) {
      ensure(
        approval.authority === "open-approval" &&
          approval.workspaceId === run.workspaceId &&
          approval.action === "flightdeck.leg.dispatch" &&
          approval.subjectDigest === subjectDigest &&
          approval.decision === "approved",
        "approval_mismatch",
        "Approval must authorize this exact deployment action and binding.",
      );
      validatePrincipal(approval.approver);
      ensure(
        validId(approval.id) && !ids.has(approval.id),
        "duplicate_approval",
        "An approval receipt was supplied more than once.",
      );
      ensure(
        principalKey(approval.approver) !== principalKey(run.initiatedBy),
        "self_approval",
        "A flight initiator cannot satisfy its manual review requirement.",
      );
      assertFresh(approval.issuedAt, approval.expiresAt, now, spec.clearance.maxAgeSeconds * 1000);
      approvers.add(principalKey(approval.approver));
      ids.add(approval.id);
      expiry = Math.min(
        expiry,
        approval.expiresAt,
        approval.issuedAt + spec.clearance.maxAgeSeconds * 1000,
      );
    }
    ensure(
      approvers.size >= spec.clearance.requiredApprovals,
      "approval_required",
      "The required distinct authorized reviewers have not approved this binding.",
    );
  }
  return expiry;
}

function checkAuthorization(
  run: FlightRun,
  subjectDigest: string,
  actor: Principal,
  receipt: AuthorizationReceipt,
  now: number,
): void {
  ensure(
    receipt.authority === "gatekeeper" &&
      validId(receipt.id) &&
      receipt.workspaceId === run.workspaceId &&
      receipt.subjectDigest === subjectDigest &&
      receipt.action === "flightdeck.leg.dispatch" &&
      receipt.allowed &&
      principalKey(receipt.actor) === principalKey(actor),
    "dispatch_forbidden",
    "Current Gatekeeper authorization for the dispatch actor and binding is required.",
    403,
  );
  assertFresh(receipt.issuedAt, receipt.expiresAt, now, 30_000);
}

/** Inputs containing proofs are trusted service results, never client-supplied proof bodies. */
export async function applyCommand(
  current: FlightRun,
  command: FlightCommand,
): Promise<CommandResult> {
  ensure(
    ["grant", "dispatch", "record", "hold", "resume", "cancel", "retry", "revoke"].includes(
      command.type,
    ),
    "unknown_command",
    "Unsupported flight command.",
    400,
  );
  ensure(
    validId(command.commandId) && validTime(command.now) && command.now >= current.updatedAt,
    "invalid_command",
    "A command identity and nondecreasing server timestamp are required.",
    400,
  );
  validatePrincipal(command.actor);
  ensure(
    command.expectedVersion === current.version,
    "version_conflict",
    "Flight changed; read its current version before retrying.",
  );
  ensure(!terminal(current), "terminal_flight", "Terminal flights cannot be modified.");
  const run = structuredClone(current);
  run.version++;
  run.updatedAt = command.now;
  const events: CommandResult["events"] = [];
  let operationId: string | null = null;
  const emit = (type: string, legId: string | null = null, references: string[] = []): void => {
    const event = {
      id: `${run.id}:${command.commandId}:${events.length + 1}`,
      schemaVersion: 1 as const,
      sequence: run.events.length + 1,
      workspaceId: run.workspaceId,
      runId: run.id,
      aggregateVersion: run.version,
      type,
      occurredAt: command.now,
      actor: structuredClone(command.actor),
      legId,
      references,
    };
    events.push(event);
    run.events.push(event);
  };

  if (command.type === "grant" || command.type === "dispatch") {
    ensure(
      run.status === "running",
      "flight_not_dispatchable",
      "Held, failed or cancelling flights cannot dispatch new work.",
    );
    const leg = getLeg(run, command.legId);
    const spec = definition(run, command.legId);
    ensure(
      ["waiting", "ready"].includes(leg.current.status),
      "leg_not_dispatchable",
      "Only a waiting attempt can receive or consume clearance.",
    );
    const binding = await clearanceSubject(run, command.legId, command.proofs.environment);
    ensure(
      binding.subjectDigest === command.subjectDigest,
      "binding_conflict",
      "The reviewed inputs no longer match this leg.",
    );
    const expiresAt = await checkProofs(
      run,
      spec,
      binding.subjectDigest,
      command.proofs,
      command.now,
    );
    if (command.type === "grant") {
      ensure(
        !leg.current.clearance || leg.current.clearance.status === "revoked",
        "clearance_exists",
        "Revoke or consume the existing clearance before creating another.",
      );
      if (leg.current.clearance)
        leg.current.clearanceHistory.push(structuredClone(leg.current.clearance));
      leg.current.clearance = {
        id: `clearance:${command.commandId}`,
        subjectDigest: binding.subjectDigest,
        subject: binding.subject,
        status: "granted",
        createdAt: command.now,
        expiresAt,
        verdictId: spec.requiredChecks.length ? command.proofs.verdict!.id : null,
        approvalIds: command.proofs.approvals.map((approval) => approval.id).sort(),
        actor: structuredClone(command.actor),
        consumedAt: null,
        authorizationId: null,
        authorizationExpiresAt: null,
        operationId: null,
        ...(command.proofs.openApproval
          ? { openApproval: structuredClone(command.proofs.openApproval) }
          : {}),
      };
      leg.current.status = "ready";
      emit("clearance.granted", leg.id, [leg.current.clearance.id, binding.subjectDigest]);
    } else {
      const clearance = leg.current.clearance;
      ensure(
        clearance?.status === "granted" &&
          clearance.subjectDigest === binding.subjectDigest &&
          clearance.expiresAt > command.now,
        "clearance_invalid",
        "A current unconsumed clearance is required.",
      );
      ensure(
        clearance.verdictId === (spec.requiredChecks.length ? command.proofs.verdict!.id : null) &&
          canonical(clearance.approvalIds) ===
            canonical(command.proofs.approvals.map((approval) => approval.id).sort()),
        "proof_set_changed",
        "The admitted proof set changed; create fresh clearance.",
      );
      ensure(
        canonical(clearance.openApproval ?? null) ===
          canonical(command.proofs.openApproval ?? null),
        "approval_decision_changed",
        "The admitted OpenApproval policy, evidence or decision changed. Obtain fresh clearance.",
      );
      checkAuthorization(
        run,
        binding.subjectDigest,
        command.actor,
        command.authorization,
        command.now,
      );
      ensure(
        run.legs.filter((candidate) => candidate.current.status === "running").length <
          run.plan.maxConcurrentLegs,
        "concurrency_limit",
        "The flight's active-leg limit is reached.",
      );
      if (spec.environmentId)
        ensure(
          !run.legs.some(
            (other) =>
              other.id !== leg.id &&
              ["running", "unknown"].includes(other.current.status) &&
              definition(run, other.id).environmentId === spec.environmentId,
          ),
          "environment_busy",
          "Another leg holds the same environment.",
        );
      operationId = `operation:${run.id}:${leg.id}:${leg.current.attempt}`;
      clearance.status = "consumed";
      clearance.consumedAt = command.now;
      clearance.authorizationId = command.authorization.id;
      clearance.authorizationExpiresAt = Math.min(
        command.authorization.expiresAt,
        command.authorization.issuedAt + 30_000,
      );
      clearance.operationId = operationId;
      leg.current.operationId = operationId;
      leg.current.status = "running";
      leg.current.startedAt = command.now;
      emit("clearance.consumed", leg.id, [clearance.id, command.authorization.id]);
      emit("leg.attempt.started", leg.id, [operationId]);
    }
  } else if (command.type === "record") {
    const leg = getLeg(run, command.legId);
    const spec = definition(run, leg.id);
    const receipt = command.receipt;
    ensure(
      ["running", "unknown"].includes(leg.current.status) &&
        leg.current.clearance?.status === "consumed",
      "operation_not_active",
      "Only an active or uncertain operation can receive an outcome.",
    );
    ensure(
      receipt &&
        receipt.operationId === leg.current.operationId &&
        receipt.workspaceId === run.workspaceId &&
        receipt.runId === run.id &&
        receipt.legId === leg.id &&
        receipt.attempt === leg.current.attempt &&
        receipt.subjectDigest === leg.current.clearance.subjectDigest &&
        canonical(receipt.adapter) === canonical(spec.adapter),
      "receipt_binding_mismatch",
      "The operation receipt does not match this exact attempt.",
    );
    ensure(
      ["succeeded", "failed", "unknown"].includes(receipt.status) &&
        ["none", "applied", "unknown"].includes(receipt.effects) &&
        validId(receipt.id) &&
        validTime(receipt.observedAt) &&
        receipt.observedAt >= leg.current.startedAt! &&
        receipt.observedAt <= command.now &&
        typeof receipt.externalReference === "string" &&
        receipt.externalReference.length > 0 &&
        receipt.externalReference.length <= 2048 &&
        typeof receipt.details === "string" &&
        receipt.details.length <= 4000,
      "invalid_receipt",
      "Receipt must include an observed outcome and external operation identity.",
      400,
    );
    const { digest: claimedDigest, ...body } = receipt;
    ensure(
      (await digest(body)) === claimedDigest,
      "receipt_digest_mismatch",
      "Receipt content does not match its digest.",
    );
    ensure(
      receipt.environmentEpoch === (leg.current.clearance.subject.environment?.epoch ?? null),
      "environment_epoch_mismatch",
      "Receipt carries another environment fencing epoch.",
    );
    if (receipt.artifact) {
      validateArtifact(receipt.artifact, run.workspaceId);
      ensure(
        receipt.artifact.sourceTreeDigest === run.inputs.candidate.treeDigest,
        "artifact_source_mismatch",
        "The output artifact is from another source tree.",
      );
    }
    if (receipt.status === "succeeded") {
      if (spec.kind === "build") {
        ensure(
          receipt.artifact,
          "build_artifact_missing",
          "A successful build must register an immutable artifact.",
        );
        ensure(
          !run.inputs.artifact || canonical(run.inputs.artifact) === canonical(receipt.artifact),
          "artifact_replaced",
          "A flight cannot silently replace an already pinned artifact.",
        );
        run.inputs.artifact = structuredClone(receipt.artifact);
      }
      if (["release", "deploy", "publish"].includes(spec.kind))
        ensure(
          receipt.artifact && canonical(receipt.artifact) === canonical(run.inputs.artifact),
          "artifact_promotion_mismatch",
          "This leg must use the exact admitted artifact.",
        );
      ensure(
        receipt.effects !== "unknown",
        "unknown_success",
        "An unknown effect cannot be reported as successful.",
      );
    }
    if (leg.current.receipt) leg.history.push(structuredClone(leg.current));
    leg.current.receipt = structuredClone(receipt);
    leg.current.status = receipt.status;
    leg.current.finishedAt = receipt.status === "unknown" ? null : command.now;
    if (receipt.status === "unknown")
      run.status = run.status === "cancelling" ? "cancelling" : "held";
    else if (run.status === "cancelling") {
      if (run.legs.every((candidate) => !["running", "unknown"].includes(candidate.current.status)))
        run.status = "cancelled";
    } else if (receipt.status === "failed") run.status = "failed";
    else if (run.legs.every((candidate) => candidate.current.status === "succeeded"))
      run.status = "succeeded";
    emit(receipt.status === "unknown" ? "leg.outcome_unknown" : `leg.${receipt.status}`, leg.id, [
      receipt.id,
      receipt.digest,
    ]);
  } else if (command.type === "hold") {
    ensure(run.status === "running", "cannot_hold", "Only a running flight can be held.");
    run.status = "held";
    emit("flight.held");
  } else if (command.type === "resume") {
    ensure(
      run.status === "held" &&
        !run.legs.some((leg) => ["unknown", "failed"].includes(leg.current.status)),
      "cannot_resume",
      "Resolve uncertain or failed operations before resuming.",
    );
    run.status = "running";
    emit("flight.resumed");
  } else if (command.type === "cancel") {
    ensure(
      run.status !== "cancelling",
      "already_cancelling",
      "Cancellation has already been requested.",
    );
    for (const leg of run.legs)
      if (["waiting", "ready"].includes(leg.current.status)) {
        leg.current.status = "cancelled";
        leg.current.finishedAt = command.now;
        if (leg.current.clearance?.status === "granted") leg.current.clearance.status = "revoked";
      }
    run.status = run.legs.some((leg) => ["running", "unknown"].includes(leg.current.status))
      ? "cancelling"
      : "cancelled";
    emit(run.status === "cancelled" ? "flight.cancelled" : "flight.cancellation_requested");
  } else if (command.type === "retry") {
    const leg = getLeg(run, command.legId);
    const spec = definition(run, leg.id);
    ensure(
      run.status !== "cancelling" &&
        leg.current.status === "failed" &&
        leg.current.attempt === command.expectedAttempt &&
        leg.current.receipt?.effects === "none",
      "unsafe_retry",
      "Only a confirmed failed attempt with no external effects can be retried.",
    );
    ensure(
      leg.current.attempt < spec.maxAttempts,
      "attempt_limit",
      "This leg reached its configured attempt limit.",
    );
    ensure(
      !run.legs.some(
        (other) =>
          definition(run, other.id).dependsOn.includes(leg.id) &&
          other.current.status !== "waiting",
      ),
      "dependent_started",
      "A dependent attempt already consumed this leg's result.",
    );
    leg.history.push(structuredClone(leg.current));
    leg.current = emptyAttempt(leg.current.attempt + 1);
    run.status = run.legs.some((other) => other.current.status === "unknown")
      ? "held"
      : run.legs.some((other) => other.current.status === "failed")
        ? "failed"
        : "running";
    emit("leg.retry_requested", leg.id);
  } else if (command.type === "revoke") {
    const leg = getLeg(run, command.legId);
    ensure(
      leg.current.clearance?.status === "granted",
      "cannot_revoke",
      "Only an unconsumed clearance can be revoked.",
    );
    leg.current.clearance.status = "revoked";
    leg.current.status = "waiting";
    emit("clearance.revoked", leg.id, [leg.current.clearance.id]);
  }
  return { run, operationId, events };
}
