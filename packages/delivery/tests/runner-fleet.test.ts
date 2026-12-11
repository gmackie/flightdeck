import { strict as assert } from "node:assert";
import test from "node:test";
import type {
  RunnerBudget,
  RunnerFleetState,
  RunnerMetrics,
  RunnerRequirements,
  RunnerSpec,
} from "../src/runner-fleet.ts";
import {
  activateRunner,
  beginRunnerOperation,
  changeRunnerAdmission,
  createRunnerFleet,
  listRunnerFleet,
  reconcileRunnerFleet,
  recordRunnerHeartbeat,
  registerRunner,
  releaseRunnerReservation,
  renewRunnerReservation,
  reserveRunner,
  runnerCapacity,
  runnerHealth,
  validateRunnerRequirements,
} from "../src/runner-fleet.ts";

const t0 = 1_000_000;
const budget: RunnerBudget = { cpuMillicores: 16000, memoryMiB: 32768, scratchMiB: 100000 };
const metrics: RunnerMetrics = {
  cpuUtilization: 0.25,
  memoryAvailableMiB: 24000,
  scratchAvailableMiB: 80000,
  cpuLoad1: 2.2,
  swapUsedMiB: 0,
  diskIoUtilization: 0.1,
  memoryPressure: 0.04,
};
const mac: RunnerSpec = {
  id: "mac-mini-01",
  identityRef: "runner-identity-mac-01",
  generation: 1,
  pool: "native",
  provider: "mac-mini",
  os: "macos",
  osVersion: "26.2",
  arch: "arm64",
  capacity: budget,
  capabilities: ["xcode-26", "ios-simulator", "maestro", "signing-isolated"],
};
const linux: RunnerSpec = {
  ...mac,
  id: "hetzner-01",
  identityRef: "runner-identity-linux-01",
  provider: "hetzner",
  os: "linux",
  osVersion: "ubuntu-24.04",
  arch: "x64",
  capabilities: ["android-sdk", "android-emulator", "maestro"],
};
const request: RunnerRequirements = {
  os: "macos",
  arch: "arm64",
  pool: "native",
  capabilities: ["xcode-26"],
  resources: { cpuMillicores: 4000, memoryMiB: 4096, scratchMiB: 10000 },
  isolation: "build",
};

function online(spec: RunnerSpec, now = t0) {
  let state = createRunnerFleet("acme");
  state = registerRunner(state, spec, now);
  state = recordRunnerHeartbeat(state, spec.id, spec.generation, 1, metrics, now + 100);
  state = activateRunner(state, spec.id, now + 101);
  return state;
}
function addOnline(state: RunnerFleetState, spec: RunnerSpec, now = t0) {
  state = registerRunner(state, spec, now);
  state = recordRunnerHeartbeat(state, spec.id, spec.generation, 1, metrics, now + 100);
  return activateRunner(state, spec.id, now + 101);
}

test("registration fails closed and requires fresh authenticated metrics before admission", () => {
  const initial = createRunnerFleet("acme");
  const registered = registerRunner(initial, mac, t0);
  assert.equal(registered.runners[0]?.admission, "draining");
  assert.equal(runnerHealth(registered.runners[0]!, t0).status, "draining");
  assert.throws(() => activateRunner(registered, mac.id, t0 + 1), {
    code: "runner_not_qualified",
  });
  assert.throws(() => registerRunner(registered, mac, t0), {
    code: "runner_already_registered",
  });
  assert.equal(initial.runners.length, 0);
  const fake = { ...mac, provider: "cloudflare" as const };
  assert.throws(() => registerRunner(initial, fake, t0), {
    code: "unsupported_runner_os",
  });
});

