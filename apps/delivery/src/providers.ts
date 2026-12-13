import {
  type ApprovalReceipt,
  type ClearanceSubject,
  DeliveryError,
  type DeliveryPorts,
  digest,
  requireCondition as ensure,
  type FlightRun,
  type LegDefinition,
  type ObjectRef,
  type OperationIntent,
  type OperationReceipt,
  type SqlFlightStore,
  validateReference,
  validId,
} from "@flightdeckhq/delivery";
import { Schema } from "effect";
import { authorize } from "./auth.ts";
import type { AuthContext, DeliveryEnv } from "./bindings.ts";
import { decodeExecution, verifyClaim } from "./executor-admission.ts";
import { allowsDeployment, kanbangerAccess } from "./hosted.ts";
import { boundedJson } from "./oauth-bridge.ts";
import {
  claimApprovalExecution,
  clearanceRegistration,
  openApprovalPorts,
} from "./openapproval.ts";
import * as Contract from "./schemas.ts";

const decode = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  value: unknown,
): S["Type"] => {
  try {
    return Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })(value);
  } catch {
    throw new DeliveryError(
      "invalid_provider_response",
      "A trusted provider returned a response outside its contract.",
      502,
    );
  }
};
function machineHeaders(token: string | undefined, pdp: string | undefined): Headers {
  ensure(
    token && pdp,
    "machine_grant_missing",
    "Configure the provider's machine Nathan and Gatekeeper grants.",
    503,
  );
  return new Headers({
    authorization: `Bearer ${token}`,
    "x-gatekeeper-authorization": `Bearer ${pdp}`,
    accept: "application/json",
  });
}
async function fetchProof(
  binding: Fetcher | undefined,
  origin: string,
  path: string,
  headers: Headers,
): Promise<Record<string, unknown>> {
  ensure(
    binding && origin.startsWith("https://") && new URL(origin).origin === origin,
    "provider_not_configured",
    "Configure the trusted provider service and exact origin.",
    503,
  );
  let response: Response;
  try {
    response = await binding.fetch(
      new Request(origin + path, {
        headers,
        signal: AbortSignal.timeout(10_000),
        redirect: "manual",
      }),
    );
  } catch {
    throw new DeliveryError(
      "provider_unavailable",
      "A required proof authority is unavailable.",
      503,
    );
  }
  ensure(
    response.ok,
    "proof_unavailable",
    "The authority did not return the required current proof.",
    response.status === 404 ? 404 : 503,
  );
  return boundedJson(response, 131072);
}
function assertDeploymentTarget(env: DeliveryEnv, subject: ClearanceSubject) {
  if (
    subject.environment ||
    ["deploy", "preview", "observe", "release", "publish"].includes(subject.leg.kind)
  )
    ensure(
      allowsDeployment(env, subject.workspaceId, subject.environment?.id ?? ""),
      "operation_not_dispatchable",
      "This target is outside the controller's registered environments.",
      403,
    );
}
// Identify the route from the immutable plan, including during readback. Never
// redirect an unavailable build to the environment mutation service.
function isBazel(leg?: Pick<LegDefinition, "kind" | "adapter">) {
  return leg?.kind === "build" && leg.adapter.id === "bazel-build";
}
function executorFor(env: DeliveryEnv, leg?: Pick<LegDefinition, "kind" | "adapter">) {
  return isBazel(leg) ? env.BAZEL_EXECUTOR : env.EXECUTOR;
}

