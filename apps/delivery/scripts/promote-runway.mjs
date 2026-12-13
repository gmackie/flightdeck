// A promotion consumes an existing clearance. It cannot create flights, reviews or receipts.
import { execFileSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual as same } from "node:util";
import { digest } from "../../../packages/delivery/src/hash.ts";
import {
  openApprovalDecision,
  parseOpenApprovalDecision,
} from "../../../packages/delivery/src/openapproval.ts";
import {
  publishPlan,
  validateInputs,
  validDigest,
  validId,
} from "../../../packages/delivery/src/plan.ts";
import { clearanceSubject } from "../../../packages/delivery/src/runtime.ts";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const stagingOrigin = "https://runway-delivery-staging.gmac.workers.dev";
const production = "https://runway.gmac.io";

class PromotionError extends Error {}
function requireThat(condition, message) {
  if (!condition) throw new PromotionError(message);
}

function validateConfig(env) {
  requireThat(
    env.GITHUB_SERVER_URL === "https://git.forgegraf.com" &&
      env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
      env.GITHUB_REPOSITORY === "gmackie/flightdeck" &&
      env.GITHUB_REF === "refs/heads/main" &&
      /^[a-f0-9]{40}$/.test(env.GITHUB_SHA),
    "Promotion requires manual Forgejo dispatch on the exact main commit of gmackie/flightdeck.",
  );
  requireThat(
    uuid.test(env.RUNWAY_WORKSPACE_ID) &&
      uuid.test(env.RUNWAY_SPECIFICATION_ID) &&
      validId(env.RUNWAY_REPOSITORY_ID) &&
      validDigest(env.RUNWAY_PLAN_REVISION) &&
      /^[1-9][0-9]*$/.test(env.RUNWAY_SPEC_REVISION) &&
      Number.isSafeInteger(Number(env.RUNWAY_SPEC_REVISION)) &&
      validId(env.RUNWAY_STAGING_ENVIRONMENT_ID) &&
      validId(env.RUNWAY_PRODUCTION_ENVIRONMENT_ID) &&
      env.RUNWAY_STAGING_ENVIRONMENT_ID !== env.RUNWAY_PRODUCTION_ENVIRONMENT_ID,
    "Register the workspace, repository, launch plan, specification ID and revision, and distinct targets.",
  );
  requireThat(
    validId(env.RUNWAY_FLIGHT_ID) && validDigest(env.RUNWAY_SUBJECT_DIGEST),
    "Supply a flight ID and its approved production subject digest.",
  );
  const tokens = [env.RUNWAY_PRODUCTION_APPLICATION_TOKEN, env.RUNWAY_PRODUCTION_PDP_TOKEN];
  requireThat(
    tokens.every((token) => typeof token === "string" && /^[^\s,]{1,16384}$/.test(token)) &&
      tokens[0] !== tokens[1],
    "Provide separate Nathan and Gatekeeper production grants.",
  );
}

async function publicRead(request, url) {
  const response = await request(url, {
    method: "GET",
    signal: AbortSignal.timeout(10_000),
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
  });
  requireThat(
    response.status === 200,
    "Runway public preflight failed with HTTP " + response.status + ".",
  );
  return response;
}

async function verifyController(request) {
  // Never send release grants to a bootstrap alias, redirect or staging issuer.
  const response = await publicRead(
    request,
    production + "/.well-known/oauth-protected-resource/mcp",
  );
  const metadata = await response.json();
  requireThat(
    metadata?.resource === production + "/mcp" &&
      same(metadata.authorization_servers, ["https://id.gmac.io/mcp-oauth"]) &&
      Array.isArray(metadata.scopes_supported) &&
      ["flightdeck:read", "flightdeck:write"].every((scope) =>
        metadata.scopes_supported.includes(scope),
      ),
    "Production Runway discovery does not match the registered Nathan authority.",
  );
}

async function verifyStaging(request, version) {
  const response = await publicRead(request, stagingOrigin + "/health");
  const health = await response.json();
  requireThat(
    health?.service === "runway-delivery" &&
      health.status === "available" &&
      response.headers.get("x-runway-version") === version,
    "Live staging differs from the verified predecessor version.",
  );
}