test("OS, architecture, capabilities, CPU, RAM and disk all gate scheduling", () => {
  let state = online(mac);
  state = addOnline(state, linux);
  const { state: reserved, reservation } = reserveRunner(
    state,
    "operation-ios",
    request,
    45000,
    t0 + 200,
  );
  assert.equal(reservation.runnerId, mac.id);
  assert.equal(reservation.status, "reserved");
  assert.equal(reserved.reservations.length, 1);
  assert.equal(state.reservations.length, 0);
  assert.deepEqual(
    reserveRunner(reserved, "operation-ios", request, 45000, t0 + 300).reservation,
    reservation,
  );
  assert.throws(
    () =>
      reserveRunner(
        reserved,
        "operation-ios",
        { ...request, resources: { ...request.resources, memoryMiB: 6000 } },
        45000,
        t0 + 300,
      ),
    { code: "reservation_identity_conflict" },
  );
  assert.throws(
    () => reserveRunner(state, "operation-windows", { ...request, os: "windows" }, 45000, t0 + 200),
    { code: "runner_capacity_unavailable" },
  );
  assert.throws(
    () =>
      reserveRunner(
        state,
        "operation-oversize",
        { ...request, resources: { ...request.resources, scratchMiB: 80000 } },
        45000,
        t0 + 200,
      ),
    { code: "runner_capacity_unavailable" },
  );
  assert.throws(
    () =>
      reserveRunner(
        state,
        "operation-unqualified",
        { ...request, capabilities: ["uninstalled-toolchain"] },
        45000,
        t0 + 200,
      ),
    { code: "runner_capacity_unavailable" },
  );
});

test("hard reservations cannot overcommit CPU, RAM or disk on the same host", () => {
  let state = online(mac);
  for (let i = 0; i < 3; i++) {
    state = reserveRunner(state, `build-${i}`, request, 45000, t0 + 200).state;
  }
  assert.equal(state.reservations.length, 3);
  assert.throws(() => reserveRunner(state, "build-4", request, 45000, t0 + 200), {
    code: "runner_capacity_unavailable",
  });
  const available = runnerCapacity(state, mac.id);
  assert.ok(available.cpuMillicores < request.resources.cpuMillicores);
});

test("guarded start/renew reject old fence, expiry and unhealthy runner", () => {
  let state = online(mac);
  const claimed = reserveRunner(state, "op-1", request, 30000, t0 + 200);
  state = claimed.state;
  const fence = claimed.reservation.fence;
  assert.throws(() => beginRunnerOperation(state, "op-1", 1, fence + 1, t0 + 300), {
    code: "reservation_fence_mismatch",
  });
  state = beginRunnerOperation(state, "op-1", 1, fence, t0 + 300);
  assert.equal(state.reservations[0]?.status, "running");
  state = renewRunnerReservation(state, "op-1", 1, fence, 45000, t0 + 400);
  assert.equal(state.reservations[0]?.expiresAt, t0 + 45400);
  assert.throws(() => renewRunnerReservation(state, "op-1", 1, fence, 45000, t0 + 60000), {
    code: "reservation_renewal_denied",
  });
});

test("heartbeat sequence and generation fencing deny replay and fabricated capacity", () => {
  const state = online(mac);
  assert.throws(() => recordRunnerHeartbeat(state, mac.id, 1, 1, metrics, t0 + 200), {
    code: "runner_heartbeat_replayed",
  });
  assert.throws(() => recordRunnerHeartbeat(state, mac.id, 2, 2, metrics, t0 + 200), {
    code: "runner_generation_mismatch",
  });
  assert.throws(
    () =>
      recordRunnerHeartbeat(
        state,
        mac.id,
        1,
        2,
        { ...metrics, memoryAvailableMiB: 1000000 },
        t0 + 200,
      ),
    { code: "invalid_runner_metrics" },
  );
  assert.throws(
    () =>
      recordRunnerHeartbeat(
        state,
        mac.id,
        1,
        2,
        { ...metrics, cpuUtilization: Number.NaN },
        t0 + 200,
      ),
    { code: "invalid_runner_metrics" },
  );
});

test("CPU, disk I/O, low disk, memory, and stale data prevent new work", () => {
  for (const updated of [
    { ...metrics, cpuUtilization: 0.94 },
    { ...metrics, diskIoUtilization: 0.98 },
    { ...metrics, scratchAvailableMiB: 200 },
    { ...metrics, memoryPressure: 0.8 },
    { ...metrics, swapUsedMiB: 15000 },
  ]) {
    let state = online(mac);
    state = recordRunnerHeartbeat(state, mac.id, 1, 2, updated, t0 + 200);
    assert.equal(runnerHealth(state.runners[0]!, t0 + 300).status, "pressure");
    assert.throws(() => reserveRunner(state, "op-pressure", request, 45000, t0 + 300), {
      code: "runner_capacity_unavailable",
    });
  }
  const stale = online(mac);
  assert.equal(runnerHealth(stale.runners[0]!, t0 + 40000).status, "stale");
  assert.equal(runnerHealth(stale.runners[0]!, t0 + 95000).status, "offline");
});

