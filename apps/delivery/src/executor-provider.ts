import {
  canonical,
  digest,
  requireCondition as ensure,
  type OperationReceipt,
} from "@flightdeckhq/delivery";
import { Schema as S } from "effect";
import type { Execute } from "./executor-admission.ts";
import { boundedJson } from "./oauth-bridge.ts";
import { Digest, Id, Receipt } from "./schemas.ts";

const Observation = S.Struct({ targetId: Id, workspaceId: Id, environmentId: Id, epoch: S.Int });
const Result = S.Struct({
  targetId: Id,
  operationId: Id,
  workspaceId: Id,
  subjectDigest: Digest,
  status: S.Literals(["running", "succeeded", "failed", "unknown"]),
  receipt: S.optionalKey(Receipt),
});
const strict = { onExcessProperty: "error" } as const;
const observation = S.decodeUnknownSync(Observation, strict);
const result = S.decodeUnknownSync(Result, strict);

async function provider(binding: Fetcher, targetId: string, path: string, body?: Execute) {
  const response = await binding.fetch(
    new Request(
      "https://runway-deploy-provider.internal/v1/targets/" + encodeURIComponent(targetId) + path,
      {
        method: body ? "POST" : "GET",
        ...(body && {
          headers: { "content-type": "application/json", "idempotency-key": body.operationId },
          body: JSON.stringify({ targetId, ...body }),
        }),
        redirect: "manual",
        signal: AbortSignal.timeout(6000),
      },
    ),
  );
  ensure(response.status === 200, "provider_unavailable", "Provider readback unavailable.", 503);
  return boundedJson(response, 131072);
}

export async function currentEpoch(
  binding: Fetcher,
  targetId: string,
  workspaceId: string,
  environmentId: string,
) {
  const current = observation(await provider(binding, targetId, ""));
  ensure(
    current.workspaceId === workspaceId &&
      current.targetId === targetId &&
      current.environmentId === environmentId &&
      current.epoch >= 0,
    "target_mismatch",
    "Provider did not confirm target ownership.",
    503,
  );
  return current.epoch;
}

// POST is allowed only on first admission. All ambiguous responses, including
// non-200s and missing observation records, leave the operation fenced for GET.
export async function providerOperation(
  binding: Fetcher,
  targetId: string,
  input: Execute,
  admittedAt: number,
  submit: boolean,
): Promise<OperationReceipt | undefined> {
  const { operationId, workspaceId, subjectDigest, subject } = input;
  const path = submit ? "/operations" : "/operations/" + encodeURIComponent(operationId);
  const raw = result(await provider(binding, targetId, path, submit ? input : undefined));
  ensure(
    raw.targetId === targetId &&
      raw.operationId === operationId &&
      raw.workspaceId === workspaceId &&
      raw.subjectDigest === subjectDigest,
    "provider_mismatch",
    "Provider operation mismatch.",
    503,
  );
  if (raw.status === "running") {
    ensure(!raw.receipt, "invalid_receipt", "Running operations cannot have receipts.", 503);
    return;
  }
  const r = raw.receipt;
  ensure(
    r &&
      r.status === raw.status &&
      r.operationId === operationId &&
      r.workspaceId === workspaceId &&
      r.subjectDigest === subjectDigest &&
      r.runId === subject.runId &&
      r.legId === subject.leg.id &&
      r.attempt === subject.leg.attempt &&
      canonical(r.adapter) === canonical(subject.leg.adapter) &&
      r.environmentEpoch === subject.environment!.epoch &&
      r.observedAt >= admittedAt &&
      r.observedAt <= Date.now() &&
      r.externalReference.trim() &&
      r.externalReference.length <= 2048 &&
      !r.externalReference.startsWith("executor-operation:") &&
      !r.id.startsWith("bridge-observation:") &&
      r.details.length <= 4000 &&
      canonical(r.artifact) === canonical(subject.artifact) &&
      (r.status === "succeeded"
        ? r.effects === "applied"
        : r.status === "failed"
          ? r.effects !== "unknown"
          : r.effects !== "none"),
    "invalid_receipt",
    "Missing or invalid deployment evidence.",
    503,
  );
  const { digest: hash, ...body } = r;
  ensure((await digest(body)) === hash, "invalid_receipt", "Receipt digest mismatch.", 503);
  if (r.status === "succeeded" || r.effects === "none") {
    const epoch = await currentEpoch(binding, targetId, workspaceId, subject.environment!.id);
    ensure(
      r.status === "succeeded" ? epoch === r.environmentEpoch + 1 : epoch === r.environmentEpoch,
      "epoch_mismatch",
      "Provider epoch does not confirm the observed effect.",
      503,
    );
  }
  return r;
}
