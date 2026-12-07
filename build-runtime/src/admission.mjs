import { DurableObject } from "cloudflare:workers";
import { validateSubmission } from "../runner/protocol.mjs";
import { canonical, DomainError, identifier, sha256 } from "./core.mjs";

// A budget slot is retained across unknown submissions and expired process leases.
// Time alone cannot establish that paid capacity has stopped. Only the trusted
// runner's stopped readback releases a slot; unresolved jobs consume capacity.
export class RunnerCapacityDO extends DurableObject {
  async reserve(input) {
    const { workspaceId, leaseId, requestDigest } = input;
    identifier(workspaceId);
    identifier(leaseId);
    if (workspaceId !== this.env.WORKSPACE_ID)
      throw new DomainError("WORKSPACE_MISMATCH", "Capacity workspace mismatch", 403);
    const maximum = Number(this.env.MAX_CONCURRENT_RUNNERS || "1");
    const maximumTotal = Number(this.env.MAX_RUNNER_RESERVATIONS || "256");
    if (!Number.isSafeInteger(maximumTotal) || maximumTotal < 1 || maximumTotal > 256)
      throw new DomainError(
        "CAPACITY_UNCONFIGURED",
        "Total runner reservations must be bounded to 1–256",
        503,
      );
    if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 16)
      throw new DomainError(
        "CAPACITY_UNCONFIGURED",
        "Runner budget must be explicitly bounded to 1–16",
        503,
      );
    return this.ctx.storage.transaction(async () => {
      const rows = (await this.ctx.storage.get("reservations")) || {};
      const existing = rows[leaseId];
      if (existing) {
        if (existing.released)
          throw new DomainError(
            "LEASE_REVOKED",
            "Stopped or cancelled capacity reservations cannot be reacquired",
            409,
          );
        if (existing.requestDigest !== requestDigest)
          throw new DomainError(
            "IDEMPOTENCY_CONFLICT",
            "Lease already reserves different immutable inputs",
            409,
          );
        return { admitted: true, replayed: true, released: existing.released };
      }
      if (Object.values(rows).filter((row) => !row.released).length >= maximum)
        throw new DomainError(
          "RUNNER_CAPACITY_EXHAUSTED",
          "Bounded runner capacity is occupied; reconciliation retains unresolved slots",
          503,
        );
      if (Object.values(rows).filter((row) => row.requestDigest !== null).length >= maximumTotal)
        throw new DomainError(
          "QUALIFICATION_BUDGET_EXHAUSTED",
          "The deployment's total runner reservation budget is exhausted",
          503,
        );
      if (Object.keys(rows).length >= 256)
        throw new DomainError(
          "CAPACITY_RETENTION_LIMIT",
          "Qualification capacity journal requires operator compaction",
          503,
        );
      rows[leaseId] = { requestDigest, released: false };
      await this.ctx.storage.put("reservations", rows);
      return { admitted: true, replayed: false, released: false };
    });
  }
  async release({ workspaceId, leaseId }) {
    identifier(workspaceId);
    identifier(leaseId);
    if (workspaceId !== this.env.WORKSPACE_ID)
      throw new DomainError("WORKSPACE_MISMATCH", "Capacity workspace mismatch", 403);
    return this.ctx.storage.transaction(async () => {
      const rows = (await this.ctx.storage.get("reservations")) || {};
      if (rows[leaseId]) {
        rows[leaseId].released = true;
      } else {
        if (Object.keys(rows).length >= 256)
          throw new DomainError(
            "CAPACITY_RETENTION_LIMIT",
            "Qualification capacity journal requires operator compaction",
            503,
          );
        // Cancellation may arrive before admission. Retain that identity so a
        // delayed submit cannot acquire a fresh slot after its runner tombstone.
        rows[leaseId] = { requestDigest: null, released: true };
      }
      await this.ctx.storage.put("reservations", rows);
      return { released: true };
    });
  }
}

export function withCapacityBudget(runner, env) {
  return {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (!path.startsWith("/v1/leases")) return runner.fetch(request);
      if (!env.RUNNER_CAPACITY?.getByName)
        return Response.json(
          {
            error: {
              code: "CAPACITY_UNCONFIGURED",
              message: "Durable capacity budget is required",
            },
          },
          { status: 503 },
        );
      const input = await request.clone().json(),
        workspaceId = input.workspaceId;
      if (workspaceId !== env.WORKSPACE_ID)
        return Response.json({ error: { code: "WORKSPACE_MISMATCH" } }, { status: 403 });
      const match = /^\/v1\/leases\/([^/]+)\/(poll|readback|cancel)$/.exec(path);
      const leaseId =
        path === "/v1/leases" ? input.lease?.id : match ? decodeURIComponent(match[1]) : null;
      if (!leaseId) return runner.fetch(request);
      identifier(leaseId, "leaseId");
      const capacity = env.RUNNER_CAPACITY.getByName(workspaceId);
      if (path === "/v1/leases") {
        // Configuration and malformed input are known pre-dispatch blockers. Do
        // not consume paid-capacity reservations for requests we cannot admit.
        if (env.RUNNER_ADAPTER_ENABLED !== "true" || !env.RUNNER_INSTANCES?.getByName)
          return Response.json({ error: { code: "RUNNER_UNAVAILABLE" } }, { status: 503 });
        await validateSubmission(input);
        if (
          input.spec.bazelVersion !== env.RUNNER_BAZEL_VERSION ||
          input.spec.toolchainImageDigest !== env.RUNNER_IMAGE_DIGEST ||
          !/^[a-f0-9]{64}$/.test(env.RUNNER_BAZEL_SHA256 || "")
        )
          return Response.json({ error: { code: "RUNNER_CONFIG" } }, { status: 503 });
        // Validate the target object's actual image binding before consuming a
        // reservation. This is a private RPC, never a user-supplied receipt.
        if (typeof runner.preflight !== "function")
          return Response.json(
            { error: { code: "RUNNER_PREFLIGHT_UNAVAILABLE" } },
            { status: 503 },
          );
        const preflight = await runner.preflight(input);
        if (
          preflight?.ready !== true ||
          preflight.leaseId !== leaseId ||
          preflight.workspaceId !== workspaceId ||
          !(
            preflight.admittedProviderReference === null ||
            (typeof preflight.admittedProviderReference === "string" &&
              preflight.admittedProviderReference.length > 0)
          )
        )
          return Response.json({ error: { code: "RUNNER_PREFLIGHT_INVALID" } }, { status: 503 });
        if (preflight.admittedProviderReference === null) {
          const immutable = JSON.parse(canonical(input));
          delete immutable.lease.expiresAt;
          await capacity.reserve({ workspaceId, leaseId, requestDigest: await sha256(immutable) });
        }
        // A trusted matching provider record permits only replay of that same
        // job. Its stopped reservation must never be reacquired, including when
        // the first submit acknowledgement was lost before the build completed.
      }
      const response = await runner.fetch(request);
      if (response.ok) {
        const result = await response.clone().json();
        // This observation came from the private runner binding, never from a user
        // callback. Missing provider identity or HTTP success alone cannot release.
        if (
          result.leaseId === leaseId &&
          result.processStopped === true &&
          result.instanceStopped === true &&
          ((result.providerReference &&
            ["succeeded", "failed", "unknown"].includes(result.status)) ||
            result.revoked === true)
        ) {
          await capacity.release({ workspaceId, leaseId });
        }
      }
      return response;
    },
  };
}
