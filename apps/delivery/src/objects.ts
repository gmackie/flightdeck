import { DurableObject } from "cloudflare:workers";
import {
  type ApprovalPendingDetails,
  type ClearanceReadInput,
  type ClearanceRequestInput,
  type ClientCommand,
  DeliveryError,
  DeliveryService,
  digest,
  requireCondition as ensure,
  type FlightInputs,
  type OperationIntent,
  type OperationReceipt,
  type PlanInput,
  SqlFlightStore,
  validId,
} from "@flightdeckhq/delivery";
import { authorizeSecretPlanning } from "./auth.ts";
import type { AuthContext, DeliveryEnv } from "./bindings.ts";
import { workspaceCatalog } from "./catalog-import.ts";
import {
  type ExecutionRequest,
  executionCatalog,
  executionPlan,
  fleetAdoptionPreview,
  forgeGraphImportPreview,
} from "./execution.ts";
import { kanbangerAccess } from "./hosted.ts";
import { inspectManifest, type ManifestLegRequest, previewManifestLeg } from "./manifests.ts";
import {
  decryptSession,
  type EncryptedRecord,
  encryptSession,
  type OAuthRecord,
} from "./oauth-bridge.ts";
import { recordApprovalExecution } from "./openapproval.ts";
import { deliveryPorts, dispatchOperation } from "./providers.ts";
import { previewSecretIntake } from "./secret-intake.ts";

export type RpcOperation =
  | { type: "listPlans" | "listRuns" | "status" }
  | { type: "executionProviders" }
  | { type: "executionPlan"; input: ExecutionRequest }
  | { type: "fleetAdoptionPreview"; providerId: string }
  | { type: "catalogRead" }
  | { type: "catalogImport"; input: { handoff: string; forgejo: string } }
  | { type: "forgeGraphImportPreview"; configuration: unknown }
  | { type: "manifestInspect"; manifest: unknown }
  | { type: "manifestLegPlan"; input: ManifestLegRequest }
  | { type: "secretIntakePreview"; input: unknown }
  | { type: "getPlan"; id: string; revision: string }
  | { type: "publish"; plan: PlanInput }
  | { type: "getRun"; runId: string }
  | {
      type: "start";
      input: { planId: string; planRevision: string; runId: string; inputs: FlightInputs };
      commandId: string;
    }
  | { type: "binding"; runId: string; legId: string }
  | { type: "clearanceRequest"; runId: string; input: ClearanceRequestInput; commandId: string }
  | { type: "clearanceGet"; runId: string; input: ClearanceReadInput }
  | { type: "command"; runId: string; command: ClientCommand; commandId: string }
  | {
      type: "record";
      runId: string;
      legId: string;
      receiptId: string;
      expectedVersion: number;
      commandId: string;
    }
  | { type: "events"; runId: string; after: number }
  | { type: "fleetRead" }
  | { type: "fleetEvents"; after: number }
  | { type: "fleetSamples"; runnerId: string; limit: number };
export type RpcEnvelope =
  | { ok: true; value: unknown }
  | {
      ok: false;
      error: { code: string; message: string; status: number; details?: ApprovalPendingDetails };
    };
const failure = (error: unknown): RpcEnvelope =>
  error instanceof DeliveryError
    ? {
        ok: false,
        error: {
          code: error.code,
          message: error.message,
          status: error.status,
          ...(error.details ? { details: error.details } : {}),
        },
      }
    : {
        ok: false,
        error: {
          code: "delivery_unavailable",
          message: "The delivery operation could not be completed. Retry with the same command ID.",
          status: 503,
        },
      };