function client(env, request) {
  const base =
    production +
    "/api/v1/workspaces/" +
    env.RUNWAY_WORKSPACE_ID +
    "/flights/" +
    encodeURIComponent(env.RUNWAY_FLIGHT_ID);
  return async (path = "", command) => {
    const headers = {
      accept: "application/json",
      authorization: "Bearer " + env.RUNWAY_PRODUCTION_APPLICATION_TOKEN,
      "x-gatekeeper-authorization": "Bearer " + env.RUNWAY_PRODUCTION_PDP_TOKEN,
    };
    if (command) {
      headers["content-type"] = "application/json";
      // One key per reviewed flight, target, attempt, epoch and predecessor receipt.
      headers["idempotency-key"] = "runway-production-" + env.RUNWAY_SUBJECT_DIGEST.slice(7);
    }
    const response = await request(base + path, {
      method: command ? "POST" : "GET",
      headers,
      body: command ? JSON.stringify(command) : undefined,
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      cache: "no-store",
    });
    requireThat(
      response.status === 200,
      "Runway controller returned HTTP " + response.status + ".",
    );
    return response.json();
  };
}

function target(run, environmentId) {
  const matches = run.plan.legs.filter(
    (leg) => leg.kind === "deploy" && leg.environmentId === environmentId,
  );
  const legs = run.legs.filter((leg) => leg.id === matches[0]?.id);
  requireThat(
    matches.length === 1 && legs.length === 1,
    "Expected a unique registered deploy leg.",
  );
  return { leg: matches[0], attempt: legs[0].current };
}

async function verifyAttempt(run, { leg, attempt }, now) {
  const clearance = attempt.clearance;
  const pending = attempt.status === "ready";
  const operation = "operation:" + run.id + ":" + leg.id + ":" + attempt.attempt;
  const admitted = pending ? now : clearance?.consumedAt;
  requireThat(
    Number.isSafeInteger(attempt.attempt) &&
      attempt.attempt > 0 &&
      Number.isSafeInteger(admitted) &&
      admitted <= now &&
      Number.isSafeInteger(clearance?.createdAt) &&
      Number.isSafeInteger(clearance.expiresAt) &&
      clearance.createdAt <= admitted &&
      admitted < clearance.expiresAt &&
      validId(clearance.verdictId) &&
      !clearance.approvalIds.length &&
      (pending
        ? clearance.status === "granted" &&
          clearance.consumedAt === null &&
          clearance.operationId === null &&
          attempt.operationId === null
        : clearance.status === "consumed" &&
          clearance.operationId === operation &&
          attempt.operationId === operation &&
          attempt.startedAt === admitted &&
          validId(clearance.authorizationId) &&
          Number.isSafeInteger(clearance.authorizationExpiresAt) &&
          clearance.authorizationExpiresAt > admitted),
    "Missing or expired deployment clearance, Verify verdict or dispatch authorization.",
  );
  // Reconstruct the historical binding even after the flight has closed. This copy is local.
  const binding = await clearanceSubject(
    { ...run, status: "running" },
    leg.id,
    clearance.subject.environment,
  );
  requireThat(
    same(binding.subject, clearance.subject) && binding.subjectDigest === clearance.subjectDigest,
    "Clearance differs from the flight inputs, target, policy or predecessor receipts.",
  );
  const approval = parseOpenApprovalDecision(clearance.openApproval);
  requireThat(
    approval.workspaceId === run.workspaceId &&
      approval.subjectDigest === binding.subjectDigest &&
      same(approval.initiator, run.initiatedBy) &&
      approval.verification.verdictId === clearance.verdictId &&
      approval.evidenceDigest !== (await digest(null)) &&
      approval.issuedAt <= admitted &&
      admitted < approval.expiresAt &&
      admitted - approval.issuedAt <= leg.clearance.maxAgeSeconds * 1000 &&
      (approval.mode === "manual"
        ? approval.requiredApprovals >= Math.max(leg.clearance.requiredApprovals, 1) &&
          approval.approvals.length >= approval.requiredApprovals &&
          new Set(approval.approvals.map((vote) => vote.personId)).size ===
            approval.approvals.length &&
          new Set(approval.approvals.map((vote) => vote.id)).size === approval.approvals.length &&
          new Set(
            approval.approvals.map((vote) =>
              JSON.stringify([vote.actor.issuer, vote.actor.subject]),
            ),
          ).size === approval.approvals.length &&
          approval.approvals.every(
            (vote) =>
              !same(vote.actor, approval.initiator) &&
              !same(vote.actor, approval.requester) &&
              vote.decidedAt <= admitted &&
              admitted - vote.decidedAt <= leg.clearance.maxAgeSeconds * 1000,
          )
        : leg.clearance.mode === "auto" &&
          approval.requiredApprovals === 0 &&
          !approval.approvals.length),
    "OpenApproval decision does not authorize this deployment and Verify evidence.",
  );

  if (attempt.status !== "succeeded") {
    requireThat(attempt.receipt === null, "An unresolved receipt needs reconciliation.");
    return operation;
  }
  const { digest: receiptDigest, ...receipt } = attempt.receipt;
  requireThat(
    receipt.status === "succeeded" &&
      receipt.effects === "applied" &&
      receipt.workspaceId === run.workspaceId &&
      receipt.runId === run.id &&
      receipt.legId === leg.id &&
      receipt.attempt === attempt.attempt &&
      receipt.operationId === operation &&
      receipt.subjectDigest === binding.subjectDigest &&
      same(receipt.adapter, leg.adapter) &&
      receipt.environmentEpoch === binding.subject.environment.epoch &&
      same(receipt.artifact, run.inputs.artifact) &&
      validId(receipt.id) &&
      !receipt.id.startsWith("bridge-observation:") &&
      typeof receipt.externalReference === "string" &&
      receipt.externalReference.trim() &&
      !receipt.externalReference.startsWith("executor-operation:") &&
      Number.isSafeInteger(receipt.observedAt) &&
      admitted <= receipt.observedAt &&
      Number.isSafeInteger(attempt.finishedAt) &&
      receipt.observedAt <= attempt.finishedAt &&
      attempt.finishedAt <= now &&
      (await digest(receipt)) === receiptDigest,
    "Missing or mismatched immutable executor receipt for the deployment.",
  );
  return operation;
}

