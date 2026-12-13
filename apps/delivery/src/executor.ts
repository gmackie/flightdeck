import { DurableObject } from "cloudflare:workers";
import {
  canonical,
  DeliveryError,
  requireCondition as ensure,
  type OperationReceipt,
  validId,
} from "@flightdeckhq/delivery";
import {
  decodeExecution,
  type Execute,
  registeredTargets,
  validateExecution,
  verifyClaim,
} from "./executor-admission.ts";
import { currentEpoch, providerOperation } from "./executor-provider.ts";
import { boundedJson } from "./oauth-bridge.ts";

interface ExecutorEnv {
  JOURNAL: DurableObjectNamespace<DeploymentJournal>;
  DEPLOY_TARGETS: string;
  DEPLOY_PROVIDER?: Fetcher;
  ATLAS_STAGING_PROVIDER?: Fetcher;
  ATLAS_PRODUCTION_PROVIDER?: Fetcher;
  RUNWAY_STAGING_PROVIDER?: Fetcher;
  RUNWAY_PRODUCTION_PROVIDER?: Fetcher;
  OPEN_APPROVAL_CLEARANCE: Fetcher;
  OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN: string;
}
// Dedicated physical targets never fall back to another environment or generic provider.
function provider(env: ExecutorEnv, target: string): Fetcher {
  let binding: Fetcher | undefined;
  switch (target) {
    case "worker:atlas:staging":
      binding = env.ATLAS_STAGING_PROVIDER;
      break;
    case "worker:atlas:production":
      binding = env.ATLAS_PRODUCTION_PROVIDER;
      break;
    case "worker:runway:staging":
      binding = env.RUNWAY_STAGING_PROVIDER;
      break;
    case "worker:runway:production":
      binding = env.RUNWAY_PRODUCTION_PROVIDER;
      break;
    default:
      if (!target.startsWith("worker:")) binding = env.DEPLOY_PROVIDER;
  }
  ensure(binding, "missing_provider", "Missing private provider binding.", 503);
  return binding;
}
type Operation = { target: string; payload: string; admitted: number; receipt: string | null };
const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "cache-control": "no-store" } });
const missing = () => reply({ error: "not_found" }, 404);
function state(operationId: string, op: Operation) {
  const receipt = op.receipt && JSON.parse(op.receipt);
  return receipt
    ? reply({ operationId, status: receipt.status, receipt })
    : reply({ operationId, status: "running" });
}

