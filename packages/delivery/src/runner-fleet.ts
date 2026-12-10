import { requireCondition as ensure } from "./errors.ts";
import { validId } from "./plan.ts";

/**
 * Runway runner admission and monitoring domain.
 *
 * State transitions are synchronous and deterministic so a workspace-scoped
 * Durable Object can apply them inside a single SQLite transaction. The
 * transport is responsible for authenticating enrolled runner identities,
 * authorizing administrative commands, and persisting events durably.
 *
 * This module does not start processes or execute untrusted code.
 */
export type RunnerOS = "macos" | "linux" | "windows";
export type RunnerArch = "arm64" | "x64";
export type RunnerProvider = "mac-mini" | "hetzner" | "cloudflare" | "self-hosted";
export type RunnerAdmission = "active" | "draining" | "quarantined";
export type RunnerHealth =
  | "healthy"
  | "pressure"
  | "stale"
  | "offline"
  | "draining"
  | "quarantined";
export type RunnerReservationStatus = "reserved" | "running" | "reconciling" | "released";

export type RunnerBudget = {
  cpuMillicores: number;
  memoryMiB: number;
  scratchMiB: number;
};
export type RunnerRequirements = {
  os: RunnerOS;
  arch: RunnerArch | "any";
  pool: string;
  capabilities: string[];
  resources: RunnerBudget;
  /** An exact host requirement, e.g. one selected by a SimLock device lease. */
  hostId?: string;
  isolation: "build" | "test" | "sign";
};

export type RunnerSpec = {
  id: string;
  identityRef: string;
  generation: number;
  pool: string;
  provider: RunnerProvider;
  os: RunnerOS;
  osVersion: string;
  arch: RunnerArch;
  capacity: RunnerBudget;
  capabilities: string[];
};

export type RunnerMetrics = {
  cpuUtilization: number;
  memoryAvailableMiB: number;
  scratchAvailableMiB: number;
  cpuLoad1: number;
  swapUsedMiB: number;
  diskIoUtilization: number;
  /** OS-specific physical pressure; 0 means none, 1 means sustained stall. */
  memoryPressure: number;
};

export type RunnerRecord = {
  spec: RunnerSpec;
  admission: RunnerAdmission;
  heartbeatSequence: number;
  observedAt: number | null;
  metrics: RunnerMetrics | null;
  /** After a cleanup, require a fresh *physical* disk/memory sample. */
  freshAfter: number;
  nextFence: number;
  lastReason: string | null;
};

export type RunnerReservation = {
  operationId: string;
  runnerId: string;
  generation: number;
  fence: number;
  requirements: RunnerRequirements;
  status: RunnerReservationStatus;
  reservedAt: number;
  expiresAt: number;
  cleanupReceiptId: string | null;
};

export type RunnerFleetEvent = {
  sequence: number;
  type: string;
  runnerId: string;
  operationId: string | null;
  recordedAt: number;
  reason: string | null;
};

export type RunnerFleetState = {
  schemaVersion: 1;
  workspaceId: string;
  revision: number;
  runners: RunnerRecord[];
  reservations: RunnerReservation[];
  events: RunnerFleetEvent[];
};

export const RUNNER_HEARTBEAT_STALE_MS = 30_000;
export const RUNNER_HEARTBEAT_OFFLINE_MS = 90_000;
export const RUNNER_LEASE_MIN_MS = 10_000;
export const RUNNER_LEASE_MAX_MS = 300_000;

const integer = (value: number, min: number, max: number): boolean =>
  Number.isSafeInteger(value) && value >= min && value <= max;
const validText = (value: unknown): value is string => typeof value === "string" && validId(value);
const validFraction = (value: number): boolean =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

export function validRunnerBudget(value: RunnerBudget): boolean {
  return (
    !!value &&
    integer(value.cpuMillicores, 1, 10_000_000) &&
    integer(value.memoryMiB, 1, 1_000_000_000) &&
    integer(value.scratchMiB, 1, 1_000_000_000)
  );
}