export function assertAdapter(env: DeliveryEnv, subject: ClearanceSubject): void {
  let adapters: unknown;
  try {
    adapters = JSON.parse(env.EXECUTOR_ADAPTERS);
  } catch {
    throw new DeliveryError(
      "executor_not_configured",
      "Configure the trusted executor adapter registry.",
      503,
    );
  }
  ensure(
    executorFor(env, subject.leg) &&
      (!isBazel(subject.leg) ||
        (subject.environment === null &&
          subject.artifact === null &&
          /^(?:sha256:[a-f0-9]{64}|[a-f0-9]{40})$/.test(subject.leg.adapter.revision))) &&
      Array.isArray(adapters) &&
      adapters.some(
        (adapter) =>
          adapter &&
          typeof adapter === "object" &&
          adapter.id === subject.leg.adapter.id &&
          adapter.revision === subject.leg.adapter.revision &&
          Array.isArray(adapter.kinds) &&
          adapter.kinds.includes(subject.leg.kind),
      ),
    "adapter_not_registered",
    "This exact adapter revision and leg kind are not registered with the executor.",
    503,
  );
}
/** A plan's registered project and Kanbanger's workspace-scoped summary must agree. */
export async function requireAcceptedSpecification(
  env: DeliveryEnv,
  workspaceId: string,
  planId: string,
  ref: ObjectRef,
) {
  validateReference(ref, workspaceId);
  ensure(
    ref.authority === "kanbanger" &&
      ref.kind === "specification" &&
      /^[1-9]\d*$/.test(ref.revision),
    "invalid_specification",
    "Use a Kanbanger shaping session ID and its exact numeric revision.",
    400,
  );
  const access = kanbangerAccess(env, workspaceId);
  ensure(
    access,
    "kanbanger_not_configured",
    "Configure the matching Kanbanger service, read-only credential and workspace project mapping.",
    503,
  );
  const projectId = Object.hasOwn(access.plans, planId) ? access.plans[planId] : undefined;
  ensure(
    validId(projectId),
    "kanbanger_not_configured",
    "Register the Kanbanger project for this workspace and flight plan.",
    503,
  );
  const summary = await fetchProof(
    env.KANBANGER,
    access.origin,
    `/api/workspaces/${encodeURIComponent(workspaceId)}/shaping/sessions/${encodeURIComponent(ref.id)}/summary`,
    new Headers({
      authorization: "Bearer " + access.token,
      accept: "application/json",
    }),
  );
  const counts = summary.counts as { approved?: unknown; proposed?: unknown } | null;
  ensure(
    summary.projectId === projectId &&
      summary.id === ref.id &&
      Number.isSafeInteger(summary.revision) &&
      String(summary.revision) === ref.revision &&
      summary.status === "approved" &&
      counts?.proposed === 0 &&
      typeof counts.approved === "number" &&
      Number.isSafeInteger(counts.approved) &&
      counts.approved > 0,
    "specification_not_accepted",
    "Kanbanger has no current approved specification at this revision in the plan’s project.",
    409,
  );
}
export async function executorRequest(
  env: DeliveryEnv,
  path: string,
  method = "GET",
  payload?: unknown,
  leg?: Pick<LegDefinition, "kind" | "adapter">,
): Promise<Record<string, unknown>> {
  const executor = executorFor(env, leg);
  ensure(
    executor,
    "executor_not_configured",
    "Connect a trusted execution service before running this leg.",
    503,
  );
  let response: Response;
  try {
    response = await executor.fetch(
      new Request(`https://flightdeck-executor.internal${path}`, {
        method,
        headers: { "content-type": "application/json", accept: "application/json" },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
        signal: AbortSignal.timeout(20_000),
        redirect: "manual",
      }),
    );
  } catch {
    throw new DeliveryError(
      "executor_unavailable",
      "The executor outcome is not known. Reconcile the existing operation before retrying.",
      503,
    );
  }
  ensure(
    response.ok,
    "executor_unavailable",
    "The executor did not return an authoritative operation result.",
    503,
  );
  return boundedJson(response, 131072);
}
export function readOperationReceipt(value: unknown): OperationReceipt {
  return decode(Contract.Receipt, value);
}
export function deliveryPorts(
  env: DeliveryEnv,
  auth: AuthContext,
  store: SqlFlightStore,
  wake: () => Promise<void>,
): DeliveryPorts {
  const authorizeAction = (action: string, resource: Parameters<DeliveryPorts["authorize"]>[2]) =>
    authorize(auth, action, resource, {
      origin: env.GATEKEEPER_ORIGIN,
      resources: env.FLIGHTDECK_GATEKEEPER_RESOURCES,
      ...(env.GATEKEEPER ? { binding: env.GATEKEEPER } : {}),
    });
  return {
    storage: store,
    acceptedSpecification: (workspaceId, planId, ref) =>
      requireAcceptedSpecification(env, workspaceId, planId, ref),
    openApproval: openApprovalPorts(env, store),
    now: Date.now,
    authorize: async (actor, action, resource) => {
      ensure(
        actor.issuer === auth.actor.issuer && actor.subject === auth.actor.subject,
        "actor_mismatch",
        "Only the authenticated principal can issue this command.",
        403,
      );
      await authorizeAction(action, resource);
    },
    verification: async (id, subject, subjectDigest) => {
      const raw = await fetchProof(
        env.VERIFY,
        env.VERIFY_ORIGIN,
        `/api/v1/verdicts/${encodeURIComponent(id)}?workspaceId=${encodeURIComponent(subject.workspaceId)}`,
        machineHeaders(env.VERIFY_NATHAN_TOKEN, env.VERIFY_GATEKEEPER_TOKEN),
      );
      const verdict = decode(Contract.Verdict, raw);
      ensure(
        verdict.id === id &&
          verdict.workspaceId === subject.workspaceId &&
          verdict.subjectDigest === subjectDigest,
        "verdict_binding_mismatch",
        "Verify returned a verdict for different inputs.",
        409,
      );
      return verdict;
    },
    approvals: async (ids, subject, subjectDigest): Promise<ApprovalReceipt[]> => {
      if (!ids.length) return [];
      ensure(
        new Set(ids).size === ids.length,
        "duplicate_approval",
        "Approval references must be unique.",
        400,
      );
      return Promise.all(
        ids.map(async (id) => {
          const raw = await fetchProof(
            env.OPEN_APPROVAL,
            env.OPEN_APPROVAL_ORIGIN,
            `/api/v1/receipts/${encodeURIComponent(id)}?workspaceId=${encodeURIComponent(subject.workspaceId)}`,
            machineHeaders(env.OPEN_APPROVAL_NATHAN_TOKEN, env.OPEN_APPROVAL_GATEKEEPER_TOKEN),
          );
          const approval = decode(Contract.Approval, raw);
          ensure(
            approval.id === id &&
              approval.workspaceId === subject.workspaceId &&
              approval.subjectDigest === subjectDigest,
            "approval_binding_mismatch",
            "OpenApproval returned a receipt for different inputs.",
            409,
          );
          return approval;
        }),
      );
    },
    environment: async (workspaceId, environmentId) => {
      ensure(
        allowsDeployment(env, workspaceId, environmentId),
        "environment_not_registered",
        "This environment is outside the hosted controller's registered targets.",
        403,
      );
      const raw = await executorRequest(
        env,
        `/v1/workspaces/${encodeURIComponent(workspaceId)}/environments/${encodeURIComponent(environmentId)}`,
      );
      const observation = decode(Contract.Environment, raw);
      ensure(
        observation.id === environmentId && observation.epoch >= 0,
        "environment_mismatch",
        "Executor environment state is not authoritative for this target.",
        409,
      );
      return observation;
    },
    dispatchAuthorization: async (actor, subject, subjectDigest) => {
      assertDeploymentTarget(env, subject);
      assertAdapter(env, subject);
      await authorizeAction("flightdeck.leg.dispatch", {
        workspaceId: subject.workspaceId,
        kind: "flight",
        id: subject.runId,
        subjectDigest,
      });
      const now = Date.now();
      // This is a stored observation of the PDP's authenticated allow, never a client-supplied or signed Gatekeeper receipt.
      return {
        id: `gk-observation:${crypto.randomUUID()}`,
        authority: "gatekeeper",
        workspaceId: subject.workspaceId,
        subjectDigest,
        actor,
        action: "flightdeck.leg.dispatch",
        allowed: true,
        issuedAt: now,
        expiresAt: Math.min(now + 30_000, auth.expiresAt),
      };
    },
    executionReceipt: async (id: string, workspaceId: string, run: FlightRun, legId: string) => {
      const leg = run.legs.find((leg) => leg.id === legId);
      ensure(
        leg?.current.operationId,
        "operation_not_found",
        "This leg has no operation to reconcile.",
        404,
      );
      const definition = run.plan.legs.find((item) => item.id === legId);
      ensure(definition, "leg_not_found", "The receipt must belong to a published leg.", 404);
      const raw = await executorRequest(
        env,
        `/v1/workspaces/${encodeURIComponent(workspaceId)}/operations/${encodeURIComponent(leg.current.operationId)}/receipts/${encodeURIComponent(id)}`,
        "GET",
        undefined,
        definition,
      );
      const receipt = readOperationReceipt(raw);
      ensure(
        receipt.id === id &&
          receipt.operationId === leg.current.operationId &&
          receipt.workspaceId === workspaceId &&
          receipt.legId === legId,
        "receipt_reference_mismatch",
        "Executor returned a different immutable receipt.",
      );
      return receipt;
    },
    wake: async () => wake(),
  };
}
export async function dispatchOperation(
  env: DeliveryEnv,
  operation: OperationIntent,
  execute: boolean,
  admit?: () => void,
): Promise<OperationReceipt | null> {
  assertAdapter(env, operation.subject);
  const { subject, workspaceId, subjectDigest, id: operationId } = operation;
  const command = { schemaVersion: 1 as const, operationId, workspaceId, subjectDigest, subject };
  let payload: unknown;
  if (execute) {
    assertDeploymentTarget(env, operation.subject);
    ensure(
      admit,
      "operation_not_dispatchable",
      "A current local operation admission check is required before external execution.",
    );
    admit();
    if (isBazel(subject.leg)) {
      ensure(
        subject.workspaceId === workspaceId &&
          operation.legId === subject.leg.id &&
          operationId === `operation:${subject.runId}:${subject.leg.id}:${subject.leg.attempt}` &&
          (await digest(subject)) === subjectDigest,
        "execution_mismatch",
        "Build command differs from its admitted subject.",
      );
      admit();
    }
    const approvalClaim = await claimApprovalExecution(env, operation);
    // An awaited authority call may race a hold, cancellation or grant expiry.
    admit();
    try {
      await requireAcceptedSpecification(
        env,
        operation.workspaceId,
        operation.subject.plan.id,
        operation.subject.specification,
      );
    } catch {
      throw new DeliveryError(
        "specification_dispatch_blocked",
        "Kanbanger could not confirm the current approved revision before execution.",
        409,
      );
    }
    payload = { ...command, approvalClaim };
    if (isBazel(subject.leg)) {
      // The BuildDO protocol predates Runway permits. Independently re-read the
      // claimed authority after Kanbanger I/O and keep the permit out of Source.
      ensure(operation.actor, "approval_dispatch_blocked", "A dispatch actor is required.");
      const { policy } = clearanceRegistration(
        env,
        workspaceId,
        subject.plan.id,
        subject.plan.revision,
        subject.leg.id,
      );
      await verifyClaim(env, decodeExecution(payload), { policy, reader: operation.actor });
      payload = command;
    }
    ensure(
      approvalClaim.expiresAt > Date.now(),
      "approval_dispatch_blocked",
      "The OpenApproval execution claim expired before executor dispatch.",
      409,
    );
    admit();
  }
  const path = `/v1/workspaces/${encodeURIComponent(operation.workspaceId)}/operations/${encodeURIComponent(operation.id)}`;
  const result = await executorRequest(
    env,
    execute ? "/v1/operations" : path,
    execute ? "POST" : "GET",
    payload,
    subject.leg,
  );
  ensure(
    result.operationId === operation.id,
    "operation_reference_mismatch",
    "Executor returned a different operation.",
    502,
  );
  if (result.status === "running") {
    ensure(
      !result.receipt,
      "invalid_execution_response",
      "An active operation cannot carry a terminal receipt.",
      502,
    );
    return null;
  }
  ensure(
    result.receipt && ["succeeded", "failed", "unknown"].includes(String(result.status)),
    "invalid_execution_response",
    "An executor must return an observed status and receipt.",
    502,
  );
  const receipt = readOperationReceipt(result.receipt);
  ensure(
    receipt.status === result.status,
    "invalid_execution_response",
    "Executor status and receipt disagree.",
    502,
  );
  return receipt;
}
