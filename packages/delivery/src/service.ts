import { DeliveryError, requireCondition as ensure } from "./errors.ts";
import {
  admitOpenApprovalDecision,
  assertClearanceVerification,
  type ClearanceReadInput,
  type ClearanceRequestInput,
  type OpenApprovalContext,
  type OpenApprovalPort,
  type OpenApprovalView,
  validateClearanceInput,
  validateOpenApprovalView,
} from "./openapproval.ts";
import { validatePrincipal, validId } from "./plan.ts";
import { clearanceSubject } from "./runtime.ts";
import { requestFingerprint, type SqlFlightStore } from "./store.ts";
import type {
  ApprovalReceipt,
  AuthorizationReceipt,
  ClearanceSubject,
  CommandResult,
  EnvironmentObservation,
  FlightCommand,
  FlightEvent,
  FlightInputs,
  FlightPlan,
  FlightRun,
  OperationReceipt,
  ObjectRef,
  PlanInput,
  Principal,
  Verdict,
} from "./types.ts";

export type DeliveryResource = {
  workspaceId: string;
  kind: "workspace" | "plan" | "flight" | "operation";
  id: string;
  revision?: string;
  subjectDigest?: string;
};
export type ClientCommand = {
  type: "grant" | "dispatch" | "hold" | "resume" | "cancel" | "retry" | "revoke";
  expectedVersion: number;
  legId?: string;
  expectedAttempt?: number;
  subjectDigest?: string;
  verdictId?: string;
  approvalIds?: string[];
  approvalRequestId?: string;
};
type MaybePromise<T> = T | Promise<T>;
export interface DeliveryStorage {
  publish(input: PlanInput, now: number): Promise<FlightPlan>;
  plan(workspaceId: string, id: string, revision: string): MaybePromise<FlightPlan>;
  plans(workspaceId: string, limit?: number): MaybePromise<FlightPlan[]>;
  run(workspaceId: string, id: string): MaybePromise<FlightRun>;
  runs(workspaceId: string, limit?: number): MaybePromise<FlightRun[]>;
  start(
    input: Parameters<SqlFlightStore["start"]>[0],
    beforeCreate: () => Promise<void>,
  ): Promise<CommandResult>;
  execute(workspaceId: string, runId: string, command: FlightCommand): Promise<CommandResult>;
  replay(
    workspaceId: string,
    runId: string,
    commandId: string,
    fingerprint: string,
  ): MaybePromise<CommandResult | null>;
  events(
    workspaceId: string,
    runId: string,
    after?: number,
    limit?: number,
  ): MaybePromise<FlightEvent[]>;
}
export interface DeliveryPorts {
  storage: DeliveryStorage;
  authorize(actor: Principal, action: string, resource: DeliveryResource): Promise<void>;
  acceptedSpecification(workspaceId: string, planId: string, ref: ObjectRef): Promise<void>;
  verification(id: string, subject: ClearanceSubject, subjectDigest: string): Promise<Verdict>;
  /** Required for every new automatic or manual admission. No caller-controlled legacy fallback. */
  openApproval: OpenApprovalPort;
  approvals(
    ids: string[],
    subject: ClearanceSubject,
    subjectDigest: string,
  ): Promise<ApprovalReceipt[]>;
  environment(workspaceId: string, environmentId: string): Promise<EnvironmentObservation>;
  dispatchAuthorization(
    actor: Principal,
    subject: ClearanceSubject,
    subjectDigest: string,
  ): Promise<AuthorizationReceipt>;
  executionReceipt(
    id: string,
    workspaceId: string,
    run: FlightRun,
    legId: string,
  ): Promise<OperationReceipt>;
  wake(workspaceId: string): Promise<void>;
  now(): number;
}

