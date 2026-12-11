import { requireCondition as ensure } from "./errors.ts";
import { digest } from "./hash.ts";
import type { OpenApprovalDecision } from "./openapproval.ts";
import { publishPlan, validId } from "./plan.ts";
import { applyCommand, startFlight } from "./runtime.ts";
import type {
  CommandResult,
  FlightCommand,
  FlightEvent,
  FlightInputs,
  FlightPlan,
  FlightRun,
  OperationReceipt,
  PlanInput,
  Principal,
} from "./types.ts";

type SqlValue = string | number | null;
export interface SqlPort {
  exec<T extends Record<string, SqlValue> = Record<string, SqlValue>>(
    query: string,
    ...bindings: SqlValue[]
  ): { toArray(): T[] };
}
export interface AtomicPort {
  transactionSync<T>(callback: () => T): T;
}
export type OperationIntent = {
  id: string;
  workspaceId: string;
  runId: string;
  legId: string;
  attempt: number;
  subjectDigest: string;
  subject: NonNullable<FlightRun["legs"][number]["current"]["clearance"]>["subject"];
  state: "pending" | "running" | "unknown" | "succeeded" | "failed";
  createdAt: number;
  /** Absent on historical records. New external mutation requires this exact decision and actor. */
  openApproval?: OpenApprovalDecision;
  actor?: Principal;
};
export type ApprovalResultOutbox = { operation: OperationIntent; receipt: OperationReceipt };

/** SQL-backed commands, receipts and outbox. Use one coordinator per workspace/project scope. */
export class SqlFlightStore {
  readonly sql: SqlPort;
  readonly atomic: AtomicPort;
  constructor(sql: SqlPort, atomic: AtomicPort) {
    this.sql = sql;
    this.atomic = atomic;
    sql.exec(`CREATE TABLE IF NOT EXISTS delivery_plans (workspace TEXT NOT NULL, id TEXT NOT NULL, revision TEXT NOT NULL, created_at INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(workspace,id,revision));
      CREATE TABLE IF NOT EXISTS delivery_runs (workspace TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL, updated_at INTEGER NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(workspace,id));
      CREATE INDEX IF NOT EXISTS delivery_runs_list ON delivery_runs(workspace,updated_at DESC,id);
      CREATE TABLE IF NOT EXISTS delivery_commands (workspace TEXT NOT NULL, run_id TEXT NOT NULL, command_id TEXT NOT NULL, fingerprint TEXT NOT NULL, response TEXT NOT NULL, PRIMARY KEY(workspace,run_id,command_id));
      CREATE TABLE IF NOT EXISTS delivery_events (workspace TEXT NOT NULL, run_id TEXT NOT NULL, sequence INTEGER NOT NULL, event_id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(workspace,run_id,sequence), UNIQUE(workspace,event_id));
      CREATE TABLE IF NOT EXISTS delivery_outbox (workspace TEXT NOT NULL, event_id TEXT NOT NULL, run_id TEXT NOT NULL, sequence INTEGER NOT NULL, body TEXT NOT NULL, acknowledged_at INTEGER, PRIMARY KEY(workspace,event_id));
      CREATE TABLE IF NOT EXISTS delivery_operations (workspace TEXT NOT NULL, id TEXT NOT NULL, run_id TEXT NOT NULL, leg_id TEXT NOT NULL, state TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(workspace,id));
      CREATE TABLE IF NOT EXISTS delivery_approval_results (sequence INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL, operation_id TEXT NOT NULL, receipt_id TEXT NOT NULL, observed_at INTEGER NOT NULL, body TEXT NOT NULL, acknowledged_at INTEGER, UNIQUE(workspace,operation_id,receipt_id));
      CREATE TABLE IF NOT EXISTS delivery_environment_locks (workspace TEXT NOT NULL, environment_id TEXT NOT NULL, operation_id TEXT NOT NULL, held_at INTEGER NOT NULL, PRIMARY KEY(workspace,environment_id));`);
  }

  async publish(input: PlanInput, now: number): Promise<FlightPlan> {
    const plan = await publishPlan(input);
    ensure(
      Number.isSafeInteger(now) && now >= 0,
      "invalid_time",
      "Server timestamp is required.",
      400,
    );
    this.sql.exec(
      "INSERT OR IGNORE INTO delivery_plans(workspace,id,revision,created_at,body) VALUES(?,?,?,?,?)",
      plan.workspaceId,
      plan.id,
      plan.revision,
      now,
      JSON.stringify(plan),
    );
    return plan;
  }