function workerVersion(receipt) {
  let details;
  if (typeof receipt.details === "string" && receipt.details.length <= 4000) {
    try {
      details = JSON.parse(receipt.details);
    } catch {
      // Unstructured or truncated evidence cannot establish the deployed Worker version.
    }
  }
  requireThat(
    details?.phase === "verified" &&
      typeof details.cloudflareVersionId === "string" &&
      uuid.test(details.cloudflareVersionId),
    "Missing verified Cloudflare Worker version in the executor receipt.",
  );
  return details.cloudflareVersionId;
}

async function inspect(run, env, now) {
  const workspace = env.RUNWAY_WORKSPACE_ID;
  const { revision, ...definition } = run.plan;
  requireThat(
    run.workspaceId === workspace &&
      run.id === env.RUNWAY_FLIGHT_ID &&
      Number.isSafeInteger(run.version) &&
      run.version > 0 &&
      ["running", "succeeded"].includes(run.status) &&
      definition.id === "runway-launch" &&
      definition.workspaceId === workspace &&
      revision === env.RUNWAY_PLAN_REVISION &&
      (await publishPlan(definition)).revision === revision,
    "Flight or published runway-launch revision mismatch, or flight stopped.",
  );
  validateInputs(run.inputs, workspace);
  requireThat(
    run.inputs.candidate.repositoryId === env.RUNWAY_REPOSITORY_ID &&
      run.inputs.candidate.headRevision === env.GITHUB_SHA &&
      same(run.inputs.specification, {
        authority: "kanbanger",
        kind: "specification",
        workspaceId: workspace,
        id: env.RUNWAY_SPECIFICATION_ID,
        revision: env.RUNWAY_SPEC_REVISION,
      }),
    "Flight has different source or Kanbanger specification pins.",
  );
  const staging = target(run, env.RUNWAY_STAGING_ENVIRONMENT_ID);
  const productionLeg = target(run, env.RUNWAY_PRODUCTION_ENVIRONMENT_ID);
  const { leg, attempt } = productionLeg;
  requireThat(
    staging.attempt.status === "succeeded" &&
      leg.dependsOn.includes(staging.leg.id) &&
      leg.clearance.mode === "manual" &&
      ["ready", "running", "succeeded"].includes(attempt.status) &&
      (run.status !== "succeeded" || attempt.status === "succeeded") &&
      attempt.clearance?.subjectDigest === env.RUNWAY_SUBJECT_DIGEST,
    "Require a successful staging predecessor and the reviewed manual production clearance.",
  );
  await verifyAttempt(run, staging, now);
  const operation = await verifyAttempt(run, productionLeg, now);
  const stagingVersion = workerVersion(staging.attempt.receipt);
  const version = attempt.status === "succeeded" ? workerVersion(attempt.receipt) : null;
  requireThat(
    version !== stagingVersion,
    "Production and staging must have distinct Worker versions.",
  );
  return {
    leg,
    attempt,
    operation,
    stagingReceipt: staging.attempt.receipt.digest,
    stagingVersion,
    version,
  };
}