/** UI, REST and MCP adapters share these methods; proofs are only loaded through trusted ports. */
export class DeliveryService {
  readonly ports: DeliveryPorts;
  constructor(ports: DeliveryPorts) {
    this.ports = ports;
  }
  private async allowed(
    actor: Principal,
    action: string,
    resource: DeliveryResource,
  ): Promise<void> {
    validatePrincipal(actor);
    ensure(
      validId(resource.workspaceId) && validId(resource.id),
      "invalid_scope",
      "A valid workspace and resource are required.",
      400,
    );
    await this.ports.authorize(actor, action, resource);
  }
  private async visible<T>(
    items: T[],
    actor: Principal,
    reference: (item: T) => DeliveryResource,
  ): Promise<T[]> {
    const results = await Promise.all(
      items.map(async (item) => {
        try {
          await this.allowed(actor, "flightdeck.read", reference(item));
          return item;
        } catch (error) {
          if (error instanceof DeliveryError && error.status === 403) return null;
          throw error;
        }
      }),
    );
    return results.filter((item): item is Awaited<T> => item !== null) as T[];
  }
  async listPlans(actor: Principal, workspaceId: string): Promise<FlightPlan[]> {
    await this.allowed(actor, "flightdeck.list", {
      workspaceId,
      kind: "workspace",
      id: workspaceId,
    });
    return this.visible(await this.ports.storage.plans(workspaceId), actor, (plan) => ({
      workspaceId,
      kind: "plan",
      id: plan.id,
      revision: plan.revision,
    }));
  }
  async getPlan(
    actor: Principal,
    workspaceId: string,
    id: string,
    revision: string,
  ): Promise<FlightPlan> {
    await this.allowed(actor, "flightdeck.read", { workspaceId, kind: "plan", id, revision });
    return this.ports.storage.plan(workspaceId, id, revision);
  }
  async publish(actor: Principal, workspaceId: string, plan: PlanInput): Promise<FlightPlan> {
    ensure(
      plan.workspaceId === workspaceId,
      "workspace_mismatch",
      "Plan workspace does not match the request.",
      400,
    );
    await this.allowed(actor, "flightdeck.plan.publish", {
      workspaceId,
      kind: "plan",
      id: plan.id,
    });
    return this.ports.storage.publish(plan, this.ports.now());
  }
  async listRuns(actor: Principal, workspaceId: string): Promise<FlightRun[]> {
    await this.allowed(actor, "flightdeck.list", {
      workspaceId,
      kind: "workspace",
      id: workspaceId,
    });
    return this.visible(await this.ports.storage.runs(workspaceId), actor, (run) => ({
      workspaceId,
      kind: "flight",
      id: run.id,
    }));
  }
  async getRun(actor: Principal, workspaceId: string, runId: string): Promise<FlightRun> {
    await this.allowed(actor, "flightdeck.read", { workspaceId, kind: "flight", id: runId });
    return this.ports.storage.run(workspaceId, runId);
  }
  async start(
    actor: Principal,
    workspaceId: string,
    input: { planId: string; planRevision: string; runId: string; inputs: FlightInputs },
    commandId: string,
  ): Promise<CommandResult> {
    await this.allowed(actor, "flightdeck.run.start", {
      workspaceId,
      kind: "plan",
      id: input.planId,
      revision: input.planRevision,
    });
    const result = await this.ports.storage.start(
      {
        ...input,
        workspaceId,
        commandId,
        actor,
        now: this.ports.now(),
      },
      () => this.ports.acceptedSpecification(workspaceId, input.planId, input.inputs.specification),
    );
    await this.ports.wake(workspaceId);
    return result;
  }
  async binding(
    actor: Principal,
    workspaceId: string,
    runId: string,
    legId: string,
  ): Promise<{ subject: ClearanceSubject; subjectDigest: string }> {
    const run = await this.getRun(actor, workspaceId, runId);
    const leg = run.plan.legs.find((leg) => leg.id === legId);
    ensure(leg, "leg_not_found", "No such leg exists.", 404);
    const environment = leg.environmentId
      ? await this.ports.environment(workspaceId, leg.environmentId)
      : null;
    return clearanceSubject(run, legId, environment);
  }
  private async clearanceContext(
    actor: Principal,
    workspaceId: string,
    runId: string,
    input: ClearanceRequestInput,
  ): Promise<OpenApprovalContext> {
    const run = await this.ports.storage.run(workspaceId, runId);
    ensure(
      run.version === input.expectedVersion,
      "version_conflict",
      "The flight changed. Inspect its current version.",
    );
    const leg = run.plan.legs.find((candidate) => candidate.id === input.legId);
    ensure(leg, "leg_not_found", "No such leg exists.", 404);
    const environment = leg.environmentId
      ? await this.ports.environment(workspaceId, leg.environmentId)
      : null;
    const binding = await clearanceSubject(run, leg.id, environment);
    ensure(
      binding.subjectDigest === input.subjectDigest,
      "binding_conflict",
      "The exact flight binding changed.",
    );
    ensure(
      !leg.requiredChecks.length || validId(input.verdictId),
      "verdict_reference_required",
      "Supply the exact Verify verdict reference.",
      400,
    );
    ensure(
      leg.requiredChecks.length > 0 || input.verdictId === undefined,
      "unexpected_verdict",
      "This leg does not accept an unrelated verification reference.",
      400,
    );
    const verdict = leg.requiredChecks.length
      ? await this.ports.verification(input.verdictId!, binding.subject, binding.subjectDigest)
      : null;
    const context = { actor, initiatedBy: run.initiatedBy, ...binding, verdict };
    assertClearanceVerification(context, this.ports.now());
    return context;
  }
  async requestClearance(
    actor: Principal,
    workspaceId: string,
    runId: string,
    input: ClearanceRequestInput,
    commandId: string,
  ): Promise<OpenApprovalView> {
    validateClearanceInput(input);
    ensure(validId(commandId), "invalid_command", "Use a stable idempotency command ID.", 400);
    await this.allowed(actor, "runway.clearance.request", {
      workspaceId,
      kind: "flight",
      id: runId,
      subjectDigest: input.subjectDigest,
    });
    const context = await this.clearanceContext(actor, workspaceId, runId, input);
    ensure(
      this.ports.openApproval,
      "openapproval_not_configured",
      "Connect the registered OpenApproval authority before requesting clearance.",
      503,
    );
    await this.ports.acceptedSpecification(
      workspaceId,
      context.subject.plan.id,
      context.subject.specification,
    );
    const result = await this.ports.openApproval.request(context, commandId);
    // Pending is a current authority observation, never a successful flight command cached for replay.
    return validateOpenApprovalView(result, context, this.ports.now(), true);
  }
  async getClearance(
    actor: Principal,
    workspaceId: string,
    runId: string,
    input: ClearanceReadInput,
  ): Promise<OpenApprovalView> {
    validateClearanceInput(input, true);
    await this.allowed(actor, "runway.clearance.read", {
      workspaceId,
      kind: "flight",
      id: runId,
      subjectDigest: input.subjectDigest,
    });
    const context = await this.clearanceContext(actor, workspaceId, runId, input);
    ensure(
      this.ports.openApproval,
      "openapproval_not_configured",
      "Connect the registered OpenApproval authority before inspecting clearance.",
      503,
    );
    const result = await this.ports.openApproval.read(input.requestId, context);
    const checked = await validateOpenApprovalView(result, context, this.ports.now());
    ensure(
      checked.request.id === input.requestId,
      "approval_reference_mismatch",
      "OpenApproval returned a different request.",
    );
    return checked;
  }
  async command(
    actor: Principal,
    workspaceId: string,
    runId: string,
    raw: ClientCommand,
    commandId: string,
  ): Promise<CommandResult> {
    validateClientCommand(raw);
    ensure(validId(commandId), "invalid_command", "An idempotency command ID is required.", 400);
    await this.allowed(actor, `flightdeck.run.${raw.type}`, {
      workspaceId,
      kind: "flight",
      id: runId,
      ...(raw.subjectDigest ? { subjectDigest: raw.subjectDigest } : {}),
    });
    const replay = await this.ports.storage.replay(
      workspaceId,
      runId,
      commandId,
      await requestFingerprint(runId, actor, raw),
    );
    if (replay) return replay;
    const base = { commandId, expectedVersion: raw.expectedVersion, actor, now: this.ports.now() };
    let command: FlightCommand;
    if (raw.type === "grant" || raw.type === "dispatch") {
      ensure(
        typeof raw.approvalRequestId === "string" &&
          /^rwc_[a-f0-9]{64}$/.test(raw.approvalRequestId),
        "approval_request_required",
        "Every new clearance admission requires an exact OpenApproval request reference.",
        400,
      );
      ensure(
        !raw.approvalIds?.length,
        "legacy_approval_references",
        "New admission uses the aggregate OpenApproval request instead of individual reviewer receipts.",
        400,
      );
      const run = await this.ports.storage.run(workspaceId, runId);
      ensure(
        run.version === raw.expectedVersion,
        "version_conflict",
        "The flight changed. Inspect its current version.",
      );
      const leg = run.plan.legs.find((leg) => leg.id === raw.legId);
      ensure(leg, "leg_not_found", "No such leg exists.", 404);
      const environment = leg.environmentId
        ? await this.ports.environment(workspaceId, leg.environmentId)
        : null;
      const binding = await clearanceSubject(run, leg.id, environment);
      ensure(
        binding.subjectDigest === raw.subjectDigest,
        "binding_conflict",
        "The reviewed binding changed.",
      );
      await this.ports.acceptedSpecification(
        workspaceId,
        binding.subject.plan.id,
        binding.subject.specification,
      );
      ensure(
        !leg.requiredChecks.length || validId(raw.verdictId),
        "verdict_reference_required",
        "Supply the exact Verify verdict reference.",
        400,
      );
      ensure(
        leg.requiredChecks.length > 0 || raw.verdictId === undefined,
        "unexpected_verdict",
        "This leg does not accept an unrelated verification reference.",
        400,
      );
      const verdict = leg.requiredChecks.length
        ? await this.ports.verification(raw.verdictId!, binding.subject, binding.subjectDigest)
        : null;
      const context = { actor, initiatedBy: run.initiatedBy, ...binding, verdict };
      assertClearanceVerification(context, this.ports.now());
      ensure(
        this.ports.openApproval,
        "openapproval_not_configured",
        "Every new admission requires the registered OpenApproval authority.",
        503,
      );
      const gate = await this.ports.openApproval.read(raw.approvalRequestId, context);
      const openApproval = await admitOpenApprovalDecision(gate, context, this.ports.now());
      ensure(
        openApproval.requestId === raw.approvalRequestId,
        "approval_reference_mismatch",
        "OpenApproval returned a different request.",
      );
      const proofs = { verdict, approvals: [], environment, openApproval };
      if (raw.type === "grant")
        command = {
          ...base,
          type: "grant",
          legId: leg.id,
          subjectDigest: binding.subjectDigest,
          proofs,
        };
      else
        command = {
          ...base,
          type: "dispatch",
          legId: leg.id,
          subjectDigest: binding.subjectDigest,
          proofs,
          authorization: await this.ports.dispatchAuthorization(
            actor,
            binding.subject,
            binding.subjectDigest,
          ),
        };
    } else if (raw.type === "retry")
      command = {
        ...base,
        type: "retry",
        legId: raw.legId!,
        expectedAttempt: raw.expectedAttempt!,
      };
    else if (raw.type === "revoke") command = { ...base, type: "revoke", legId: raw.legId! };
    else command = { ...base, type: raw.type };
    // Resolve trusted inputs first, then timestamp admission. A fresh PDP response
    // must not appear future-dated merely because it arrived after request entry.
    command.now = this.ports.now();
    const result = await this.ports.storage.execute(workspaceId, runId, command);
    await this.ports.wake(workspaceId);
    return result;
  }
  async record(
    actor: Principal,
    workspaceId: string,
    runId: string,
    legId: string,
    receiptId: string,
    expectedVersion: number,
    commandId: string,
  ): Promise<CommandResult> {
    ensure(
      validId(receiptId) && validId(legId) && Number.isSafeInteger(expectedVersion),
      "invalid_receipt_reference",
      "Use a trusted adapter receipt reference and exact run version.",
      400,
    );
    await this.allowed(actor, "flightdeck.receipt.record", {
      workspaceId,
      kind: "flight",
      id: runId,
    });
    const replay = await this.ports.storage.replay(
      workspaceId,
      runId,
      commandId,
      await requestFingerprint(runId, actor, { type: "record", legId, receiptId, expectedVersion }),
    );
    if (replay) return replay;
    const run = await this.ports.storage.run(workspaceId, runId);
    const receipt = await this.ports.executionReceipt(receiptId, workspaceId, run, legId);
    const result = await this.ports.storage.execute(workspaceId, runId, {
      type: "record",
      legId,
      receipt,
      expectedVersion,
      commandId,
      actor,
      now: this.ports.now(),
    });
    await this.ports.wake(workspaceId);
    return result;
  }
  async events(
    actor: Principal,
    workspaceId: string,
    runId: string,
    after: number,
  ): Promise<FlightEvent[]> {
    await this.allowed(actor, "flightdeck.read", { workspaceId, kind: "flight", id: runId });
    return this.ports.storage.events(workspaceId, runId, after);
  }
}

