import { DurableObject } from "cloudflare:workers";
import {
  canonical,
  DeliveryError,
  digest,
  requireCondition as ensure,
  type OperationReceipt,
  validId,
} from "@flightdeckhq/delivery";
import {
  decodeExecution,
  type Execute,
  validateExecution,
  verifyClaim,
} from "./executor-admission.ts";
import { boundedJson } from "./oauth-bridge.ts";
import { cloudflare, matchesFlight, type Registration, registration } from "./worker-promotion.ts";

interface Env {
  PROMOTIONS: DurableObjectNamespace<WorkerPromotions>;
  STAGE: string;
  PROMOTION: string;
  DEPLOY_TARGETS: string;
  CF_DEPLOY_TOKEN: string;
  OPEN_APPROVAL_CLEARANCE: Fetcher;
  OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN: string;
}

type Job = {
  id: string;
  pin: string;
  payload: string;
  receipt: string | null;
  seen: number | null;
  deployment: string | null;
};

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
function result(r: Registration, job: Job) {
  const input: Execute = JSON.parse(job.payload);
  const receipt = job.receipt && JSON.parse(job.receipt);
  return reply({
    targetId: r.pin.targetId,
    workspaceId: input.workspaceId,
    operationId: job.id,
    subjectDigest: input.subjectDigest,
    status: receipt ? receipt.status : "running",
    ...(receipt ? { receipt } : {}),
  });
}