  plan(workspaceId: string, id: string, revision: string): FlightPlan {
    const row = this.sql
      .exec<{ body: string }>(
        "SELECT body FROM delivery_plans WHERE workspace=? AND id=? AND revision=?",
        workspaceId,
        id,
        revision,
      )
      .toArray()[0];
    ensure(row, "plan_not_found", "Published plan revision was not found in this workspace.", 404);
    return JSON.parse(row.body) as FlightPlan;
  }

  plans(workspaceId: string, limit = 100): FlightPlan[] {
    ensure(
      Number.isInteger(limit) && limit >= 1 && limit <= 100,
      "invalid_limit",
      "Limit must be between 1 and 100.",
      400,
    );
    return this.sql
      .exec<{ body: string }>(
        "SELECT body FROM delivery_plans WHERE workspace=? ORDER BY created_at DESC,id,revision LIMIT ?",
        workspaceId,
        limit,
      )
      .toArray()
      .map((row) => JSON.parse(row.body) as FlightPlan);
  }

  run(workspaceId: string, id: string): FlightRun {
    const row = this.sql
      .exec<{ body: string }>(
        "SELECT body FROM delivery_runs WHERE workspace=? AND id=?",
        workspaceId,
        id,
      )
      .toArray()[0];
    ensure(row, "flight_not_found", "Flight was not found in this workspace.", 404);
    return JSON.parse(row.body) as FlightRun;
  }

  runs(
    workspaceId: string,
    limit = 50,
    before: { updatedAt: number; id: string } | null = null,
  ): FlightRun[] {
    ensure(
      Number.isInteger(limit) && limit >= 1 && limit <= 100,
      "invalid_limit",
      "Limit must be between 1 and 100.",
      400,
    );
    const rows = before
      ? this.sql
          .exec<{ body: string }>(
            "SELECT body FROM delivery_runs WHERE workspace=? AND (updated_at<? OR (updated_at=? AND id<?)) ORDER BY updated_at DESC,id DESC LIMIT ?",
            workspaceId,
            before.updatedAt,
            before.updatedAt,
            before.id,
            limit,
          )
          .toArray()
      : this.sql
          .exec<{ body: string }>(
            "SELECT body FROM delivery_runs WHERE workspace=? ORDER BY updated_at DESC,id DESC LIMIT ?",
            workspaceId,
            limit,
          )
          .toArray();
    return rows.map((row) => JSON.parse(row.body) as FlightRun);
  }

  replay(
    workspaceId: string,
    runId: string,
    commandId: string,
    fingerprint: string,
  ): CommandResult | null {
    const row = this.sql
      .exec<{ fingerprint: string; response: string }>(
        "SELECT fingerprint,response FROM delivery_commands WHERE workspace=? AND run_id=? AND command_id=?",
        workspaceId,
        runId,
        commandId,
      )
      .toArray()[0];
    if (!row) return null;
    ensure(
      row.fingerprint === fingerprint,
      "idempotency_conflict",
      "Command identity was already used for a different request.",
    );
    return JSON.parse(row.response) as CommandResult;
  }

  private writeEvents(events: FlightEvent[]): void {
    for (const event of events) {
      const body = JSON.stringify(event);
      this.sql.exec(
        "INSERT INTO delivery_events(workspace,run_id,sequence,event_id,body) VALUES(?,?,?,?,?)",
        event.workspaceId,
        event.runId,
        event.sequence,
        event.id,
        body,
      );
      this.sql.exec(
        "INSERT INTO delivery_outbox(workspace,event_id,run_id,sequence,body) VALUES(?,?,?,?,?)",
        event.workspaceId,
        event.id,
        event.runId,
        event.sequence,
        body,
      );
    }
  }