export function validateRunnerRequirements(value: RunnerRequirements): void {
  ensure(
    value &&
      ["macos", "linux", "windows"].includes(value.os) &&
      ["arm64", "x64", "any"].includes(value.arch) &&
      validText(value.pool) &&
      ["build", "test", "sign"].includes(value.isolation) &&
      (value.hostId === undefined || validText(value.hostId)) &&
      Array.isArray(value.capabilities) &&
      value.capabilities.length <= 32 &&
      value.capabilities.every(validText) &&
      new Set(value.capabilities).size === value.capabilities.length &&
      validRunnerBudget(value.resources),
    "invalid_runner_requirements",
    "Runner requirements need OS/architecture, pool, isolation, capabilities, and CPU/RAM/disk.",
    400,
  );
  if (value.isolation === "sign")
    ensure(
      value.capabilities.includes("signing-isolated"),
      "signing_isolation_required",
      "Signing requires a qualified isolated signing capability.",
      400,
    );
}

export function createRunnerFleet(workspaceId: string): RunnerFleetState {
  ensure(validText(workspaceId), "invalid_runner_workspace", "A workspace ID is required.", 400);
  return { schemaVersion: 1, workspaceId, revision: 0, runners: [], reservations: [], events: [] };
}

function next(state: RunnerFleetState): RunnerFleetState {
  ensure(state?.schemaVersion === 1, "invalid_fleet_state", "Unsupported runner state.", 409);
  return structuredClone(state);
}
function record(
  state: RunnerFleetState,
  type: string,
  runnerId: string,
  operationId: string | null,
  now: number,
  reason: string | null = null,
): void {
  state.revision++;
  state.events.push({
    sequence: state.revision,
    type,
    runnerId,
    operationId,
    recordedAt: now,
    reason,
  });
}

export function registerRunner(
  previous: RunnerFleetState,
  spec: RunnerSpec,
  now: number,
): RunnerFleetState {
  ensure(
    spec &&
      validText(spec.id) &&
      validText(spec.identityRef) &&
      validText(spec.pool) &&
      integer(spec.generation, 1, 1_000_000_000) &&
      ["macos", "linux", "windows"].includes(spec.os) &&
      ["arm64", "x64"].includes(spec.arch) &&
      ["mac-mini", "hetzner", "cloudflare", "self-hosted"].includes(spec.provider) &&
      typeof spec.osVersion === "string" &&
      spec.osVersion.length > 0 &&
      spec.osVersion.length <= 100 &&
      validRunnerBudget(spec.capacity) &&
      Array.isArray(spec.capabilities) &&
      spec.capabilities.length <= 64 &&
      spec.capabilities.every(validText) &&
      new Set(spec.capabilities).size === spec.capabilities.length,
    "invalid_runner_spec",
    "Runner enrollment requires a bounded OS, architecture, resource budget, and identity.",
    400,
  );
  ensure(
    !(spec.provider === "cloudflare" && spec.os === "macos"),
    "unsupported_runner_os",
    "Do not register Cloudflare Workers/Containers as macOS/Xcode runners.",
    400,
  );
  const state = next(previous);
  const existing = state.runners.find((runner) => runner.spec.id === spec.id);
  ensure(
    !existing,
    "runner_already_registered",
    "Rotate or retire an existing runner explicitly.",
    409,
  );
  ensure(state.runners.length < 5000, "fleet_capacity_limit", "Runner inventory is full.", 409);
  state.runners.push({
    spec: structuredClone(spec),
    admission: "draining",
    heartbeatSequence: 0,
    observedAt: null,
    metrics: null,
    freshAfter: now,
    nextFence: 1,
    lastReason: "pending_attested_heartbeat",
  });
  record(state, "runner.registered", spec.id, null, now);
  return state;
}

