/* Cloudflare-native bridge. Native behavior must be qualified on the deployed image. */
import { DurableObject } from "cloudflare:workers";
import { exact, identifier } from "../src/core.mjs";
import {
  MAX_SNAPSHOT_RECORD_BYTES,
  readJsonBounded,
  verifySnapshotRecord,
} from "../adapters/source/snapshot.mjs";
import {
  assertBinding,
  errorResponse,
  integer,
  publicObservation,
  requireRunner,
  RUNNER_LIMITS,
  sha256,
  submissionDigest,
  validateIdentity,
  validateLeaseExpiry,
  validateSubmission,
} from "./protocol.mjs";

const KEEPALIVE_MS = 75_000;
const PUBLICATION_MS = 300_000;
const CAPACITY_RETRY_MS = 2000;
const statusFields = [
  "exitCode",
  "bepComplete",
  "processStopped",
  "startedAt",
  "finishedAt",
  "reason",
  "engine",
  "signal",
  "evidenceStatus",
  "exportReady",
];
const operationBody = (state) => ({
  workspaceId: state.workspaceId,
  attemptId: state.attemptId,
  fence: state.fence,
});

async function callAdapter(env, name, pathname, body, maxBytes) {
  const binding = env[`${name}_ADAPTER`];
  let url = `https://adapter.internal${pathname}`;
  const headers = { "content-type": "application/json" };
  if (!binding?.fetch) {
    const configured = env[`${name}_ADAPTER_URL`],
      token = env[`${name}_ADAPTER_TOKEN`];
    requireRunner(
      typeof configured === "string" && typeof token === "string" && token.length >= 32,
      "ADAPTER_UNAVAILABLE",
      `${name} adapter is not configured.`,
      503,
    );
    const base = new URL(configured);
    requireRunner(
      base.protocol === "https:" && !base.username && !base.password && !base.search && !base.hash,
      "ADAPTER_UNAVAILABLE",
      `${name} adapter configuration is invalid.`,
      503,
    );
    url = new URL(pathname, base).href;
    headers.authorization = `Bearer ${token}`;
  }
  const request = new Request(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  const response = await (binding?.fetch ? binding.fetch(request) : fetch(request));
  requireRunner(
    response.ok && !response.redirected,
    "ADAPTER_UNAVAILABLE",
    `${name} adapter did not confirm the operation.`,
    503,
  );
  return readJsonBounded(response.body, maxBytes, `${name} adapter response`);
}

export function createRunnerAdapter(env) {
  const instance = async (workspaceId, leaseId) => {
    requireRunner(
      env.RUNNER_INSTANCES?.getByName,
      "RUNNER_UNAVAILABLE",
      "Runner instances are not configured.",
      503,
    );
    identifier(leaseId, "leaseId");
    requireRunner(
      workspaceId === env.WORKSPACE_ID,
      "WORKSPACE_MISMATCH",
      "Runner workspace does not match.",
      403,
    );
    const key = `runner-v1:${(await sha256({ workspaceId, leaseId })).slice(7)}`;
    return env.RUNNER_INSTANCES.getByName(key);
  };
  return {
    // Trusted composition calls this before reserving capacity. It is not a public HTTP operation.
    async preflight(input) {
      const leaseId = input.lease?.id;
      return (await instance(input.workspaceId, leaseId)).preflight(leaseId, input);
    },
    async fetch(request) {
      try {
        requireRunner(
          request.method === "POST",
          "METHOD_NOT_ALLOWED",
          "Runner adapter requires POST.",
          405,
        );
        requireRunner(
          env.RUNNER_INSTANCES?.getByName,
          "RUNNER_UNAVAILABLE",
          "Runner instances are not configured.",
          503,
        );
        const url = new URL(request.url);
        const match = /^\/v1\/leases(?:\/([^/]+)\/(poll|readback|cancel))?$/.exec(url.pathname);
        requireRunner(
          match && !url.search,
          "NOT_FOUND",
          "Runner adapter route was not found.",
          404,
        );
        const body = await readJsonBounded(request.body, 128 * 1024, "runner request");
        const operation = match[2] ?? "submit",
          leaseId = match[1] ? decodeURIComponent(match[1]) : body.lease?.id;
        identifier(leaseId, "leaseId");
        requireRunner(
          body.workspaceId === env.WORKSPACE_ID,
          "WORKSPACE_MISMATCH",
          "Runner workspace does not match.",
          403,
        );
        if (operation === "submit")
          requireRunner(
            env.RUNNER_ADAPTER_ENABLED === "true",
            "RUNNER_UNAVAILABLE",
            "Runner admission is disabled.",
            503,
          );
        const result = await (await instance(body.workspaceId, leaseId)).invoke(
          operation,
          leaseId,
          body,
        );
        return Response.json(result, { headers: { "cache-control": "no-store" } });
      } catch (error) {
        return errorResponse(error);
      }
    },
  };
}

export class RunnerInstanceDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.driving = null;
    this.releasing = null;
    this.ready = ctx.blockConcurrencyWhile(async () => {
      // The platform resets this setting when a DO instance restarts.
      if (ctx.container?.running) await ctx.container.setInactivityTimeout(KEEPALIVE_MS);
      const state = await ctx.storage.get("runner-v1");
      if (state && state.capacityRelease?.status !== "acknowledged")
        await ctx.storage.setAlarm(
          Math.max(Date.now() + CAPACITY_RETRY_MS, state.capacityRelease?.nextAttemptAt ?? 0),
        );
    });
  }
  async read() {
    await this.ready;
    return this.ctx.storage.get("runner-v1");
  }
  async update(fn, alarmAt) {
    await this.ready;
    return this.ctx.storage.transaction(async () => {
      const current = await this.ctx.storage.get("runner-v1");
      const next = fn(current);
      if (next) {
        next.revision = (current?.revision ?? 0) + 1;
        await this.ctx.storage.put("runner-v1", next);
        if (alarmAt !== undefined) await this.ctx.storage.setAlarm(alarmAt);
      }
      return next;
    });
  }
  config(spec) {
    requireRunner(
      this.env.RUNNER_ADAPTER_ENABLED === "true",
      "RUNNER_UNAVAILABLE",
      "Runner admission is disabled.",
      503,
    );
    const config = {
      bazelVersion: this.env.RUNNER_BAZEL_VERSION,
      binaryDigest: `sha256:${this.env.RUNNER_BAZEL_SHA256}`,
      imageDigest: this.env.RUNNER_IMAGE_DIGEST,
      imageKey: this.env.RUNNER_IMAGE_KEY ?? "bazel",
      instance: this.env.RUNNER_INSTANCE_TYPE ?? "standard-2",
    };
    requireRunner(
      /^sha256:[a-f0-9]{64}$/.test(config.binaryDigest) &&
        config.bazelVersion === spec.bazelVersion &&
        config.imageDigest === spec.toolchainImageDigest,
      "RUNNER_CONFIG",
      "Runner binary/image configuration does not match the admitted recipe.",
      503,
    );
    requireRunner(
      this.ctx.container?.images?.[config.imageKey],
      "RUNNER_CONFIG",
      "A durable_object Container image binding is required.",
      503,
    );
    const image = this.ctx.container.images[config.imageKey];
    requireRunner(
      typeof image === "string" && image.endsWith(`@${config.imageDigest}`),
      "RUNNER_CONFIG",
      "Resolved Container image digest does not match the recipe.",
      503,
    );
    return { ...config, image };
  }
  async preflight(leaseId, body) {
    await this.ready;
    requireRunner(
      body.workspaceId === this.env.WORKSPACE_ID,
      "WORKSPACE_MISMATCH",
      "Runner workspace does not match.",
      403,
    );
    await validateSubmission(body);
    requireRunner(
      leaseId === body.lease.id,
      "FENCE_MISMATCH",
      "Runner preflight lease does not match.",
      409,
    );
    const previous = await this.read();
    if (previous) {
      assertBinding(previous, { ...body, fence: body.lease.fence }, leaseId);
      requireRunner(
        !previous.revoked && !previous.preAdmissionRejection,
        "LEASE_REVOKED",
        "The runner identity cannot be readmitted.",
        409,
      );
      requireRunner(
        previous.inputDigest === (await submissionDigest(body)),
        "IDEMPOTENCY_CONFLICT",
        "Runner preflight inputs changed.",
        409,
      );
    }
    this.config(body.spec);
    requireRunner(
      this.env.RUNNER_CAPACITY?.getByName,
      "CAPACITY_UNCONFIGURED",
      "Durable capacity acknowledgement is required.",
      503,
    );
    return {
      ready: true,
      leaseId,
      workspaceId: body.workspaceId,
      admittedProviderReference: previous?.providerReference ?? null,
    };
  }
  async rejectBeforeAdmission(body, inputDigest, error) {
    // This exact pre-state has no provider operation. Persist a tombstone so configuration
    // repair or a delayed submit cannot start work after the reserved slot is released.
    await this.update((current) => {
      requireRunner(
        !current && !this.ctx.container?.running,
        "RUNNER_UNKNOWN",
        "A pre-admission no-effect state could not be established.",
        503,
      );
      return {
        schemaVersion: 1,
        workspaceId: body.workspaceId,
        leaseId: body.lease.id,
        attemptId: body.attemptId,
        fence: body.lease.fence,
        inputDigest,
        providerReference: null,
        status: "unknown",
        revoked: true,
        preAdmissionRejection: error.code,
        reason: error.code,
        startAttempted: false,
        processStopped: true,
        instanceStopped: true,
        cleanupConfirmed: true,
        cleanupReason: "rejected-before-provider-admission",
        capacityRelease: { status: "pending", attempts: 0, nextAttemptAt: Date.now() },
      };
    }, Date.now() + CAPACITY_RETRY_MS);
    await this.releaseCapacity();
    await this.reconcileAlarm();
  }
  async invoke(operation, leaseId, body) {
    await this.ready;
    requireRunner(
      body.workspaceId === this.env.WORKSPACE_ID,
      "WORKSPACE_MISMATCH",
      "Runner workspace does not match.",
      403,
    );
    if (operation === "submit") {
      const inputDigest = await submissionDigest(body),
        previous = await this.read();
      if (previous) {
        assertBinding(previous, { ...body, fence: body.lease.fence }, leaseId);
        requireRunner(
          !previous.revoked,
          "LEASE_REVOKED",
          "The runner lease has a durable revocation tombstone.",
          409,
        );
        requireRunner(
          previous.inputDigest === inputDigest,
          "IDEMPOTENCY_CONFLICT",
          "Lease identity was reused with different inputs.",
          409,
        );
        this.schedule();
        return publicObservation(previous);
      }
      let runnerConfig;
      try {
        await validateSubmission(body);
        runnerConfig = this.config(body.spec);
      } catch (error) {
        if (["RUNNER_CONFIG", "RUNNER_UNAVAILABLE", "LEASE_EXPIRED"].includes(error.code))
          await this.rejectBeforeAdmission(body, inputDigest, error);
        throw error;
      }
      const now = Date.now();
      const state = await this.update((current) => {
        requireRunner(
          !current,
          "IDEMPOTENCY_CONFLICT",
          "Concurrent runner admission must be read back.",
          409,
        );
        return {
          schemaVersion: 1,
          workspaceId: body.workspaceId,
          leaseId,
          attemptId: body.attemptId,
          fence: body.lease.fence,
          inputDigest,
          request: body,
          runnerConfig,
          providerReference: `runner-job:${crypto.randomUUID()}`,
          controlToken: `${crypto.randomUUID()}${crypto.randomUUID()}`,
          expiresAt: body.lease.expiresAt,
          deadline: now + body.spec.limits.timeoutSeconds * 1000,
          admittedAt: now,
          status: "preparing",
          revoked: false,
          startAttempted: false,
          submitted: false,
          processStopped: false,
          instanceStopped: false,
        };
      }, now + 1);
      // Provider reference identifies this durably registered runner job, not an invented build receipt.
      this.schedule();
      return publicObservation(state);
    }
    requireRunner(
      ["poll", "readback", "cancel"].includes(operation),
      "NOT_FOUND",
      "Runner operation was not found.",
      404,
    );
    exact(
      body,
      [
        "workspaceId",
        "attemptId",
        "fence",
        ...(operation === "poll"
          ? ["expiresAt"]
          : operation === "cancel"
            ? ["revocationFence"]
            : []),
      ],
      "runner operation",
    );
    validateIdentity(body, leaseId);
    if (operation === "cancel") {
      integer(body.revocationFence, "revocationFence", body.fence + 1);
      await this.update((current) => {
        if (!current)
          return {
            schemaVersion: 1,
            workspaceId: body.workspaceId,
            leaseId,
            attemptId: body.attemptId,
            fence: body.fence,
            providerReference: null,
            status: "unknown",
            revoked: true,
            revocationFence: body.revocationFence,
            processStopped: true,
            startAttempted: false,
          };
        assertBinding(current, body, leaseId);
        return {
          ...current,
          revoked: true,
          revocationFence: Math.max(current.revocationFence ?? 0, body.revocationFence),
          status: "unknown",
        };
      }, Date.now() + CAPACITY_RETRY_MS);
      // Wait for an already-claimed start/submit before confirming cleanup. Cancellation may win during its I/O.
      if (this.driving) await this.driving;
      await this.stopContainer("cancelled");
      await this.reconcileAlarm();
      const state = await this.read();
      return {
        leaseId,
        fence: body.fence,
        revoked: true,
        processStopped: true,
        safeToRetry: true,
        providerReference: state.providerReference,
        instanceStopped: true,
      };
    }
    const state = await this.read();
    assertBinding(state, body, leaseId);
    if (operation === "poll" && !state.revoked && ["preparing", "running"].includes(state.status)) {
      validateLeaseExpiry(body.expiresAt, Date.now());
      await this.update((current) => {
        assertBinding(current, body, leaseId);
        requireRunner(
          !current.revoked && Date.now() < current.expiresAt && Date.now() < current.deadline,
          "LEASE_EXPIRED",
          "An expired execution lease cannot be revived.",
          409,
        );
        return {
          ...current,
          expiresAt: Math.min(Math.max(current.expiresAt, body.expiresAt), current.deadline),
        };
      });
    }
    // Readback may reconcile a stopped result after lease expiry, but never renews or submits work.
    await this.drive(operation === "readback");
    return publicObservation(await this.read());
  }
  schedule() {
    const work = this.drive().catch(() => {});
    this.ctx.waitUntil(work);
  }
  async alarm() {
    await this.drive();
  }
  async supervisor(pathname, body, state, maxBytes = 128 * 1024, method = "POST") {
    requireRunner(
      this.ctx.container?.running,
      "RUNNER_UNKNOWN",
      "The registered Container is not running.",
      503,
    );
    const response = await this.ctx.container.getTcpPort(8080).fetch(`http://runner${pathname}`, {
      method,
      headers: {
        authorization: `Bearer ${state.controlToken}`,
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 404) return null;
    requireRunner(
      response.ok && !response.redirected,
      "RUNNER_UNAVAILABLE",
      "The registered runner did not confirm its operation.",
      503,
    );
    return readJsonBounded(response.body, maxBytes, "runner response");
  }
  async inputs(state) {
    const [snapshot, resolved] = await Promise.all([
      callAdapter(
        this.env,
        "SOURCE",
        "/v1/snapshots/read",
        { workspaceId: state.workspaceId, snapshotHandle: state.request.snapshotHandle },
        MAX_SNAPSHOT_RECORD_BYTES,
      ),
      callAdapter(
        this.env,
        "SOURCE",
        "/v1/recipes/read",
        { workspaceId: state.workspaceId, recipeDigest: state.request.spec.recipeDigest },
        128 * 1024,
      ),
    ]);
    await verifySnapshotRecord(snapshot, state.request.spec.source);
    requireRunner(
      resolved.recipeDigest === state.request.spec.recipeDigest &&
        resolved.configurationDigest === state.request.spec.configurationDigest &&
        resolved.recipe?.bazelBinaryDigest === state.runnerConfig.binaryDigest &&
        resolved.recipe?.toolchainImageDigest === state.runnerConfig.imageDigest,
      "RECIPE_MISMATCH",
      "The trusted recipe does not match the installed runner distribution.",
      409,
    );
    return { snapshot, toolchainPolicy: resolved.recipe.configuration?.runnerToolchain ?? null };
  }
  async drive(readOnly = false) {
    if (this.driving) return this.driving;
    this.driving = this.advance(readOnly)
      .catch(async (error) => {
        const state = await this.read();
        if (state)
          await this.update((current) => ({
            ...current,
            reason: error.code ?? "runner-io-uncertain",
          }));
        if (
          state &&
          (error.status === 409 ||
            error.status === 400 ||
            error.status === 413 ||
            Date.now() >= state.expiresAt ||
            Date.now() >= state.deadline)
        ) {
          await this.stopContainer(error.code ?? "runner-authority-expired");
          await this.update((current) => ({
            ...current,
            status: current.authoritativeFailure === true ? "failed" : "unknown",
            processStopped: true,
          }));
        }
      })
      .finally(async () => {
        this.driving = null;
        await this.reconcileAlarm();
      });
    return this.driving;
  }
  async advance(readOnly) {
    let state = await this.read();
    if (!state) return;
    if (
      state.processStopped === true &&
      state.instanceStopped === true &&
      state.cleanupConfirmed === true
    ) {
      await this.releaseCapacity();
      return;
    }
    if (state.revoked) {
      await this.stopContainer("revoked");
      return;
    }
    if (!state.providerReference) return;
    if (state.manifestHandle) {
      await this.stopContainer("evidence-retained");
      return;
    }
    if (state.processStopped && !this.ctx.container?.running) {
      await this.stopContainer("observed-instance-stopped");
      return;
    }
    let snapshot;
    if (!state.startAttempted) {
      if (readOnly) return;
      requireRunner(
        Date.now() < state.expiresAt && Date.now() < state.deadline,
        "LEASE_EXPIRED",
        "Execution authority expired before dispatch.",
        409,
      );
      const inputs = await this.inputs(state);
      snapshot = inputs.snapshot;
      state = await this.update((current) => {
        requireRunner(
          !current.revoked &&
            !current.startAttempted &&
            Date.now() < current.expiresAt &&
            Date.now() < current.deadline,
          "LEASE_EXPIRED",
          "Runner dispatch was cancelled or expired.",
          409,
        );
        return { ...current, startAttempted: true, toolchainPolicy: inputs.toolchainPolicy };
      });
      requireRunner(
        !this.ctx.container.running,
        "RUNNER_CONFLICT",
        "Unexpected existing Container must be reconciled.",
        409,
      );
      const c = state.runnerConfig;
      this.ctx.container.start({
        image: c.image,
        instance: c.instance,
        enableInternet: false,
        env: {
          WORKSPACE_ID: state.workspaceId,
          RUNNER_CONTROL_TOKEN: state.controlToken,
          RUNNER_BAZEL_VERSION: c.bazelVersion,
          RUNNER_BAZEL_SHA256: c.binaryDigest.slice(7),
          RUNNER_IMAGE_DIGEST: c.imageDigest,
          RUNNER_RECIPE_DIGESTS: JSON.stringify([state.request.spec.recipeDigest]),
          ...(state.toolchainPolicy
            ? { RUNNER_TOOLCHAIN_POLICY: JSON.stringify(state.toolchainPolicy) }
            : {}),
        },
      });
      await this.ctx.container.setInactivityTimeout(KEEPALIVE_MS);
    }
    requireRunner(
      this.ctx.container,
      "RUNNER_UNKNOWN",
      "Container binding is unavailable; physical state cannot be observed.",
      503,
    );
    if (!this.ctx.container.running) {
      await this.update((current) => ({
        ...current,
        status: current.authoritativeFailure === true ? "failed" : "unknown",
        reason: "container-stopped-outcome-unknown",
      }));
      await this.stopContainer("observed-instance-stopped");
      return; // An interrupted Container is never restarted under the old execution identity.
    }
    await this.ctx.container.setInactivityTimeout(KEEPALIVE_MS);
    const health = await this.supervisor("/health", null, state, 4096, "GET");
    requireRunner(
      health?.ready &&
        health.protocolVersion === 1 &&
        health.binaryDigest === state.runnerConfig.binaryDigest &&
        health.imageDigest === state.runnerConfig.imageDigest &&
        health.bazelVersion === state.runnerConfig.bazelVersion,
      "RUNNER_IDENTITY_MISMATCH",
      "Container supervisor identity does not match its configured distribution.",
      409,
    );
    if (state.bootId && state.bootId !== health.bootId) {
      await this.update((current) => ({
        ...current,
        status: current.authoritativeFailure === true ? "failed" : "unknown",
        reason: "supervisor-generation-changed",
      }));
      await this.stopContainer("supervisor-generation-changed");
      return;
    }
    state = await this.update((current) => ({ ...current, bootId: health.bootId }));
    const route = `/v1/leases/${encodeURIComponent(state.leaseId)}`;
    let observed = await this.supervisor(`${route}/readback`, operationBody(state), state);
    if (!observed) {
      if (readOnly) return;
      requireRunner(
        !state.revoked && Date.now() < state.expiresAt && Date.now() < state.deadline,
        "LEASE_EXPIRED",
        "An absent process cannot be submitted after lease expiry.",
        409,
      );
      snapshot ??= (await this.inputs(state)).snapshot;
      state = await this.update((current) => {
        requireRunner(
          !current.revoked && Date.now() < current.expiresAt && Date.now() < current.deadline,
          "LEASE_EXPIRED",
          "Execution authority changed before supervisor submission.",
          409,
        );
        return { ...current, submitted: true };
      });
      observed = await this.supervisor(
        "/v1/leases",
        {
          submission: {
            ...state.request,
            lease: { ...state.request.lease, expiresAt: state.expiresAt },
          },
          snapshot,
          providerReference: state.providerReference,
        },
        state,
      );
    } else if (
      !readOnly &&
      ["preparing", "running"].includes(observed.status) &&
      Date.now() < state.expiresAt &&
      Date.now() < state.deadline
    ) {
      observed = await this.supervisor(
        `${route}/poll`,
        { ...operationBody(state), expiresAt: state.expiresAt },
        state,
      );
    }
    this.validateObservation(observed, state);
    state = await this.update((current) => {
      const next = { ...current, nodeObservation: observed };
      if (!current.revoked) {
        next.status =
          current.authoritativeFailure === true
            ? "failed"
            : observed.status === "succeeded"
              ? "unknown"
              : observed.status;
        if (observed.status === "failed") next.authoritativeFailure = true;
        for (const field of statusFields)
          if (observed[field] !== undefined) next[field] = observed[field];
      }
      return next;
    });
    if (state.revoked) {
      await this.stopContainer("revoked-during-observation");
      return;
    }
    if (
      observed.status === "failed" &&
      observed.evidenceStatus === "incomplete" &&
      observed.exportReady === false
    ) {
      await this.update((current) => ({ ...current, diagnosticPublication: "incomplete" }));
      await this.stopContainer("failed-diagnostic-collection-incomplete");
      return;
    }
    if (observed.processStopped !== true) {
      if (Date.now() >= state.expiresAt || Date.now() >= state.deadline) {
        await this.stopContainer("lease-or-execution-deadline");
        await this.update((current) => ({
          ...current,
          status: "unknown",
          reason: "execution-authority-expired",
        }));
      }
      return;
    }
    requireRunner(
      Number.isSafeInteger(observed.finishedAt) &&
        observed.finishedAt <= state.deadline &&
        observed.finishedAt <= state.expiresAt,
      "LATE_RUNNER_RESULT",
      "Completion was not observed within the admitted execution authority.",
      409,
    );
    requireRunner(
      Date.now() < observed.finishedAt + PUBLICATION_MS,
      "PUBLICATION_EXPIRED",
      "The bounded evidence-publication window expired.",
      409,
    );
    const exported = await this.supervisor(
      `${route}/export`,
      operationBody(state),
      state,
      RUNNER_LIMITS.maxExportJsonBytes,
    );
    requireRunner(
      exported && Array.isArray(exported.files),
      "EVIDENCE_NOT_READY",
      "Runner evidence is not available.",
      503,
    );
    if (observed.status === "failed" && !exported.files.some((file) => file.kind === "bep")) {
      await this.update((current) => ({
        ...current,
        reason: "failed-without-registerable-bep",
        diagnosticPublication: "incomplete",
      }));
      await this.stopContainer("failed-diagnostics-incomplete");
      return;
    }
    const staged = await callAdapter(
      this.env,
      "ARTIFACT",
      "/v1/manifests/stage",
      {
        workspaceId: state.workspaceId,
        buildId: state.request.buildId,
        attemptId: state.attemptId,
        specDigest: state.request.specDigest,
        sourceManifestDigest: state.request.spec.source.manifestDigest,
        recipeDigest: state.request.spec.recipeDigest,
        files: exported.files,
      },
      32 * 1024,
    );
    requireRunner(
      typeof staged.manifestHandle === "string" && staged.manifestHandle.length <= 1024,
      "INVALID_ARTIFACT_RECEIPT",
      "Artifact provider did not register a staging handle.",
      503,
    );
    await this.update((current) => {
      if (current.revoked) return current;
      requireRunner(
        Date.now() < observed.finishedAt + PUBLICATION_MS,
        "PUBLICATION_EXPIRED",
        "Artifact staging completed after the bounded publication window.",
        409,
      );
      return {
        ...current,
        manifestHandle: staged.manifestHandle,
        status:
          current.authoritativeFailure === true
            ? "failed"
            : observed.status === "succeeded" && exported.evidenceComplete === true
              ? "succeeded"
              : observed.status === "failed"
                ? "failed"
                : "unknown",
      };
    });
    await this.stopContainer("evidence-retained");
  }
  validateObservation(observed, state) {
    requireRunner(
      observed &&
        observed.leaseId === state.leaseId &&
        observed.attemptId === state.attemptId &&
        observed.fence === state.fence &&
        observed.providerReference === state.providerReference,
      "FENCE_MISMATCH",
      "Supervisor response changed the registered job identity.",
      409,
    );
    requireRunner(
      ["preparing", "running", "succeeded", "failed", "unknown"].includes(observed.status),
      "INVALID_RUNNER_RESULT",
      "Supervisor status is invalid.",
      503,
    );
    if (["succeeded", "failed"].includes(observed.status)) {
      integer(observed.exitCode, "exitCode", 0, 255);
      requireRunner(
        observed.processStopped === true &&
          typeof observed.bepComplete === "boolean" &&
          (observed.status !== "succeeded" ||
            (observed.exitCode === 0 && observed.bepComplete === true)) &&
          (observed.status !== "failed" || observed.exitCode !== 0),
        "INCOMPLETE_EVIDENCE",
        "Supervisor terminal observation is incomplete.",
        503,
      );
      requireRunner(
        Number.isSafeInteger(observed.finishedAt) &&
          observed.finishedAt >= state.admittedAt &&
          observed.finishedAt <= state.deadline &&
          observed.finishedAt <= state.expiresAt &&
          observed.finishedAt <= Date.now(),
        "LATE_RUNNER_RESULT",
        "Terminal observation is outside its admitted execution authority.",
        409,
      );
    }
  }
  async stopContainer(reason) {
    const state = await this.read();
    requireRunner(
      this.ctx.container || !state?.startAttempted || state.instanceStopped === true,
      "CLEANUP_UNCONFIRMED",
      "The Container binding is unavailable for a previously started instance.",
      503,
    );
    if (this.ctx.container?.running) await this.ctx.container.destroy();
    requireRunner(
      !this.ctx.container?.running,
      "CLEANUP_UNCONFIRMED",
      "Container termination is not confirmed.",
      503,
    );
    await this.update(
      (current) =>
        current
          ? {
              ...current,
              processStopped: true,
              instanceStopped: true,
              cleanupConfirmed: true,
              cleanupReason: reason,
              capacityRelease: current.capacityRelease ?? {
                status: "pending",
                attempts: 0,
                nextAttemptAt: Date.now(),
              },
            }
          : current,
      Date.now() + CAPACITY_RETRY_MS,
    );
    await this.releaseCapacity();
  }
  async releaseCapacity() {
    if (this.releasing) return this.releasing;
    this.releasing = this.acknowledgeCapacityRelease().finally(() => {
      this.releasing = null;
    });
    return this.releasing;
  }
  async acknowledgeCapacityRelease() {
    const state = await this.read();
    if (
      !state ||
      state.processStopped !== true ||
      state.instanceStopped !== true ||
      state.cleanupConfirmed !== true ||
      this.ctx.container?.running ||
      state.capacityRelease?.status === "acknowledged"
    )
      return;
    if ((state.capacityRelease?.nextAttemptAt ?? 0) > Date.now()) return;
    const pending = await this.update(
      (current) => ({
        ...current,
        capacityRelease: {
          ...current.capacityRelease,
          status: "pending",
          attempts: (current.capacityRelease?.attempts ?? 0) + 1,
          lastAttemptAt: Date.now(),
          nextAttemptAt: Date.now() + CAPACITY_RETRY_MS,
        },
      }),
      Date.now() + CAPACITY_RETRY_MS,
    );
    let timer;
    try {
      requireRunner(
        this.env.RUNNER_CAPACITY?.getByName,
        "CAPACITY_UNCONFIGURED",
        "Capacity release binding is unavailable.",
        503,
      );
      const result = await Promise.race([
        this.env.RUNNER_CAPACITY.getByName(state.workspaceId).release({
          workspaceId: state.workspaceId,
          leaseId: state.leaseId,
        }),
        new Promise((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                Object.assign(new Error("Capacity release acknowledgement timed out."), {
                  code: "CAPACITY_RELEASE_TIMEOUT",
                }),
              ),
            8000,
          );
        }),
      ]);
      requireRunner(
        result?.released === true,
        "CAPACITY_RELEASE_UNCONFIRMED",
        "Capacity release was not acknowledged.",
        503,
      );
      await this.update((current) => ({
        ...current,
        capacityRelease: {
          ...current.capacityRelease,
          status: "acknowledged",
          acknowledgedAt: Date.now(),
          nextAttemptAt: null,
          lastError: null,
        },
      }));
    } catch (error) {
      const retryAt =
        Date.now() +
        Math.min(
          60_000,
          CAPACITY_RETRY_MS * 2 ** Math.min(pending.capacityRelease.attempts - 1, 5),
        );
      await this.update(
        (current) => ({
          ...current,
          capacityRelease: {
            ...current.capacityRelease,
            status: "pending",
            nextAttemptAt: retryAt,
            lastError: error.code ?? "capacity-release-uncertain",
          },
        }),
        retryAt,
      );
    } finally {
      clearTimeout(timer);
    }
  }
  async reconcileAlarm() {
    await this.ready;
    await this.ctx.storage.transaction(async () => {
      const state = await this.ctx.storage.get("runner-v1");
      const stopped =
        state?.processStopped === true &&
        state?.instanceStopped === true &&
        state?.cleanupConfirmed === true &&
        !this.ctx.container?.running;
      if (!state || (stopped && state.capacityRelease?.status === "acknowledged"))
        await this.ctx.storage.deleteAlarm();
      else
        await this.ctx.storage.setAlarm(
          Math.max(
            Date.now() + CAPACITY_RETRY_MS,
            stopped ? (state.capacityRelease?.nextAttemptAt ?? 0) : 0,
          ),
        );
    });
  }
}