  async start(
    input: {
      workspaceId: string;
      planId: string;
      planRevision: string;
      runId: string;
      commandId: string;
      inputs: FlightInputs;
      actor: Principal;
      now: number;
    },
    beforeCreate?: () => Promise<void>,
  ): Promise<CommandResult> {
    ensure(
      validId(input.commandId),
      "invalid_command",
      "An idempotency command ID is required.",
      400,
    );
    const fingerprint = await digest({
      type: "start",
      workspaceId: input.workspaceId,
      planId: input.planId,
      planRevision: input.planRevision,
      runId: input.runId,
      inputs: input.inputs,
      actor: input.actor,
    });
    const replay = this.replay(input.workspaceId, input.runId, input.commandId, fingerprint);
    if (replay) return replay;
    const run = await startFlight(this.plan(input.workspaceId, input.planId, input.planRevision), {
      id: input.runId,
      inputs: input.inputs,
      actor: input.actor,
      now: input.now,
    });
    // A replay above returns its committed result even if Kanbanger is now unavailable.
    await beforeCreate?.();
    const result = { run, operationId: null, events: run.events };
    return this.atomic.transactionSync(() => {
      const repeated = this.replay(input.workspaceId, input.runId, input.commandId, fingerprint);
      if (repeated) return repeated;
      ensure(
        this.sql
          .exec(
            "SELECT id FROM delivery_runs WHERE workspace=? AND id=?",
            input.workspaceId,
            input.runId,
          )
          .toArray().length === 0,
        "flight_exists",
        "Flight identity already exists.",
      );
      this.sql.exec(
        "INSERT INTO delivery_runs(workspace,id,version,updated_at,status,body) VALUES(?,?,?,?,?,?)",
        run.workspaceId,
        run.id,
        run.version,
        run.updatedAt,
        run.status,
        JSON.stringify(run),
      );
      this.writeEvents(run.events);
      this.sql.exec(
        "INSERT INTO delivery_commands(workspace,run_id,command_id,fingerprint,response) VALUES(?,?,?,?,?)",
        input.workspaceId,
        input.runId,
        input.commandId,
        fingerprint,
        JSON.stringify(result),
      );
      return result;
    });
  }

  async execute(
    workspaceId: string,
    runId: string,
    command: FlightCommand,
  ): Promise<CommandResult> {
    const fingerprint = await commandFingerprint(runId, command);
    const repeated = this.replay(workspaceId, runId, command.commandId, fingerprint);
    if (repeated) return repeated;
    const result = await applyCommand(this.run(workspaceId, runId), command);
    return this.atomic.transactionSync(() => {
      const replay = this.replay(workspaceId, runId, command.commandId, fingerprint);
      if (replay) return replay;
      const current = this.run(workspaceId, runId);
      ensure(
        current.version === command.expectedVersion,
        "version_conflict",
        "A concurrent command changed the flight.",
      );
      if (command.type === "dispatch" && result.operationId) {
        const leg = result.run.legs.find((value) => value.id === command.legId)!;
        const clearance = leg.current.clearance!;
        const kind = clearance.subject.leg.kind;
        const environmentId = clearance.subject.environment?.id;
        if (environmentId && ["deploy", "preview"].includes(kind)) {
          const lock = this.sql
            .exec<{ operation_id: string }>(
              "SELECT operation_id FROM delivery_environment_locks WHERE workspace=? AND environment_id=?",
              workspaceId,
              environmentId,
            )
            .toArray()[0];
          ensure(
            !lock,
            "environment_busy",
            "Another flight holds the environment; reconcile its operation before retrying.",
          );
          this.sql.exec(
            "INSERT INTO delivery_environment_locks(workspace,environment_id,operation_id,held_at) VALUES(?,?,?,?)",
            workspaceId,
            environmentId,
            result.operationId,
            command.now,
          );
        }
        const operation: OperationIntent = {
          id: result.operationId,
          workspaceId,
          runId,
          legId: leg.id,
          attempt: leg.current.attempt,
          subjectDigest: clearance.subjectDigest,
          subject: clearance.subject,
          state: "pending",
          createdAt: command.now,
          ...(clearance.openApproval
            ? {
                openApproval: structuredClone(clearance.openApproval),
                actor: structuredClone(command.actor),
              }
            : {}),
        };
        this.sql.exec(
          "INSERT INTO delivery_operations(workspace,id,run_id,leg_id,state,body) VALUES(?,?,?,?,?,?)",
          workspaceId,
          operation.id,
          runId,
          leg.id,
          operation.state,
          JSON.stringify(operation),
        );
      }
      if (command.type === "record") {
        const operation = this.operation(workspaceId, command.receipt.operationId);
        operation.state = command.receipt.status;
        this.sql.exec(
          "UPDATE delivery_operations SET state=?,body=? WHERE workspace=? AND id=?",
          operation.state,
          JSON.stringify(operation),
          workspaceId,
          operation.id,
        );
        if (operation.openApproval) {
          const outcome: ApprovalResultOutbox = { operation, receipt: command.receipt };
          this.sql.exec(
            "INSERT OR IGNORE INTO delivery_approval_results(workspace,operation_id,receipt_id,observed_at,body) VALUES(?,?,?,?,?)",
            workspaceId,
            operation.id,
            command.receipt.id,
            command.receipt.observedAt,
            JSON.stringify(outcome),
          );
        }
        if (
          command.receipt.status === "succeeded" ||
          (command.receipt.status === "failed" && command.receipt.effects === "none")
        )
          this.sql.exec(
            "DELETE FROM delivery_environment_locks WHERE workspace=? AND operation_id=?",
            workspaceId,
            operation.id,
          );
      }
      this.sql.exec(
        "UPDATE delivery_runs SET version=?,updated_at=?,status=?,body=? WHERE workspace=? AND id=?",
        result.run.version,
        result.run.updatedAt,
        result.run.status,
        JSON.stringify(result.run),
        workspaceId,
        runId,
      );
      this.writeEvents(result.events);
      this.sql.exec(
        "INSERT INTO delivery_commands(workspace,run_id,command_id,fingerprint,response) VALUES(?,?,?,?,?)",
        workspaceId,
        runId,
        command.commandId,
        fingerprint,
        JSON.stringify(result),
      );
      return result;
    });
  }