function validatedMetrics(metrics: RunnerMetrics, spec: RunnerSpec): void {
  ensure(
    metrics &&
      validFraction(metrics.cpuUtilization) &&
      validFraction(metrics.diskIoUtilization) &&
      validFraction(metrics.memoryPressure) &&
      Number.isFinite(metrics.cpuLoad1) &&
      metrics.cpuLoad1 >= 0 &&
      metrics.cpuLoad1 <= 10000 &&
      integer(metrics.memoryAvailableMiB, 0, spec.capacity.memoryMiB) &&
      integer(metrics.scratchAvailableMiB, 0, spec.capacity.scratchMiB) &&
      integer(metrics.swapUsedMiB, 0, 1_000_000_000),
    "invalid_runner_metrics",
    "Runner measurements must use bounded CPU, available memory, scratch, swap, and I/O values.",
    400,
  );
}

/**
 * The caller MUST authenticate a current enrolled runner credential bound to
 * runnerId+generation before invoking this. The heartbeat's time is supplied
 * by the server, never trusted from the host clock.
 */
export function recordRunnerHeartbeat(
  previous: RunnerFleetState,
  runnerId: string,
  generation: number,
  sequence: number,
  metrics: RunnerMetrics,
  now: number,
): RunnerFleetState {
  const state = next(previous);
  const runner = state.runners.find((item) => item.spec.id === runnerId);
  ensure(runner, "runner_not_found", "Runner is not enrolled.", 404);
  ensure(
    runner.spec.generation === generation,
    "runner_generation_mismatch",
    "A stale runner generation cannot submit metrics.",
    409,
  );
  ensure(
    integer(sequence, 1, 1_000_000_000) && sequence > runner.heartbeatSequence,
    "runner_heartbeat_replayed",
    "A runner heartbeat must advance its sequence.",
    409,
  );
  const prior = runnerHealth(runner, now).status;
  validatedMetrics(metrics, runner.spec);
  runner.heartbeatSequence = sequence;
  runner.observedAt = now;
  runner.metrics = structuredClone(metrics);
  const current = runnerHealth(runner, now);
  if (current.status !== prior)
    record(state, "runner.health_changed", runnerId, null, now, current.reason);
  else state.revision++;
  return state;
}

function pressure(runner: RunnerRecord): string | null {
  const metrics = runner.metrics;
  if (!metrics) return "metrics_missing";
  if (metrics.cpuUtilization >= 0.93) return "cpu_pressure";
  if (metrics.memoryPressure >= 0.7) return "memory_pressure";
  if (metrics.swapUsedMiB >= Math.max(2048, Math.floor(runner.spec.capacity.memoryMiB / 4)))
    return "swap_pressure";
  if (metrics.diskIoUtilization >= 0.95) return "disk_io_pressure";
  if (
    metrics.scratchAvailableMiB < Math.max(2048, Math.ceil(runner.spec.capacity.scratchMiB * 0.08))
  )
    return "disk_space_pressure";
  return null;
}

export function runnerHealth(
  runner: RunnerRecord,
  now: number,
): {
  status: RunnerHealth;
  reason: string | null;
} {
  if (runner.admission === "quarantined")
    return { status: "quarantined", reason: runner.lastReason };
  if (runner.admission === "draining") return { status: "draining", reason: runner.lastReason };
  if (runner.observedAt === null || !runner.metrics)
    return { status: "offline", reason: "no_authenticated_heartbeat" };
  const age = now - runner.observedAt;
  if (age < 0 || age > RUNNER_HEARTBEAT_OFFLINE_MS)
    return { status: "offline", reason: "heartbeat_timeout" };
  if (age > RUNNER_HEARTBEAT_STALE_MS || runner.observedAt <= runner.freshAfter)
    return { status: "stale", reason: "metric_staleness_or_cleanup" };
  const reason = pressure(runner);
  return reason ? { status: "pressure", reason } : { status: "healthy", reason: null };
}

function liveReservations(state: RunnerFleetState, runnerId: string) {
  return state.reservations.filter(
    (reservation) => reservation.runnerId === runnerId && reservation.status !== "released",
  );
}