// One namespace and one journal for all workspaces. An operation ID maps to
// exactly one payload. Each physical provider target has one durable owner.
export class DeploymentJournal extends DurableObject<ExecutorEnv> {
  private readonly sql = this.ctx.storage.sql;
  constructor(ctx: DurableObjectState, env: ExecutorEnv) {
    super(ctx, env);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS targets(target TEXT PRIMARY KEY, owner TEXT UNIQUE NOT NULL, active TEXT, epoch INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY, workspace TEXT NOT NULL, target TEXT NOT NULL,
        payload TEXT NOT NULL, admitted INTEGER NOT NULL, receipt TEXT);
      CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, operation TEXT NOT NULL, body TEXT NOT NULL);
    `);
  }
  private operation(id: string, workspace: string) {
    return this.sql
      .exec<Operation>(
        "SELECT target,payload,admitted,receipt FROM operations WHERE id=? AND workspace=?",
        id,
        workspace,
      )
      .toArray()[0];
  }
  private target(target: string, owner: string) {
    const row = this.sql
      .exec<{ owner: string; target: string; active: string | null; epoch: number }>(
        "SELECT * FROM targets WHERE target=? OR owner=?",
        target,
        owner,
      )
      .toArray()[0];
    ensure(
      !row || (row.owner === owner && row.target === target),
      "target_owned",
      "Target already registered.",
    );
    return row;
  }
  private async submit(request: Request) {
    let input: Execute;
    try {
      input = decodeExecution(await boundedJson(new Response(request.body), 131072));
    } catch {
      return reply({ error: "invalid_request" }, 400);
    }
    const { operationId, workspaceId, subject } = input;
    const payload = canonical(input);
    const prior = this.operation(operationId, workspaceId);
    if (prior) {
      ensure(prior.payload === payload, "operation_conflict", "Conflicting execution.");
      return state(operationId, prior);
    }
    ensure(subject.environment, "missing_environment", "Missing environment.", 400);
    const owner = canonical([workspaceId, subject.environment.id]);
    const registration = (await registeredTargets(this.env.DEPLOY_TARGETS)).get(owner);
    if (!registration) return missing();
    await validateExecution(input, registration);
    const target = registration.targetId;
    const epoch = await currentEpoch(
      provider(this.env, target),
      target,
      workspaceId,
      subject.environment.id,
    );
    ensure(epoch === subject.environment.epoch, "epoch_mismatch", "Target changed.");
    await verifyClaim(this.env, input, registration);
    const admitted = Date.now();
    const previous = this.ctx.storage.transactionSync(() => {
      const existing = this.operation(operationId, workspaceId);
      if (existing) {
        ensure(existing.payload === payload, "operation_conflict", "Conflicting execution.");
        return existing;
      }
      const row = this.target(target, owner);
      ensure(
        !row?.active && (!row || epoch >= row.epoch) && input.approvalClaim.expiresAt > admitted,
        "target_fenced",
        "Reconcile target before deploying.",
      );
      ensure(
        !this.sql.exec("SELECT 1 FROM operations WHERE id=?", operationId).toArray().length,
        "operation_conflict",
        "Conflicting execution.",
      );
      this.sql.exec(
        "INSERT INTO operations(id,workspace,target,payload,admitted) VALUES(?,?,?,?,?)",
        operationId,
        workspaceId,
        target,
        payload,
        admitted,
      );
      this.sql.exec(
        `INSERT INTO targets(target,owner,active,epoch) VALUES(?,?,?,?)
        ON CONFLICT(target) DO UPDATE SET active=excluded.active,epoch=excluded.epoch`,
        target,
        owner,
        operationId,
        epoch,
      );
    });
    if (previous) return state(operationId, previous);
    // Cloudflare's storage output gate holds the outbound request until the
    // transaction commits. The provider must enforce the same epoch atomically.
    return this.observe(input, { target, payload, admitted, receipt: null }, true);
  }
  private async observe(input: Execute, op: Operation, submit: boolean) {
    const { operationId, workspaceId } = input;
    const observed = await providerOperation(
      provider(this.env, op.target),
      op.target,
      input,
      op.admitted,
      submit,
    );
    return this.ctx.storage.transactionSync(() => {
      const current = this.operation(operationId, workspaceId)!;
      const previous: OperationReceipt | null = current.receipt && JSON.parse(current.receipt);
      if (!observed || (previous && previous.status !== "unknown"))
        return state(operationId, current);
      if (previous) {
        ensure(
          previous.externalReference === observed.externalReference &&
            observed.observedAt >= previous.observedAt &&
            (previous.effects !== "applied" || observed.effects === "applied"),
          "receipt_conflict",
          "Conflicting readback.",
        );
      }
      const body = canonical(observed);
      const prior = this.sql
        .exec<{ body: string }>("SELECT body FROM receipts WHERE id=?", observed.id)
        .toArray()[0];
      if (prior) {
        ensure(prior.body === body, "receipt_conflict", "Receipt IDs are immutable.");
        return state(operationId, current);
      }
      this.sql.exec(
        "INSERT INTO receipts(id,operation,body) VALUES(?,?,?)",
        observed.id,
        operationId,
        body,
      );
      this.sql.exec("UPDATE operations SET receipt=? WHERE id=?", body, operationId);
      if (observed.status === "succeeded" || observed.effects === "none") {
        this.sql.exec(
          "UPDATE targets SET active=NULL,epoch=epoch+? WHERE target=? AND active=?",
          observed.status === "succeeded" ? 1 : 0,
          op.target,
          operationId,
        );
      }
      return state(operationId, { ...current, receipt: body });
    });
  }
  private async read(path: string) {
    const segments = path.split("/").slice(1).map(decodeURIComponent);
    const [version, scope, workspace, kind, id, collection, receiptId] = segments;
    if (version !== "v1" || scope !== "workspaces" || !validId(workspace) || !validId(id))
      return missing();
    if (kind === "environments" && segments.length === 5) {
      const owner = canonical([workspace, id]);
      const target = (await registeredTargets(this.env.DEPLOY_TARGETS)).get(owner);
      if (!target) return missing();
      const epoch = await currentEpoch(
        provider(this.env, target.targetId),
        target.targetId,
        workspace,
        id,
      );
      const row = this.target(target.targetId, owner);
      ensure(
        !row?.active && (!row || epoch >= row.epoch),
        "target_fenced",
        "Target awaiting reconciliation.",
      );
      return reply({ id, epoch });
    }
    if (kind !== "operations") return missing();
    const op = this.operation(id, workspace);
    if (!op) return missing();
    if (segments.length === 7 && collection === "receipts" && validId(receiptId)) {
      const row = this.sql
        .exec<{ body: string }>(
          "SELECT body FROM receipts WHERE operation=? AND id=?",
          id,
          receiptId,
        )
        .toArray()[0];
      return row ? reply(JSON.parse(row.body)) : missing();
    }
    if (segments.length !== 5) return missing();
    if (op.receipt && JSON.parse(op.receipt).status !== "unknown") return state(id, op);
    return this.observe(JSON.parse(op.payload), op, false);
  }
  async fetch(request: Request) {
    try {
      const url = new URL(request.url);
      if (url.origin !== "https://flightdeck-executor.internal" || url.search || url.hash)
        return missing();
      if (request.method === "GET") return await this.read(url.pathname);
      if (
        request.method === "POST" &&
        url.pathname === "/v1/operations" &&
        request.headers.get("content-type") === "application/json"
      )
        return await this.submit(request);
      return missing();
    } catch (error) {
      if (error instanceof DeliveryError) return reply({ error: error.code }, error.status);
      return reply({ error: "executor_unavailable" }, 503);
    }
  }
}
export default {
  fetch(request: Request, env: ExecutorEnv) {
    return env.JOURNAL.get(env.JOURNAL.idFromName("deployments-v1")).fetch(request);
  },
} satisfies ExportedHandler<ExecutorEnv>;
