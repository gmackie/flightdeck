import {
  canonical,
  DeliveryError,
  digest,
  requireCondition as ensure,
  type OpenApprovalContext,
  type OpenApprovalView,
  type OperationIntent,
  type OperationReceipt,
  openApprovalDecision,
  parseOpenApprovalDecision,
  parseOpenApprovalRecord,
  type SqlFlightStore,
  validateOpenApprovalView,
  validDigest,
  validId,
} from "@flightdeckhq/delivery";
import type { DeliveryEnv } from "./bindings.ts";
import { boundedJson } from "./oauth-bridge.ts";

type Registration = {
  workspaceId: string;
  planId: string;
  planRevision: string;
  legId: string;
  policy: { id: string; revision: string; digest: string };
};
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: string[]) =>
  Object.keys(value).length === allowed.length &&
  Object.keys(value).every((key) => allowed.includes(key));
const registryError = () =>
  new DeliveryError(
    "approval_policy_not_configured",
    "Configure an exact server-owned OpenApproval policy registration for this leg.",
    503,
  );

/** Registrations are deployment configuration. Public callers cannot select a weaker policy. */
export function clearanceRegistration(
  env: DeliveryEnv,
  workspaceId: string,
  planId: string,
  planRevision: string,
  legId: string,
): Registration {
  const text = env.RUNWAY_CLEARANCE_POLICIES;
  if (!text || text.length > 262144) throw registryError();
  let values: unknown;
  try {
    values = JSON.parse(text);
  } catch {
    throw registryError();
  }
  if (!Array.isArray(values) || !values.length || values.length > 128) throw registryError();
  const seen = new Set<string>();
  for (const value of values) {
    if (
      !object(value) ||
      !keys(value, ["workspaceId", "planId", "planRevision", "legId", "policy"]) ||
      !validId(value.workspaceId) ||
      !validId(value.planId) ||
      !validDigest(value.planRevision) ||
      !validId(value.legId) ||
      !object(value.policy) ||
      !keys(value.policy, ["id", "revision", "digest"]) ||
      !validId(value.policy.id) ||
      !validDigest(value.policy.revision) ||
      !validDigest(value.policy.digest)
    )
      throw registryError();
    const key = JSON.stringify([value.workspaceId, value.planId, value.planRevision, value.legId]);
    if (seen.has(key)) throw registryError();
    seen.add(key);
  }
  const registration = (values as Registration[]).find(
    (row) =>
      row.workspaceId === workspaceId &&
      row.planId === planId &&
      row.planRevision === planRevision &&
      row.legId === legId,
  );
  if (!registration) throw registryError();
  return structuredClone(registration);
}