/** Conservative hard allocation: the latest observed OS free RAM/disk also caps new work. */
export function runnerCapacity(state: RunnerFleetState, runnerId: string): RunnerBudget {
  const runner = state.runners.find((item) => item.spec.id === runnerId);
  ensure(runner, "runner_not_found", "Runner is not enrolled.", 404);
  const allocated = liveReservations(state, runnerId).reduce(
    (sum, item) => ({
      cpuMillicores: sum.cpuMillicores + item.requirements.resources.cpuMillicores,
      memoryMiB: sum.memoryMiB + item.requirements.resources.memoryMiB,
      scratchMiB: sum.scratchMiB + item.requirements.resources.scratchMiB,
    }),
    { cpuMillicores: 0, memoryMiB: 0, scratchMiB: 0 },
  );
  const total = runner.spec.capacity;
  const memoryHeadroom = Math.max(1024, Math.ceil(total.memoryMiB * 0.1));
  const scratchHeadroom = Math.max(2048, Math.ceil(total.scratchMiB * 0.1));
  const cpuHard = Math.floor(total.cpuMillicores * 0.85) - allocated.cpuMillicores;
  const memoryHard = Math.floor(total.memoryMiB * 0.85) - allocated.memoryMiB;
  const diskHard = Math.floor(total.scratchMiB * 0.85) - allocated.scratchMiB;
  return {
    cpuMillicores: Math.max(0, cpuHard),
    memoryMiB: Math.max(
      0,
      Math.min(
        memoryHard,
        (runner.metrics?.memoryAvailableMiB ?? 0) - memoryHeadroom - allocated.memoryMiB,
      ),
    ),
    scratchMiB: Math.max(
      0,
      Math.min(
        diskHard,
        (runner.metrics?.scratchAvailableMiB ?? 0) - scratchHeadroom - allocated.scratchMiB,
      ),
    ),
  };
}

export function activateRunner(
  previous: RunnerFleetState,
  runnerId: string,
  now: number,
): RunnerFleetState {
  const state = next(previous);
  const runner = state.runners.find((item) => item.spec.id === runnerId);
  ensure(runner, "runner_not_found", "Runner is not enrolled.", 404);
  ensure(
    !liveReservations(state, runnerId).length &&
      runner.observedAt !== null &&
      runner.observedAt > runner.freshAfter &&
      now - runner.observedAt <= RUNNER_HEARTBEAT_STALE_MS &&
      !pressure(runner),
    "runner_not_qualified",
    "A healthy authenticated heartbeat and reconciled reservations are required to activate.",
    409,
  );
  if (runner.admission === "active") return state;
  runner.admission = "active";
  runner.lastReason = null;
  record(state, "runner.activated", runnerId, null, now);
  return state;
}

export function changeRunnerAdmission(
  previous: RunnerFleetState,
  runnerId: string,
  admission: "draining" | "quarantined",
  reason: string,
  now: number,
): RunnerFleetState {
  const state = next(previous);
  const runner = state.runners.find((item) => item.spec.id === runnerId);
  ensure(runner, "runner_not_found", "Runner is not enrolled.", 404);
  ensure(
    reason.length > 0 && reason.length <= 256,
    "invalid_runner_reason",
    "An operator reason is required.",
    400,
  );
  if (runner.admission === admission && runner.lastReason === reason) return state;
  runner.admission = admission;
  runner.lastReason = reason;
  record(
    state,
    admission === "draining" ? "runner.draining" : "runner.quarantined",
    runnerId,
    null,
    now,
    reason,
  );
  return state;
}

function compatible(runner: RunnerRecord, request: RunnerRequirements): boolean {
  return (
    runner.spec.os === request.os &&
    (request.arch === "any" || runner.spec.arch === request.arch) &&
    runner.spec.pool === request.pool &&
    (!request.hostId || runner.spec.id === request.hostId) &&
    request.capabilities.every((capability) => runner.spec.capabilities.includes(capability))
  );
}