test("expired operations quarantine their host and do not reclaim physical capacity on timeout", () => {
  let state = online(mac);
  const claimed = reserveRunner(state, "op-timeout", request, 10000, t0 + 200);
  state = beginRunnerOperation(claimed.state, "op-timeout", 1, claimed.reservation.fence, t0 + 300);
  state = reconcileRunnerFleet(state, t0 + 11000);
  assert.equal(state.reservations[0]?.status, "reconciling");
  assert.equal(state.runners[0]?.admission, "quarantined");
  assert.ok(state.events.some((event) => event.type === "runner.cleanup_required"));
  assert.throws(() => reserveRunner(state, "new-op", request, 45000, t0 + 12000), {
    code: "runner_capacity_unavailable",
  });
  assert.throws(() => activateRunner(state, mac.id, t0 + 12000), {
    code: "runner_not_qualified",
  });
});

test("cleanup proof, new physical measurements, and explicit activation are all required", () => {
  let state = online(mac);
  const claim = reserveRunner(state, "op-complete", request, 45000, t0 + 200);
  state = beginRunnerOperation(claim.state, "op-complete", 1, claim.reservation.fence, t0 + 300);
  assert.throws(
    () => releaseRunnerReservation(state, "op-complete", 1, claim.reservation.fence, "", t0 + 400),
    { code: "cleanup_evidence_required" },
  );
  state = releaseRunnerReservation(
    state,
    "op-complete",
    1,
    claim.reservation.fence,
    "cleanup-proof-1",
    t0 + 400,
  );
  assert.equal(state.reservations[0]?.status, "released");
  assert.equal(runnerHealth(state.runners[0]!, t0 + 401).status, "stale");
  assert.throws(() => reserveRunner(state, "new-op", request, 45000, t0 + 401), {
    code: "runner_capacity_unavailable",
  });
  state = recordRunnerHeartbeat(state, mac.id, 1, 2, metrics, t0 + 500);
  assert.equal(runnerHealth(state.runners[0]!, t0 + 501).status, "healthy");
  assert.equal(
    reserveRunner(state, "new-op", request, 45000, t0 + 501).reservation.runnerId,
    mac.id,
  );
});

test("a quarantined host requires operator choice, clean claims and fresh measurement", () => {
  let state = online(mac);
  state = changeRunnerAdmission(state, mac.id, "quarantined", "untrusted-test-process", t0 + 200);
  assert.equal(listRunnerFleet(state, t0 + 300)[0]?.status, "quarantined");
  state = recordRunnerHeartbeat(state, mac.id, 1, 2, metrics, t0 + 301);
  state = activateRunner(state, mac.id, t0 + 302);
  assert.equal(runnerHealth(state.runners[0]!, t0 + 303).status, "healthy");
});

test("same-host admission preserves device assignment and signing isolation", () => {
  const state = online(mac);
  const toTest: RunnerRequirements = {
    ...request,
    capabilities: ["maestro", "ios-simulator"],
    isolation: "test",
    hostId: "mac-mini-01",
  };
  assert.equal(
    reserveRunner(state, "maestro-1", toTest, 45000, t0 + 200).reservation.runnerId,
    mac.id,
  );
  assert.throws(
    () => reserveRunner(state, "maestro-2", { ...toTest, hostId: "wrong-mac" }, 45000, t0 + 200),
    { code: "runner_capacity_unavailable" },
  );
  assert.throws(() => validateRunnerRequirements({ ...request, isolation: "sign" }), {
    code: "signing_isolation_required",
  });
  assert.ok(
    reserveRunner(
      state,
      "sign-1",
      { ...request, isolation: "sign", capabilities: ["signing-isolated"] },
      45000,
      t0 + 200,
    ).reservation.runnerId === mac.id,
  );
});