/** Private service binding only. There is intentionally no public URL/network fallback. */
export async function openApprovalRequest(
  env: Pick<DeliveryEnv, "OPEN_APPROVAL_CLEARANCE" | "OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN">,
  operation: "submit" | "read" | "claim-execution" | "record-result",
  payload: unknown,
) {
  ensure(
    env.OPEN_APPROVAL_CLEARANCE &&
      env.OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN &&
      env.OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN.length >= 32 &&
      env.OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN.length <= 4096,
    "approval_bridge_not_configured",
    "Connect the qualified private OpenApproval Runway bridge and its dedicated machine credential.",
    503,
  );
  let response: Response;
  try {
    response = await env.OPEN_APPROVAL_CLEARANCE.fetch(
      new Request(`https://openapproval-runway.internal/v1/runway/${operation}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(payload),
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
      }),
    );
  } catch {
    throw new DeliveryError(
      "approval_authority_unavailable",
      "The approval authority could not confirm the outcome. Reconcile the same request before retrying.",
      503,
    );
  }
  // Never return provider exceptions or supplied error strings to REST/MCP.
  ensure(
    response.ok,
    "approval_authority_unavailable",
    "The approval authority did not return a current authoritative record.",
    response.status === 404 ? 404 : response.status === 409 ? 409 : 503,
  );
  let value: unknown;
  try {
    value = await boundedJson(response, 131072);
  } catch {
    throw new DeliveryError(
      "approval_response_invalid",
      "The approval authority returned an invalid response.",
      502,
    );
  }
  ensure(
    object(value) &&
      keys(value, ["ok", "data"]) &&
      value.ok === true &&
      object(value.data) &&
      keys(value.data, ["request"]),
    "approval_response_invalid",
    "The approval authority returned an invalid response.",
    502,
  );
  return parseOpenApprovalRecord(value.data.request);
}

function reviewUrl(env: DeliveryEnv, requestId: string): string | null {
  if (!env.OPEN_APPROVAL_REVIEW_BASE_URL) return null;
  try {
    const base = new URL(env.OPEN_APPROVAL_REVIEW_BASE_URL);
    if (
      base.protocol !== "https:" ||
      base.username ||
      base.password ||
      base.search ||
      base.hash ||
      !base.pathname.endsWith("/")
    )
      throw new Error();
    return new URL(encodeURIComponent(requestId), base).href;
  } catch {
    throw new DeliveryError(
      "approval_review_not_configured",
      "Configure an authenticated OpenApproval review page base URL without bearer capabilities.",
      503,
    );
  }
}

function registrationFor(env: DeliveryEnv, context: OpenApprovalContext): Registration {
  return clearanceRegistration(
    env,
    context.subject.workspaceId,
    context.subject.plan.id,
    context.subject.plan.revision,
    context.subject.leg.id,
  );
}

function view(
  env: DeliveryEnv,
  registration: Registration,
  request: ReturnType<typeof parseOpenApprovalRecord>,
): OpenApprovalView {
  ensure(
    request.policy.id === registration.policy.id &&
      request.policy.revision === registration.policy.revision &&
      request.policy.digest === registration.policy.digest,
    "approval_policy_changed",
    "OpenApproval policy no longer matches the registered clearance policy. Request fresh review.",
  );
  return {
    request,
    reviewUrl: reviewUrl(env, request.id),
    retryAfterSeconds: request.state === "pending" ? 15 : null,
  };
}

/** Durable identity reservation; a pending result is re-read, never cached as a completed command. */
export function openApprovalPorts(env: DeliveryEnv, store: SqlFlightStore) {
  store.sql.exec(
    "CREATE TABLE IF NOT EXISTS runway_approval_submissions (workspace TEXT NOT NULL, run_id TEXT NOT NULL, command_id TEXT NOT NULL, fingerprint TEXT NOT NULL, request_id TEXT, PRIMARY KEY(workspace,run_id,command_id))",
  );
  return {
    request: async (context: OpenApprovalContext, commandId: string): Promise<OpenApprovalView> => {
      ensure(validId(commandId), "invalid_command", "Use a stable idempotency command ID.", 400);
      const registration = registrationFor(env, context);
      // Validate navigation configuration before reserving or sending a submission.
      reviewUrl(env, `rwc_${"0".repeat(64)}`);
      const input = {
        version: 1 as const,
        workspaceId: context.subject.workspaceId,
        subject: context.subject,
        subjectDigest: context.subjectDigest,
        initiator: context.initiatedBy,
        requester: context.actor,
        policy: { id: registration.policy.id, revision: registration.policy.revision },
        verification: {
          verdictId: context.verdict?.id ?? null,
          verdictDigest: await digest(context.verdict),
        },
      };
      const fingerprint = await digest({ input, policyDigest: registration.policy.digest });
      store.atomic.transactionSync(() => {
        const previous = store.sql
          .exec<{ fingerprint: string }>(
            "SELECT fingerprint FROM runway_approval_submissions WHERE workspace=? AND run_id=? AND command_id=?",
            input.workspaceId,
            input.subject.runId,
            commandId,
          )
          .toArray()[0];
        ensure(
          !previous || previous.fingerprint === fingerprint,
          "idempotency_conflict",
          "This submission key already belongs to another immutable approval intent.",
        );
        if (!previous)
          store.sql.exec(
            "INSERT INTO runway_approval_submissions(workspace,run_id,command_id,fingerprint,request_id) VALUES(?,?,?,?,NULL)",
            input.workspaceId,
            input.subject.runId,
            commandId,
            fingerprint,
          );
      });
      const request = await openApprovalRequest(env, "submit", input);
      const result = await validateOpenApprovalView(
        view(env, registration, request),
        context,
        Date.now(),
        true,
      );
      store.atomic.transactionSync(() => {
        const previous = store.sql
          .exec<{ fingerprint: string; request_id: string | null }>(
            "SELECT fingerprint,request_id FROM runway_approval_submissions WHERE workspace=? AND run_id=? AND command_id=?",
            input.workspaceId,
            input.subject.runId,
            commandId,
          )
          .toArray()[0];
        ensure(
          previous?.fingerprint === fingerprint &&
            (!previous.request_id || previous.request_id === request.id),
          "approval_submission_conflict",
          "The authority changed the identity of an existing approval submission.",
        );
        store.sql.exec(
          "UPDATE runway_approval_submissions SET request_id=? WHERE workspace=? AND run_id=? AND command_id=?",
          request.id,
          input.workspaceId,
          input.subject.runId,
          commandId,
        );
      });
      return result;
    },
    read: async (requestId: string, context: OpenApprovalContext): Promise<OpenApprovalView> => {
      ensure(
        /^rwc_[a-f0-9]{64}$/.test(requestId),
        "approval_reference_invalid",
        "Use the authoritative approval request reference.",
        400,
      );
      const registration = registrationFor(env, context);
      const request = await openApprovalRequest(env, "read", {
        version: 1,
        workspaceId: context.subject.workspaceId,
        requestId,
        actor: context.actor,
      });
      return view(env, registration, request);
    },
  };
}

/** A current one-operation claim is obtained after local intent commit and before executor POST. */
export async function claimApprovalExecution(env: DeliveryEnv, operation: OperationIntent) {
  ensure(
    operation.openApproval && operation.actor,
    "approval_dispatch_blocked",
    "This operation lacks the required OpenApproval decision and authenticated dispatch actor.",
  );
  const admitted = parseOpenApprovalDecision(operation.openApproval);
  const registration = clearanceRegistration(
    env,
    operation.workspaceId,
    operation.subject.plan.id,
    operation.subject.plan.revision,
    operation.legId,
  );
  ensure(
    canonical(admitted.policy) === canonical(registration.policy),
    "approval_dispatch_blocked",
    "The registered approval policy changed before dispatch.",
  );
  const body = {
    version: 1 as const,
    workspaceId: operation.workspaceId,
    requestId: admitted.requestId,
    actor: operation.actor,
  };
  const check = (record: ReturnType<typeof parseOpenApprovalRecord>) => {
    const now = Date.now();
    ensure(
      record.state === "approved" && record.expiresAt > now,
      "approval_dispatch_blocked",
      "OpenApproval no longer permits dispatch for this request.",
    );
    ensure(
      record.id === admitted.requestId &&
        record.workspaceId === operation.workspaceId &&
        record.subjectDigest === operation.subjectDigest &&
        record.observedAt <= now &&
        now - record.observedAt <= 30000 &&
        canonical(openApprovalDecision(record)) === canonical(admitted),
      "approval_dispatch_blocked",
      "The approved subject, policy, evidence or authority changed before dispatch.",
    );
  };
  const current = await openApprovalRequest(env, "read", body);
  check(current);
  const claimed = await openApprovalRequest(env, "claim-execution", {
    ...body,
    expectedRevision: current.revision,
    idempotencyKey: `claim:${(await digest({ operationId: operation.id, requestId: admitted.requestId })).slice(7)}`,
    operationId: operation.id,
  });
  check(claimed);
  const now = Date.now();
  ensure(
    claimed.claim &&
      claimed.claim.operationId === operation.id &&
      claimed.claim.state === "claimed" &&
      claimed.claim.result === null &&
      claimed.claim.receiptId === null &&
      claimed.claim.claimedAt <= now &&
      claimed.claim.expiresAt > now &&
      claimed.claim.expiresAt <= claimed.expiresAt &&
      claimed.claim.expiresAt - claimed.claim.claimedAt <= 120000,
    "approval_dispatch_blocked",
    "A fresh claim for this exact operation is required before executor dispatch.",
  );
  return {
    schema: "runway.openapproval-execution/v1" as const,
    requestId: claimed.id,
    decisionId: claimed.decisionId!,
    ...claimed.claim,
  };
}

/** Execution observation is recorded locally first; the durable outbox retries this exact settlement. */
export async function recordApprovalExecution(
  env: DeliveryEnv,
  operation: OperationIntent,
  receipt: OperationReceipt,
): Promise<void> {
  ensure(
    operation.openApproval && operation.actor,
    "approval_result_invalid",
    "The result has no admitted approval identity.",
    502,
  );
  const requestId = operation.openApproval.requestId;
  const body = {
    version: 1 as const,
    workspaceId: operation.workspaceId,
    requestId,
    actor: operation.actor,
  };
  const request = await openApprovalRequest(env, "read", body);
  ensure(
    request.id === requestId &&
      request.workspaceId === operation.workspaceId &&
      request.subjectDigest === operation.subjectDigest,
    "approval_result_invalid",
    "The approval authority returned a different execution subject.",
    502,
  );
  // A local admission refusal can occur before OpenApproval ever grants a claim.
  if (request.claim === null && receipt.status === "failed" && receipt.effects === "none") return;
  ensure(
    request.claim?.operationId === operation.id,
    "approval_result_unresolved",
    "Reconcile the existing approval execution claim before recording its outcome.",
  );
  // An older unknown observation must not attempt to downgrade an already settled claim.
  if (
    receipt.status === "unknown" &&
    request.claim.state === "settled" &&
    ["succeeded", "failed"].includes(request.claim.result ?? "") &&
    request.claim.receiptId !== null
  )
    return;
  const settled = await openApprovalRequest(env, "record-result", {
    ...body,
    idempotencyKey: `result:${(await digest({ operationId: operation.id, receiptId: receipt.id, digest: receipt.digest })).slice(7)}`,
    operationId: operation.id,
    permitId: request.claim.permitId,
    result: receipt.status,
    receiptId: receipt.id,
  });
  const acknowledged =
    settled.claim &&
    (receipt.status === "unknown"
      ? (settled.claim.state === "uncertain" &&
          settled.claim.result === "unknown" &&
          settled.claim.receiptId === receipt.id) ||
        (settled.claim.state === "settled" &&
          ["succeeded", "failed"].includes(settled.claim.result ?? ""))
      : settled.claim.state === "settled" &&
        settled.claim.result === receipt.status &&
        settled.claim.receiptId === receipt.id);
  ensure(
    settled.id === requestId &&
      settled.workspaceId === operation.workspaceId &&
      settled.subjectDigest === operation.subjectDigest &&
      settled.claim?.operationId === operation.id &&
      settled.claim.permitId === request.claim.permitId &&
      acknowledged,
    "approval_result_invalid",
    "The approval authority did not acknowledge the exact observed operation.",
    502,
  );
}