export function reserveRunner(
  previous: RunnerFleetState,
  operationId: string,
  requirements: RunnerRequirements,
  ttlMs: number,
  now: number,
): { state: RunnerFleetState; reservation: RunnerReservation } {
  ensure(
    validText(operationId),
    "invalid_runner_operation",
    "An exact operation identity is required.",
    400,
  );
  validateRunnerRequirements(requirements);
  ensure(
    integer(ttlMs, RUNNER_LEASE_MIN_MS, RUNNER_LEASE_MAX_MS),
    "invalid_runner_ttl",
    "Reservation TTL must be bounded.",
    400,
  );
  const state = next(previous);
  const previousReservation = state.reservations.find((item) => item.operationId === operationId);
  if (previousReservation) {
    ensure(
      previousReservation.status !== "released" &&
        JSON.stringify(previousReservation.requirements) === JSON.stringify(requirements),
      "reservation_identity_conflict",
      "Reusing an operation ID with different requirements or after cleanup is not allowed.",
      409,
    );
    return { state, reservation: previousReservation };
  }
  const eligible = state.runners
    .filter((runner) => runnerHealth(runner, now).status === "healthy")
    .filter((runner) => compatible(runner, requirements))
    .map((runner) => ({ runner, available: runnerCapacity(state, runner.spec.id) }))
    .filter(
      ({ available }) =>
        available.cpuMillicores >= requirements.resources.cpuMillicores &&
        available.memoryMiB >= requirements.resources.memoryMiB &&
        available.scratchMiB >= requirements.resources.scratchMiB,
    )
    .sort((a, b) => {
      const cpuA = a.runner.metrics?.cpuUtilization ?? 1;
      const cpuB = b.runner.metrics?.cpuUtilization ?? 1;
      return cpuA - cpuB || a.runner.spec.id.localeCompare(b.runner.spec.id);
    });
  const target = eligible[0]?.runner;
  ensure(
    target,
    "runner_capacity_unavailable",
    "No fresh, healthy, matching runner has sufficient CPU, RAM and disk.",
    409,
  );
  const fence = target.nextFence++;
  const reservation: RunnerReservation = {
    operationId,
    runnerId: target.spec.id,
    generation: target.spec.generation,
    fence,
    requirements: structuredClone(requirements),
    status: "reserved",
    reservedAt: now,
    expiresAt: now + ttlMs,
    cleanupReceiptId: null,
  };
  state.reservations.push(reservation);
  record(state, "runner.reserved", target.spec.id, operationId, now);
  return { state, reservation };
}

function claim(state: RunnerFleetState, operationId: string, generation: number, fence: number) {
  const reservation = state.reservations.find((item) => item.operationId === operationId);
  ensure(reservation, "reservation_not_found", "Runner reservation does not exist.", 404);
  ensure(
    reservation.generation === generation && reservation.fence === fence,
    "reservation_fence_mismatch",
    "Stale runner claims cannot act on the current reservation.",
    409,
  );
  return reservation;
}

export function beginRunnerOperation(
  previous: RunnerFleetState,
  operationId: string,
  generation: number,
  fence: number,
  now: number,
): RunnerFleetState {
  const state = next(previous);
  const reservation = claim(state, operationId, generation, fence);
  const runner = state.runners.find((item) => item.spec.id === reservation.runnerId)!;
  ensure(
    reservation.status === "reserved" &&
      reservation.expiresAt > now &&
      runnerHealth(runner, now).status === "healthy",
    "reservation_not_admissible",
    "The runner must remain healthy and reserved before native process start.",
    409,
  );
  reservation.status = "running";
  record(state, "runner.running", reservation.runnerId, operationId, now);
  return state;
}