/** A workspace coordinator gives SQL-atomic environment ownership across its flights. */
export class DeliveryCoordinator extends DurableObject<DeliveryEnv> {
  readonly store: SqlFlightStore;
  private pumping: Promise<void> | null = null;
  constructor(ctx: DurableObjectState, env: DeliveryEnv) {
    super(ctx, env);
    this.store = new SqlFlightStore(ctx.storage.sql, ctx.storage);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS runway_catalog (revision TEXT PRIMARY KEY, receipt TEXT NOT NULL, payload TEXT NOT NULL)",
    );
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS delivery_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    );
  }
  private scope(workspaceId: string): void {
    ensure(validId(workspaceId), "invalid_workspace", "Use a valid workspace identity.", 400);
    const row = this.ctx.storage.sql
      .exec<{ value: string }>("SELECT value FROM delivery_meta WHERE key='workspace'")
      .toArray()[0];
    if (row)
      ensure(
        row.value === workspaceId,
        "workspace_mismatch",
        "This coordinator belongs to another workspace.",
        403,
      );
    else
      this.ctx.storage.sql.exec(
        "INSERT INTO delivery_meta(key,value) VALUES('workspace',?)",
        workspaceId,
      );
  }
  private workspace(): string | null {
    return (
      this.ctx.storage.sql
        .exec<{ value: string }>("SELECT value FROM delivery_meta WHERE key='workspace'")
        .toArray()[0]?.value ?? null
    );
  }
  async call(
    auth: AuthContext,
    workspaceId: string,
    operation: RpcOperation,
  ): Promise<RpcEnvelope> {
    try {
      // RPC is only exposed through this Worker's private DO binding. The Worker
      // authenticates the request; Gatekeeper independently verifies the PDP token.
      this.scope(workspaceId);
      const service = new DeliveryService(
        deliveryPorts(this.env, auth, this.store, () => this.wake()),
      );
      const actor = auth.actor;
      let value: unknown;
      switch (operation.type) {
        case "listPlans":
          value = await service.listPlans(actor, workspaceId);
          break;
        case "getPlan":
          value = await service.getPlan(actor, workspaceId, operation.id, operation.revision);
          break;
        case "publish":
          value = await service.publish(actor, workspaceId, operation.plan);
          break;
        case "listRuns":
          value = await service.listRuns(actor, workspaceId);
          break;
        case "getRun":
          value = await service.getRun(actor, workspaceId, operation.runId);
          break;
        case "start":
          value = await service.start(actor, workspaceId, operation.input, operation.commandId);
          break;
        case "binding":
          value = await service.binding(actor, workspaceId, operation.runId, operation.legId);
          break;
        case "clearanceRequest":
          value = await service.requestClearance(
            actor,
            workspaceId,
            operation.runId,
            operation.input,
            operation.commandId,
          );
          break;
        case "clearanceGet":
          value = await service.getClearance(actor, workspaceId, operation.runId, operation.input);
          break;
        case "command":
          value = await service.command(
            actor,
            workspaceId,
            operation.runId,
            operation.command,
            operation.commandId,
          );
          break;
        case "record":
          value = await service.record(
            actor,
            workspaceId,
            operation.runId,
            operation.legId,
            operation.receiptId,
            operation.expectedVersion,
            operation.commandId,
          );
          break;
        case "events":
          value = await service.events(actor, workspaceId, operation.runId, operation.after);
          break;
        case "fleetRead":
          await service.listRuns(actor, workspaceId);
          value = await this.env.RUNNER_FLEET.get(
            this.env.RUNNER_FLEET.idFromName(workspaceId),
          ).read(workspaceId);
          break;
        case "fleetEvents":
          await service.listRuns(actor, workspaceId);
          value = await this.env.RUNNER_FLEET.get(
            this.env.RUNNER_FLEET.idFromName(workspaceId),
          ).events(workspaceId, operation.after);
          break;
        case "fleetSamples":
          await service.listRuns(actor, workspaceId);
          value = await this.env.RUNNER_FLEET.get(
            this.env.RUNNER_FLEET.idFromName(workspaceId),
          ).samples(workspaceId, operation.runnerId, operation.limit);
          break;
        case "executionProviders":
          await service.listRuns(actor, workspaceId);
          value = executionCatalog(this.env, workspaceId);
          break;
        case "executionPlan":
          await service.listRuns(actor, workspaceId);
          value = await executionPlan(this.env, workspaceId, operation.input);
          break;
        case "catalogRead":
        case "catalogImport":
          value = await workspaceCatalog(
            this.env,
            this.ctx.storage.sql,
            auth,
            workspaceId,
            operation.type === "catalogImport" ? operation.input : undefined,
          );
          break;
        case "forgeGraphImportPreview":
          await service.listRuns(actor, workspaceId);
          value = await forgeGraphImportPreview(workspaceId, operation.configuration);
          break;
        case "fleetAdoptionPreview":
          await service.listRuns(actor, workspaceId);
          value = await fleetAdoptionPreview(this.env, workspaceId, operation.providerId);
          break;
        case "manifestInspect":
          await service.listRuns(actor, workspaceId);
          value = await inspectManifest(workspaceId, operation.manifest);
          break;
        case "manifestLegPlan":
          await service.listRuns(actor, workspaceId);
          value = await previewManifestLeg(this.env, workspaceId, operation.input);
          break;
        case "secretIntakePreview":
          await authorizeSecretPlanning(auth, workspaceId, {
            origin: this.env.GATEKEEPER_ORIGIN,
            resources: this.env.FLIGHTDECK_GATEKEEPER_RESOURCES,
            binding: this.env.GATEKEEPER,
          });
          value = await previewSecretIntake(this.env, workspaceId, operation.input);
          break;
        case "status":
          await service.listRuns(actor, workspaceId);
          value = {
            workspaceId,
            activeOperations: this.store.operations(workspaceId, 100).length,
            pendingEvents: this.store.outbox(workspaceId, 100).length,
            kanbangerConfigured: Boolean(kanbangerAccess(this.env, workspaceId)),
            executorConnected: !!this.env.EXECUTOR,
            bazelExecutorConnected: !!this.env.BAZEL_EXECUTOR,
            verificationConnected: !!this.env.VERIFY,
            approvalConnected: !!this.env.OPEN_APPROVAL_CLEARANCE,
            eventSinkConnected: !!this.env.EVENTS,
          };
          break;
      }
      return { ok: true, value };
    } catch (error) {
      return failure(error);
    }
  }
  async wake(): Promise<void> {
    await this.ctx.storage.setAlarm(Date.now() + 1000);
    this.ctx.waitUntil(this.pump());
  }
  async alarm(): Promise<void> {
    await this.pump();
  }
  private pump(): Promise<void> {
    if (this.pumping) return this.pumping;
    this.pumping = this.drain().finally(() => {
      this.pumping = null;
    });
    return this.pumping;
  }
  private async observe(
    operation: OperationIntent,
    status: "failed" | "unknown",
    details: string,
  ): Promise<OperationReceipt> {
    const body = {
      id: `bridge-observation:${crypto.randomUUID()}`,
      operationId: operation.id,
      workspaceId: operation.workspaceId,
      runId: operation.runId,
      legId: operation.legId,
      attempt: operation.attempt,
      subjectDigest: operation.subjectDigest,
      adapter: operation.subject.leg.adapter,
      status,
      observedAt: Date.now(),
      artifact: operation.subject.artifact,
      environmentEpoch: operation.subject.environment?.epoch ?? null,
      externalReference: `executor-operation:${operation.id}`,
      details,
      effects: status === "failed" ? ("none" as const) : ("unknown" as const),
    };
    return { ...body, digest: await digest(body) };
  }
  private async record(operation: OperationIntent, receipt: OperationReceipt): Promise<void> {
    const run = this.store.run(operation.workspaceId, operation.runId);
    const leg = run.legs.find((leg) => leg.id === operation.legId);
    if (
      leg?.current.receipt?.digest === receipt.digest ||
      !["running", "unknown"].includes(leg?.current.status ?? "")
    )
      return;
    await this.store.execute(operation.workspaceId, operation.runId, {
      type: "record",
      commandId: `observe:${receipt.digest.slice(7)}`,
      expectedVersion: run.version,
      legId: operation.legId,
      receipt,
      actor: { issuer: this.env.FLIGHTDECK_ORIGIN, subject: "flightdeck-execution-bridge" },
      now: Date.now(),
    });
  }
  private async drain(): Promise<void> {
    const workspaceId = this.workspace();
    if (!workspaceId) return;
    // Persist a recovery wake before any external I/O. A crash resumes with GET,
    // because the operation claim is already durable and never issues POST twice.
    await this.ctx.storage.setAlarm(Date.now() + 15_000);
    for (const operation of this.store.operations(workspaceId)) {
      let claim;
      try {
        claim = this.store.claimOperation(workspaceId, operation.id, Date.now());
      } catch (error) {
        if (error instanceof DeliveryError && error.code === "operation_not_dispatchable") {
          await this.record(
            operation,
            await this.observe(
              operation,
              "failed",
              "Execution admission closed before the operation was claimed. No external request was sent.",
            ),
          );
          continue;
        }
        throw error;
      }
      try {
        const receipt = await dispatchOperation(this.env, claim.operation, claim.claimed, () => {
          const current = this.store.run(workspaceId, operation.runId);
          const leg = current.legs.find((item) => item.id === operation.legId)?.current;
          const now = Date.now();
          ensure(
            current.status === "running" &&
              leg?.status === "running" &&
              leg.operationId === operation.id &&
              leg.clearance?.status === "consumed" &&
              leg.clearance.subjectDigest === operation.subjectDigest &&
              leg.clearance.expiresAt > now &&
              (leg.clearance.authorizationExpiresAt ?? 0) > now,
            "operation_not_dispatchable",
            "Current flight state or authorization closed before external dispatch.",
          );
        });
        if (receipt) await this.record(operation, receipt);
      } catch (error) {
        if (
          error instanceof DeliveryError &&
          [
            "operation_not_dispatchable",
            "approval_dispatch_blocked",
            "specification_dispatch_blocked",
          ].includes(error.code)
        ) {
          await this.record(
            operation,
            await this.observe(
              operation,
              "failed",
              "Current specification, approval or local admission could not be confirmed before dispatch. No external execution request was sent.",
            ),
          );
          continue;
        }
        // Missing response is never success and never permission to issue POST again.
        const run = this.store.run(workspaceId, operation.runId);
        if (run.legs.find((leg) => leg.id === operation.legId)?.current.status !== "unknown")
          await this.record(
            operation,
            await this.observe(
              operation,
              "unknown",
              "The bridge could not establish the executor outcome. The environment remains fenced until authoritative readback resolves it.",
            ),
          );
      }
    }
    const blockedApprovals = new Set<string>();
    for (const entry of this.store.approvalResults(workspaceId, 50)) {
      if (blockedApprovals.has(entry.operation.id)) continue;
      try {
        await recordApprovalExecution(this.env, entry.operation, entry.receipt);
        this.store.acknowledgeApprovalResult(
          workspaceId,
          entry.operation.id,
          entry.receipt.id,
          Date.now(),
        );
      } catch (error) {
        blockedApprovals.add(entry.operation.id);
        if (
          error instanceof DeliveryError &&
          ["approval_authority_unavailable", "approval_bridge_not_configured"].includes(error.code)
        )
          break;
      }
    }
    if (this.env.EVENTS)
      for (const event of this.store.outbox(workspaceId, 50)) {
        try {
          const response = await this.env.EVENTS.fetch(
            new Request("https://flightdeck-events.internal/v1/events", {
              method: "POST",
              headers: { "content-type": "application/json", "idempotency-key": event.id },
              body: JSON.stringify({ producer: "flightdeck", event }),
              signal: AbortSignal.timeout(10_000),
              redirect: "manual",
            }),
          );
          if (!response.ok) break;
          this.store.acknowledge(workspaceId, event.id, Date.now());
        } catch {
          break;
        }
      }
    if (
      !this.store.operations(workspaceId, 1).length &&
      !this.store.approvalResults(workspaceId, 1).length &&
      (!this.env.EVENTS || !this.store.outbox(workspaceId, 1).length)
    )
      await this.ctx.storage.deleteAlarm();
  }
}