  operation(workspaceId: string, operationId: string): OperationIntent {
    const row = this.sql
      .exec<{ body: string }>(
        "SELECT body FROM delivery_operations WHERE workspace=? AND id=?",
        workspaceId,
        operationId,
      )
      .toArray()[0];
    ensure(row, "operation_not_found", "Operation was not found in this workspace.", 404);
    return JSON.parse(row.body) as OperationIntent;
  }

  operations(workspaceId: string, limit = 20): OperationIntent[] {
    ensure(
      Number.isInteger(limit) && limit >= 1 && limit <= 100,
      "invalid_limit",
      "Limit must be between 1 and 100.",
      400,
    );
    return this.sql
      .exec<{ body: string }>(
        "SELECT body FROM delivery_operations WHERE workspace=? AND state IN ('pending','running','unknown') ORDER BY rowid LIMIT ?",
        workspaceId,
        limit,
      )
      .toArray()
      .map((row) => JSON.parse(row.body) as OperationIntent);
  }

  /** A repeated claim never authorizes a second external mutation: reconcile instead. */
  claimOperation(
    workspaceId: string,
    operationId: string,
    now: number,
  ): { claimed: boolean; operation: OperationIntent } {
    return this.atomic.transactionSync(() => {
      const operation = this.operation(workspaceId, operationId);
      if (operation.state !== "pending") return { claimed: false, operation };
      const run = this.run(workspaceId, operation.runId);
      const leg = run.legs.find((candidate) => candidate.id === operation.legId);
      ensure(
        run.status === "running" &&
          leg?.current.operationId === operationId &&
          leg.current.status === "running" &&
          leg.current.clearance?.status === "consumed" &&
          leg.current.clearance.expiresAt > now &&
          leg.current.clearance.authorizationExpiresAt !== null &&
          leg.current.clearance.authorizationExpiresAt > now,
        "operation_not_dispatchable",
        "Run state, clearance or authorization no longer allows external execution.",
      );
      operation.state = "running";
      this.sql.exec(
        "UPDATE delivery_operations SET state=?,body=? WHERE workspace=? AND id=?",
        operation.state,
        JSON.stringify(operation),
        workspaceId,
        operationId,
      );
      return { claimed: true, operation };
    });
  }

  events(workspaceId: string, runId: string, after = 0, limit = 100): FlightEvent[] {
    this.run(workspaceId, runId);
    ensure(
      Number.isSafeInteger(after) &&
        after >= 0 &&
        Number.isInteger(limit) &&
        limit >= 1 &&
        limit <= 200,
      "invalid_cursor",
      "A valid cursor and bounded limit are required.",
      400,
    );
    return this.sql
      .exec<{ body: string }>(
        "SELECT body FROM delivery_events WHERE workspace=? AND run_id=? AND sequence>? ORDER BY sequence LIMIT ?",
        workspaceId,
        runId,
        after,
        limit,
      )
      .toArray()
      .map((row) => JSON.parse(row.body) as FlightEvent);
  }