export function renewRunnerReservation(
  previous: RunnerFleetState,
  operationId: string,
  generation: number,
  fence: number,
  ttlMs: number,
  now: number,
): RunnerFleetState {
  const state = next(previous);
  const reservation = claim(state, operationId, generation, fence);
  const runner = state.runners.find((item) => item.spec.id === reservation.runnerId)!;
  ensure(
    integer(ttlMs, RUNNER_LEASE_MIN_MS, RUNNER_LEASE_MAX_MS) &&
      ["reserved", "running"].includes(reservation.status) &&
      reservation.expiresAt > now &&
      runnerHealth(runner, now).status === "healthy",
    "reservation_renewal_denied",
    "Only a fresh, active reservation on a healthy runner can be renewed.",
    409,
  );
  reservation.expiresAt = now + ttlMs;
  record(state, "runner.reservation_renewed", reservation.runnerId, operationId, now);
  return state;
}

/**
 * An expired reservation is held for reconciliation. TTL alone never
 * reclaims memory/disk or grants the next operation the old process context.
 */
export function reconcileRunnerFleet(previous: RunnerFleetState, now: number): RunnerFleetState {
  const state = next(previous);
  for (const reservation of state.reservations) {
    if (["reserved", "running"].includes(reservation.status) && now >= reservation.expiresAt) {
      reservation.status = "reconciling";
      const runner = state.runners.find((item) => item.spec.id === reservation.runnerId)!;
      runner.admission = "quarantined";
      runner.lastReason = "reservation_expired_cleanup_unconfirmed";
      record(
        state,
        "runner.cleanup_required",
        reservation.runnerId,
        reservation.operationId,
        now,
        runner.lastReason,
      );
    }
  }
  for (const runner of state.runners) {
    const status = runnerHealth(runner, now).status;
    if (["stale", "offline"].includes(status) && liveReservations(state, runner.spec.id).length) {
      runner.admission = "quarantined";
      runner.lastReason = "runner_unreachable_with_active_claim";
      record(state, "runner.quarantined", runner.spec.id, null, now, runner.lastReason);
    }
  }
  return state;
}

/** Caller must validate the immutable executor cleanup receipt before this transition. */
export function releaseRunnerReservation(
  previous: RunnerFleetState,
  operationId: string,
  generation: number,
  fence: number,
  cleanupReceiptId: string,
  now: number,
): RunnerFleetState {
  ensure(
    validText(cleanupReceiptId),
    "cleanup_evidence_required",
    "Release requires a verified executor cleanup receipt reference.",
    400,
  );
  const state = next(previous);
  const reservation = claim(state, operationId, generation, fence);
  ensure(
    reservation.status !== "released",
    "reservation_already_released",
    "A completed reservation cannot be released twice under a new receipt.",
    409,
  );
  reservation.status = "released";
  reservation.cleanupReceiptId = cleanupReceiptId;
  const runner = state.runners.find((item) => item.spec.id === reservation.runnerId)!;
  runner.freshAfter = Math.max(runner.freshAfter, now);
  record(state, "runner.cleanup_confirmed", runner.spec.id, operationId, now);
  return state;
}

export function listRunnerFleet(
  state: RunnerFleetState,
  now: number,
): Array<{
  id: string;
  os: RunnerOS;
  osVersion: string;
  arch: RunnerArch;
  pool: string;
  provider: RunnerProvider;
  capabilities: string[];
  status: RunnerHealth;
  reason: string | null;
  observedAt: number | null;
  capacity: RunnerBudget;
  allocatable: RunnerBudget;
  metrics: RunnerMetrics | null;
  outstanding: number;
}> {
  return state.runners.map((runner) => {
    const health = runnerHealth(runner, now);
    return {
      id: runner.spec.id,
      os: runner.spec.os,
      osVersion: runner.spec.osVersion,
      arch: runner.spec.arch,
      pool: runner.spec.pool,
      provider: runner.spec.provider,
      capabilities: runner.spec.capabilities,
      status: health.status,
      reason: health.reason,
      observedAt: runner.observedAt,
      capacity: runner.spec.capacity,
      allocatable: runnerCapacity(state, runner.spec.id),
      metrics: runner.metrics,
      outstanding: liveReservations(state, runner.spec.id).length,
    };
  });
}