export function validateClientCommand(raw: ClientCommand): void {
  ensure(
    raw && typeof raw === "object" && !Array.isArray(raw),
    "invalid_command",
    "A command object is required.",
    400,
  );
  const allowed = new Set([
    "type",
    "expectedVersion",
    "legId",
    "expectedAttempt",
    "subjectDigest",
    "verdictId",
    "approvalIds",
    "approvalRequestId",
  ]);
  ensure(
    Object.keys(raw).every((key) => allowed.has(key)),
    "untrusted_command_fields",
    "Actor, time, authorization and evidence bodies cannot be supplied by clients.",
    400,
  );
  ensure(
    ["grant", "dispatch", "hold", "resume", "cancel", "retry", "revoke"].includes(raw.type) &&
      Number.isSafeInteger(raw.expectedVersion) &&
      raw.expectedVersion >= 1,
    "invalid_command",
    "A supported command and expected version are required.",
    400,
  );
  if (["grant", "dispatch", "retry", "revoke"].includes(raw.type))
    ensure(validId(raw.legId), "invalid_leg", "A valid leg ID is required.", 400);
  if (raw.type === "grant" || raw.type === "dispatch")
    ensure(
      typeof raw.subjectDigest === "string" &&
        /^sha256:[a-f0-9]{64}$/.test(raw.subjectDigest) &&
        (raw.approvalIds === undefined ||
          (Array.isArray(raw.approvalIds) &&
            raw.approvalIds.length <= 10 &&
            raw.approvalIds.every(validId))) &&
        (raw.approvalRequestId === undefined || /^rwc_[a-f0-9]{64}$/.test(raw.approvalRequestId)),
      "invalid_binding",
      "A binding digest and bounded approval reference list are required.",
      400,
    );
  if (raw.type === "retry")
    ensure(
      Number.isSafeInteger(raw.expectedAttempt) && raw.expectedAttempt! >= 1,
      "invalid_attempt",
      "An expected attempt is required.",
      400,
    );
}