async function dispatch(api, run, { leg, attempt, operation }, now) {
  const { subject, subjectDigest, verdictId, openApproval } = attempt.clearance;
  const binding = await api("/legs/" + encodeURIComponent(leg.id) + "/binding");
  requireThat(same(binding, { subject, subjectDigest }), "Live target or binding changed.");
  const input = { legId: leg.id, subjectDigest, verdictId, expectedVersion: run.version };
  const view = await api(
    "/clearance-requests/" + openApproval.requestId + "?" + new URLSearchParams(input),
  );
  const checkedAt = now();
  requireThat(
    view.request?.state === "approved" &&
      view.request.observedAt <= checkedAt &&
      checkedAt - view.request.observedAt <= 30_000 &&
      checkedAt < attempt.clearance.expiresAt &&
      checkedAt < openApproval.expiresAt &&
      view.request.claim === null &&
      same(openApprovalDecision(view.request), openApproval),
    "OpenApproval no longer grants the reviewed clearance.",
  );
  // The controller rechecks the accepted specification, Verify, OpenApproval and Gatekeeper.
  const result = await api("/commands", {
    type: "dispatch",
    ...input,
    approvalRequestId: openApproval.requestId,
  });
  requireThat(
    result.operationId === operation,
    "Dispatch returned another operation. Reconcile the flight.",
  );
}

function checkHealth(version) {
  execFileSync(process.execPath, ["scripts/check-staging.mjs", "--production"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: { RUNWAY_EXPECTED_VERSION: version },
    stdio: "inherit",
  });
}

export async function promoteRunway(
  env,
  {
    request = fetch,
    now = Date.now,
    sleep = (ms) => pause(ms),
    health = checkHealth,
    log = console.log,
  } = {},
) {
  validateConfig(env);
  await verifyController(request);
  const api = client(env, request);
  let run = await api();
  const initial = await inspect(run, env, now());
  let current = initial;
  if (initial.attempt.status === "ready") {
    await verifyStaging(request, initial.stagingVersion);
    await dispatch(api, run, initial, now);
    run = await api();
    current = await inspect(run, env, now());
  }
  const deadline = now() + 10 * 60_000;
  for (;;) {
    const { attempt, operation, stagingReceipt } = current;
    requireThat(
      operation === initial.operation &&
        stagingReceipt === initial.stagingReceipt &&
        same(attempt.clearance.openApproval, initial.attempt.clearance.openApproval),
      "Deployment changed during readback. Reconcile the original operation.",
    );
    if (attempt.status === "succeeded") {
      const evidence = {
        target: production,
        revision: env.GITHUB_SHA,
        stagingReceipt,
        artifact: run.inputs.artifact.digest,
        subject: env.RUNWAY_SUBJECT_DIGEST,
        receipt: attempt.receipt.digest,
      };
      log(JSON.stringify({ ...evidence, health: "pending" }));
      await health(current.version);
      return { ...evidence, health: "passed" };
    }
    requireThat(
      attempt.status === "running" && now() < deadline,
      "No confirmed executor receipt. Reconcile the same flight before retrying.",
    );
    await sleep(5_000);
    run = await api();
    current = await inspect(run, env, now());
  }
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await promoteRunway(process.env)));
  } catch (error) {
    console.error(
      error instanceof PromotionError
        ? error.message
        : "Promotion could not be verified. Inspect the same Runway flight and production health.",
    );
    process.exitCode = 1;
  }
}