  outbox(workspaceId: string, limit = 100): FlightEvent[] {
    ensure(
      Number.isInteger(limit) && limit >= 1 && limit <= 100,
      "invalid_limit",
      "Limit must be between 1 and 100.",
      400,
    );
    return this.sql
      .exec<{ body: string }>(
        "SELECT body FROM delivery_outbox WHERE workspace=? AND acknowledged_at IS NULL ORDER BY rowid LIMIT ?",
        workspaceId,
        limit,
      )
      .toArray()
      .map((row) => JSON.parse(row.body) as FlightEvent);
  }

  acknowledge(workspaceId: string, eventId: string, now: number): void {
    ensure(
      typeof eventId === "string" &&
        eventId.length > 0 &&
        eventId.length <= 1024 &&
        Number.isSafeInteger(now) &&
        now >= 0,
      "invalid_acknowledgement",
      "An event identity and server timestamp are required.",
      400,
    );
    this.sql.exec(
      "UPDATE delivery_outbox SET acknowledged_at=? WHERE workspace=? AND event_id=? AND acknowledged_at IS NULL",
      now,
      workspaceId,
      eventId,
    );
  }
  approvalResults(workspaceId: string, limit = 50): ApprovalResultOutbox[] {
    ensure(
      validId(workspaceId) && Number.isSafeInteger(limit) && limit >= 1 && limit <= 100,
      "invalid_limit",
      "Use a workspace and bounded result limit.",
      400,
    );
    return this.sql
      .exec<{ body: string }>(
        "SELECT body FROM delivery_approval_results WHERE workspace=? AND acknowledged_at IS NULL ORDER BY sequence LIMIT ?",
        workspaceId,
        limit,
      )
      .toArray()
      .map((row) => JSON.parse(row.body) as ApprovalResultOutbox);
  }
  acknowledgeApprovalResult(
    workspaceId: string,
    operationId: string,
    receiptId: string,
    now: number,
  ): void {
    ensure(
      validId(workspaceId) &&
        validId(operationId) &&
        validId(receiptId) &&
        Number.isSafeInteger(now) &&
        now >= 0,
      "invalid_acknowledgement",
      "Use exact scoped approval-result identifiers and a server timestamp.",
      400,
    );
    this.sql.exec(
      "UPDATE delivery_approval_results SET acknowledged_at=? WHERE workspace=? AND operation_id=? AND receipt_id=?",
      now,
      workspaceId,
      operationId,
      receiptId,
    );
  }
}

export async function commandFingerprint(runId: string, command: FlightCommand): Promise<string> {
  if (command.type === "grant" || command.type === "dispatch")
    return requestFingerprint(runId, command.actor, {
      ...command,
      verdictId: command.proofs.verdict?.id,
      approvalIds: command.proofs.approvals.map((approval) => approval.id),
      ...(command.proofs.openApproval
        ? { approvalRequestId: command.proofs.openApproval.requestId }
        : {}),
    });
  if (command.type === "record")
    return requestFingerprint(runId, command.actor, { ...command, receiptId: command.receipt.id });
  return requestFingerprint(runId, command.actor, command);
}

/** Stable client intent: generated authorization, timestamps and mutable proof views are excluded. */
export async function requestFingerprint(
  runId: string,
  actor: Principal,
  request: {
    type: string;
    expectedVersion: number;
    legId?: string;
    subjectDigest?: string;
    verdictId?: string;
    approvalIds?: string[];
    approvalRequestId?: string;
    expectedAttempt?: number;
    receiptId?: string;
  },
): Promise<string> {
  const base = { runId, type: request.type, actor, expectedVersion: request.expectedVersion };
  if (request.type === "grant" || request.type === "dispatch")
    return digest({
      ...base,
      legId: request.legId,
      subjectDigest: request.subjectDigest,
      verdictId: request.verdictId ?? null,
      approvalIds: [...(request.approvalIds ?? [])].sort(),
      ...(request.approvalRequestId === undefined
        ? {}
        : { approvalRequestId: request.approvalRequestId }),
    });
  if (request.type === "record")
    return digest({ ...base, legId: request.legId, receiptId: request.receiptId });
  if (request.type === "retry")
    return digest({ ...base, legId: request.legId, expectedAttempt: request.expectedAttempt });
  if (request.type === "revoke") return digest({ ...base, legId: request.legId });
  return digest(base);
}