/** One isolated encrypted record per unpredictable session identifier. */
export class DeliverySessions extends DurableObject<DeliveryEnv> {
  async put(id: string, value: OAuthRecord): Promise<void> {
    ensure(
      /^[A-Za-z0-9_-]{43}$/.test(id) && value.expiresAt > Date.now(),
      "invalid_session",
      "Invalid session identity or expiry.",
      400,
    );
    ensure(
      this.env.SESSION_ENCRYPTION_KEY,
      "session_key_missing",
      "Configure the session encryption secret.",
      503,
    );
    const ciphertext = await encryptSession(id, value, this.env.SESSION_ENCRYPTION_KEY);
    await this.ctx.storage.put("record", ciphertext);
    await this.ctx.storage.setAlarm(value.expiresAt);
  }
  async get(id: string): Promise<OAuthRecord | null> {
    const record = await this.ctx.storage.get<EncryptedRecord>("record");
    if (!record || record.expiresAt <= Date.now()) return null;
    ensure(
      this.env.SESSION_ENCRYPTION_KEY,
      "session_key_missing",
      "Configure the session encryption secret.",
      503,
    );
    return decryptSession(id, record, this.env.SESSION_ENCRYPTION_KEY);
  }
  async take(id: string): Promise<OAuthRecord | null> {
    const record = await this.ctx.storage.transaction(async (storage) => {
      const value = await storage.get<EncryptedRecord>("record");
      await storage.delete("record");
      return value;
    });
    if (!record || record.expiresAt <= Date.now()) return null;
    ensure(
      this.env.SESSION_ENCRYPTION_KEY,
      "session_key_missing",
      "Configure the session encryption secret.",
      503,
    );
    return decryptSession(id, record, this.env.SESSION_ENCRYPTION_KEY);
  }
  async delete(_id: string): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