// Keep the namespace and singleton stable. A target must have exactly one credentialed writer.
// Persist the lock BEFORE the remote call. No redelivery, even if the response was lost.
export class WorkerPromotions extends DurableObject<Env> {
  private readonly sql = this.ctx.storage.sql;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS ownership(
        physical TEXT PRIMARY KEY, owner TEXT UNIQUE NOT NULL, epoch INTEGER NOT NULL,
        deployment TEXT NOT NULL, active TEXT);
      CREATE TABLE IF NOT EXISTS jobs(
        id TEXT PRIMARY KEY, pin TEXT NOT NULL, payload TEXT NOT NULL, receipt TEXT, seen INTEGER, deployment TEXT);
    `);
  }
  private job(id: string) {
    return this.sql.exec<Job>("SELECT * FROM jobs WHERE id=?", id).toArray()[0];
  }
  private owner(r: Registration) {
    const owner = canonical([r.pin.targetId, r.workspaceId, r.environmentId]);
    const rows = this.sql
      .exec<{
        physical: string;
        owner: string;
        epoch: number;
        deployment: string;
        active: string | null;
      }>("SELECT * FROM ownership WHERE physical=? OR owner=?", r.physical, owner)
      .toArray();
    const [row] = rows;
    ensure(
      !row || (rows.length === 1 && row.physical === r.physical && row.owner === owner),
      "owner_changed",
      "Target ownership requires reconciliation.",
    );
    return { owner, row };
  }
  private async epoch(r: Registration) {
    const current = await cloudflare(r, this.env.CF_DEPLOY_TOKEN).current();
    const { row } = this.owner(r);
    ensure(
      !row?.active && current.deployment === (row?.deployment ?? r.pin.deployment),
      "target_fenced",
      "Target readback differs.",
    );
    return reply({
      targetId: r.pin.targetId,
      workspaceId: r.workspaceId,
      environmentId: r.environmentId,
      epoch: row?.epoch ?? r.pin.epoch,
    });
  }
  private async submit(r: Registration, request: Request) {
    const { targetId, ...raw } = await boundedJson(new Response(request.body), 131072);
    const input = decodeExecution(raw);
    const { operationId: id } = input;
    ensure(
      targetId === r.pin.targetId && request.headers.get("idempotency-key") === id,
      "wrong_operation",
      "Wrong target or operation.",
    );
    const payload = canonical(input);
    const pin = await digest(r.pin);
    const prior = this.job(id);
    if (prior) {
      ensure(
        prior.payload === payload && prior.pin === pin,
        "operation_conflict",
        "Operation changed.",
      );
      return result(r, prior);
    }
    await validateExecution(input, r.target);
    matchesFlight(input, r);
    const api = cloudflare(r, this.env.CF_DEPLOY_TOKEN);
    const marker = "runway:" + (await digest({ id, pin, subject: input.subjectDigest }));
    await api.validateVersion();
    await verifyClaim(this.env, input, r.target);
    const current = await api.current();
    ensure(
      current.deployment === r.pin.deployment && current.version !== r.pin.candidateVersion,
      "deployment_changed",
      "Previous deployment changed.",
    );
    const existing = this.ctx.storage.transactionSync(() => {
      const duplicate = this.job(id);
      if (duplicate) {
        ensure(
          duplicate.payload === payload && duplicate.pin === pin,
          "operation_conflict",
          "Operation changed.",
        );
        return duplicate;
      }
      const { owner, row } = this.owner(r);
      ensure(
        !row || (!row.active && row.epoch === r.pin.epoch && row.deployment === current.deployment),
        "target_fenced",
        "Target not available.",
      );
      ensure(input.approvalClaim.expiresAt > Date.now(), "expired_claim", "Approval expired.");
      this.sql.exec("INSERT INTO jobs(id,pin,payload) VALUES(?,?,?)", id, pin, payload);
      this.sql.exec(
        `INSERT INTO ownership(physical,owner,epoch,deployment,active) VALUES(?,?,?,?,?)
        ON CONFLICT(physical) DO UPDATE SET active=excluded.active`,
        r.physical,
        owner,
        r.pin.epoch,
        current.deployment,
        id,
      );
    });
    if (!existing) {
      // An uncertain result can only be reconciled from native deployment history.
      // The provider response alone can never settle a Runway operation.
      try {
        await api.promote(marker);
      } catch {
        /* leave fenced */
      }
    }
    return result(r, this.job(id)!);
  }
  private async observe(r: Registration, id: string) {
    const job = this.job(id);
    ensure(
      job && job.pin === (await digest(r.pin)),
      "unknown_operation",
      "Unknown operation.",
      404,
    );
    if (job.receipt) return result(r, job);
    const input: Execute = JSON.parse(job.payload);
    const api = cloudflare(r, this.env.CF_DEPLOY_TOKEN);
    const current = await api.current();
    if (current.deployment === r.pin.deployment) return result(r, job);
    const marker = "runway:" + (await digest({ id, pin: job.pin, subject: input.subjectDigest }));
    ensure(
      current.marker === marker &&
        current.previous === r.pin.deployment &&
        current.version === r.pin.candidateVersion &&
        (!job.deployment || job.deployment === current.deployment),
      "unconfirmed_effect",
      "Reconcile the native deployment.",
    );
    await api.validateVersion();
    if (!(await api.healthy())) {
      this.sql.exec("UPDATE jobs SET seen=NULL WHERE id=? AND receipt IS NULL", id);
      return result(r, job);
    }
    const observedAt = Date.now();
    if (job.seen === null || observedAt - job.seen > 30000) {
      this.sql.exec(
        "UPDATE jobs SET seen=?,deployment=? WHERE id=? AND receipt IS NULL AND seen IS ?",
        observedAt,
        current.deployment,
        id,
        job.seen,
      );
      return result(r, job);
    }
    if (observedAt - job.seen < 1000) return result(r, job);
    const confirmed = await api.current();
    ensure(
      confirmed.deployment === current.deployment && confirmed.version === current.version,
      "target_changed",
      "Target changed during verification.",
    );
    const { workspaceId, subjectDigest, subject } = input;
    const body: Omit<OperationReceipt, "digest"> = {
      id: "cloudflare:" + current.deployment,
      operationId: id,
      workspaceId,
      subjectDigest,
      runId: subject.runId,
      legId: subject.leg.id,
      attempt: subject.leg.attempt,
      adapter: subject.leg.adapter,
      status: "succeeded",
      effects: "applied",
      artifact: subject.artifact,
      environmentEpoch: r.pin.epoch,
      externalReference: current.deployment,
      observedAt,
      details: canonical({
        phase: "verified",
        cloudflareVersionId: current.version,
        previousDeployment: r.pin.deployment,
        releasePin: job.pin,
        firstHealthyAt: job.seen,
      }),
    };
    const receipt = canonical({ ...body, digest: await digest(body) });
    return this.ctx.storage.transactionSync(() => {
      const stored = this.job(id)!;
      if (!stored.receipt) {
        ensure(
          this.owner(r).row?.active === id &&
            stored.seen === job.seen &&
            stored.deployment === current.deployment,
          "observation_changed",
          "Recheck the observation.",
        );
        this.sql.exec("UPDATE jobs SET receipt=? WHERE id=?", receipt, id);
        this.sql.exec(
          "UPDATE ownership SET deployment=?,epoch=epoch+1,active=NULL WHERE physical=? AND active=?",
          current.deployment,
          r.physical,
          id,
        );
      }
      return result(r, this.job(id)!);
    });
  }
  async fetch(request: Request) {
    try {
      const r = await registration(this.env);
      const base =
        "https://runway-deploy-provider.internal/v1/targets/" + encodeURIComponent(r.pin.targetId);
      if (request.url === base && request.method === "GET") return await this.epoch(r);
      if (
        request.url === base + "/operations" &&
        request.method === "POST" &&
        request.headers.get("content-type") === "application/json"
      )
        return await this.submit(r, request);
      const prefix = base + "/operations/";
      if (request.url.startsWith(prefix) && request.method === "GET") {
        const id = decodeURIComponent(request.url.slice(prefix.length));
        if (validId(id) && request.url === prefix + encodeURIComponent(id))
          return await this.observe(r, id);
      }
      return reply({ error: "not_found" }, 404);
    } catch (error) {
      if (error instanceof DeliveryError) return reply({ error: error.code }, error.status);
      return reply({ error: "promotion_unavailable" }, 503);
    }
  }
}

export default {
  fetch(request: Request, env: Env) {
    return env.PROMOTIONS.get(env.PROMOTIONS.idFromName("worker-promotions-v1")).fetch(request);
  },
} satisfies ExportedHandler<Env>;
