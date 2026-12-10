import { DurableObject } from "cloudflare:workers";
import {
  activateRunner,
  beginRunnerOperation,
  changeRunnerAdmission,
  createRunnerFleet,
  requireCondition as ensure,
  listRunnerFleet,
  type RunnerFleetEvent,
  type RunnerFleetState,
  type RunnerMetrics,
  type RunnerRequirements,
  type RunnerSpec,
  reconcileRunnerFleet,
  recordRunnerHeartbeat,
  registerRunner,
  releaseRunnerReservation,
  renewRunnerReservation,
  reserveRunner,
  validId,
} from "@flightdeckhq/delivery";
import type { DeliveryEnv } from "./bindings.ts";

type FleetStateRow = { revision: number; value: string };
type FleetSample = { observedAt: number; metrics: RunnerMetrics };

/**
 * SQLite-backed single-writer coordination for a bounded workspace runner pool.
 *
 * RPC methods are INTERNAL service capabilities only: host provisioning,
 * heartbeat and reservation must be invoked by an independently trusted
 * runner transport/dispatch authority that authenticates identity/generation
 * and verifies cleanup receipts. No unauthenticated public runner ingress.
 */
export class RunnerFleetCoordinator extends DurableObject<DeliveryEnv> {
  constructor(ctx: DurableObjectState, env: DeliveryEnv) {
    super(ctx, env);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS runner_fleet (workspace TEXT PRIMARY KEY, revision INTEGER NOT NULL, value TEXT NOT NULL)",
    );
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS runner_fleet_events (sequence INTEGER PRIMARY KEY, recorded_at INTEGER NOT NULL, value TEXT NOT NULL)",
    );
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS runner_fleet_samples (runner_id TEXT NOT NULL, observed_at INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY(runner_id, observed_at))",
    );
    ctx.storage.sql.exec(
      "CREATE INDEX IF NOT EXISTS runner_fleet_samples_time ON runner_fleet_samples(observed_at)",
    );
  }

  private load(workspaceId: string): RunnerFleetState {
    ensure(validId(workspaceId), "invalid_workspace", "A valid workspace ID is required.", 400);
    const row = this.ctx.storage.sql
      .exec<FleetStateRow>("SELECT revision, value FROM runner_fleet LIMIT 1")
      .toArray()[0];
    if (!row) return createRunnerFleet(workspaceId);
    const state = JSON.parse(row.value) as RunnerFleetState;
    ensure(
      state.workspaceId === workspaceId &&
        state.schemaVersion === 1 &&
        state.revision === row.revision,
      "runner_workspace_mismatch",
      "This runner fleet belongs to a different workspace or storage revision.",
      409,
    );
    return state;
  }

  private commit(
    previous: RunnerFleetState,
    state: RunnerFleetState,
    sample?: { id: string; at: number; metrics: RunnerMetrics },
  ): void {
    if (state.revision === previous.revision) return;
    ensure(
      state.revision > previous.revision && state.workspaceId === previous.workspaceId,
      "runner_revision_conflict",
      "Runner fleet revisions must be monotonic and scoped to one workspace.",
      409,
    );
    this.ctx.storage.transactionSync(() => {
      const current = this.ctx.storage.sql
        .exec<FleetStateRow>("SELECT revision, value FROM runner_fleet LIMIT 1")
        .toArray()[0];
      ensure(
        (current?.revision ?? 0) === previous.revision &&
          (!current ||
            (JSON.parse(current.value) as RunnerFleetState).workspaceId === state.workspaceId),
        "runner_revision_conflict",
        "A concurrent fleet update changed the expected state.",
        409,
      );
      for (const event of state.events) {
        if (event.sequence <= previous.revision) continue;
        this.ctx.storage.sql.exec(
          "INSERT INTO runner_fleet_events(sequence, recorded_at, value) VALUES(?, ?, ?)",
          event.sequence,
          event.recordedAt,
          JSON.stringify(event),
        );
      }
      // Events remain durable in their own append-only SQL table. The snapshot
      // retains a small working window, avoiding O(number-of-heartbeats) rewrites.
      const stored = { ...state, events: state.events.slice(-100) };
      this.ctx.storage.sql.exec(
        "INSERT INTO runner_fleet(workspace,revision,value) VALUES(?,?,?) ON CONFLICT(workspace) DO UPDATE SET revision=excluded.revision,value=excluded.value",
        state.workspaceId,
        state.revision,
        JSON.stringify(stored),
      );
      if (sample)
        this.ctx.storage.sql.exec(
          "INSERT OR IGNORE INTO runner_fleet_samples(runner_id,observed_at,value) VALUES(?,?,?)",
          sample.id,
          sample.at,
          JSON.stringify(sample.metrics),
        );
    });
  }

  private async schedule(state: RunnerFleetState, now: number): Promise<void> {
    const live = state.reservations.some((value) => value.status !== "released");
    const fresh = state.runners.some(
      (value) => value.observedAt !== null && now - value.observedAt <= 90_000,
    );
    if (live || fresh) await this.ctx.storage.setAlarm(now + 15_000);
    else await this.ctx.storage.deleteAlarm();
  }

  async read(workspaceId: string): Promise<{
    workspaceId: string;
    revision: number;
    observedAt: number;
    runners: ReturnType<typeof listRunnerFleet>;
    activeReservations: number;
    reconcilingReservations: number;
    eventsCursor: number;
  }> {
    const state = this.load(workspaceId);
    const now = Date.now();
    return {
      workspaceId,
      revision: state.revision,
      observedAt: now,
      runners: listRunnerFleet(state, now),
      activeReservations: state.reservations.filter(
        (value) => value.status === "running" || value.status === "reserved",
      ).length,
      reconcilingReservations: state.reservations.filter((value) => value.status === "reconciling")
        .length,
      eventsCursor:
        this.ctx.storage.sql
          .exec<{ seq: number }>("SELECT COALESCE(MAX(sequence),0) AS seq FROM runner_fleet_events")
          .toArray()[0]?.seq ?? 0,
    };
  }

  async events(workspaceId: string, after: number, limit = 100): Promise<RunnerFleetEvent[]> {
    this.load(workspaceId);
    ensure(
      Number.isSafeInteger(after) &&
        after >= 0 &&
        Number.isSafeInteger(limit) &&
        limit >= 1 &&
        limit <= 100,
      "invalid_runner_cursor",
      "Event pagination must use a nonnegative cursor and bounded limit.",
      400,
    );
    return this.ctx.storage.sql
      .exec<{ value: string }>(
        "SELECT value FROM runner_fleet_events WHERE sequence > ? ORDER BY sequence LIMIT ?",
        after,
        limit,
      )
      .toArray()
      .map((row) => JSON.parse(row.value) as RunnerFleetEvent);
  }

  async samples(workspaceId: string, runnerId: string, limit = 60): Promise<FleetSample[]> {
    const state = this.load(workspaceId);
    ensure(
      state.runners.some((runner) => runner.spec.id === runnerId),
      "runner_not_found",
      "Unknown runner.",
      404,
    );
    ensure(
      Number.isSafeInteger(limit) && limit >= 1 && limit <= 120,
      "invalid_runner_sample_limit",
      "Telemetry history request is too large.",
      400,
    );
    return this.ctx.storage.sql
      .exec<{ observed_at: number; value: string }>(
        "SELECT observed_at,value FROM runner_fleet_samples WHERE runner_id=? ORDER BY observed_at DESC LIMIT ?",
        runnerId,
        limit,
      )
      .toArray()
      .map((row) => ({
        observedAt: row.observed_at,
        metrics: JSON.parse(row.value) as RunnerMetrics,
      }));
  }

  /** Provision only after the enrollment authority has authenticated an operator. */
  async enroll(workspaceId: string, spec: RunnerSpec): Promise<void> {
    const old = this.load(workspaceId);
    const now = Date.now();
    const next = registerRunner(old, spec, now);
    this.commit(old, next);
    await this.schedule(next, now);
  }

  /** Only a runner-identity-verified transport can submit the following call. */
  async heartbeat(
    workspaceId: string,
    runnerId: string,
    generation: number,
    sequence: number,
    metrics: RunnerMetrics,
    identityRef: string,
  ): Promise<void> {
    const old = this.load(workspaceId);
    const runner = old.runners.find((item) => item.spec.id === runnerId);
    ensure(
      runner?.spec.identityRef === identityRef,
      "runner_identity_mismatch",
      "Runner identity is not enrolled for this machine.",
      403,
    );
    const now = Date.now();
    const next = recordRunnerHeartbeat(old, runnerId, generation, sequence, metrics, now);
    this.commit(old, next, { id: runnerId, at: now, metrics });
    await this.schedule(next, now);
  }

  async activate(workspaceId: string, runnerId: string): Promise<void> {
    const old = this.load(workspaceId);
    const now = Date.now();
    const next = activateRunner(old, runnerId, now);
    this.commit(old, next);
    await this.schedule(next, now);
  }

  async admission(
    workspaceId: string,
    runnerId: string,
    kind: "draining" | "quarantined",
    reason: string,
  ): Promise<void> {
    const old = this.load(workspaceId);
    const now = Date.now();
    const next = changeRunnerAdmission(old, runnerId, kind, reason, now);
    this.commit(old, next);
    await this.schedule(next, now);
  }

  /** This must be bound to the EXACT reviewed Flight Leg operation identity. */
  async reserve(
    workspaceId: string,
    operationId: string,
    requirements: RunnerRequirements,
    ttlMs: number,
  ): Promise<ReturnType<typeof reserveRunner>["reservation"]> {
    const old = this.load(workspaceId);
    const now = Date.now();
    const { state, reservation } = reserveRunner(old, operationId, requirements, ttlMs, now);
    this.commit(old, state);
    await this.schedule(state, now);
    return reservation;
  }

  async begin(workspaceId: string, operationId: string, generation: number, fence: number) {
    const old = this.load(workspaceId);
    const now = Date.now();
    const next = beginRunnerOperation(old, operationId, generation, fence, now);
    this.commit(old, next);
    await this.schedule(next, now);
  }

  async renew(
    workspaceId: string,
    operationId: string,
    generation: number,
    fence: number,
    ttlMs: number,
  ) {
    const old = this.load(workspaceId);
    const now = Date.now();
    const next = renewRunnerReservation(old, operationId, generation, fence, ttlMs, now);
    this.commit(old, next);
    await this.schedule(next, now);
  }

  /** The executor gateway must verify the actual cleanup evidence first. */
  async cleanup(
    workspaceId: string,
    operationId: string,
    generation: number,
    fence: number,
    cleanupReceiptId: string,
  ) {
    const old = this.load(workspaceId);
    const now = Date.now();
    const next = releaseRunnerReservation(
      old,
      operationId,
      generation,
      fence,
      cleanupReceiptId,
      now,
    );
    this.commit(old, next);
    await this.schedule(next, now);
  }

  async alarm(): Promise<void> {
    const row = this.ctx.storage.sql
      .exec<{ workspace: string }>("SELECT workspace FROM runner_fleet LIMIT 1")
      .toArray()[0];
    if (!row) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const now = Date.now();
    const old = this.load(row.workspace);
    const next = reconcileRunnerFleet(old, now);
    this.commit(old, next);
    // Recent host telemetry is a bounded operational cache. Durable
    // transition/audit events are retained independently; long-range
    // time series must be exported to Dataflare.
    this.ctx.storage.sql.exec(
      "DELETE FROM runner_fleet_samples WHERE observed_at < ?",
      now - 48 * 60 * 60 * 1000,
    );
    await this.schedule(next, now);
  }
}
