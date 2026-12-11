import { DeliveryError } from "./errors.ts";
import { digest } from "./hash.ts";
import { validDigest, validId } from "./plan.ts";

/** Metadata only. The authenticated host, not an MCP body, supplies the identity. */
export type CustodyRequest = {
  schema: "runway.secret-custody/v1";
  requestId: string;
  idempotencyKey: string;
  principalId: string;
  clientId: string;
  sessionId: string;
  workspaceId: string;
  systemId: string;
  environmentId: string;
  environmentRevision: string;
  requirementId: string;
  consumerId: string;
  ownershipEpoch: number;
  policyRevision: string;
  expiresAt: number;
  method: "cloudflare-mint" | "private-capture";
};

/** Returned by current server policy; never selected by a public intake caller. */
export type CustodyTarget = {
  accountId: string;
  storeId: string;
  secretName: string;
  serviceScope: "workers";
  mintTemplateId: string | null;
  mintPolicyDigest: string | null;
  mintExpiresAt: number | null;
};

export type CustodyPhase =
  | "claimed"
  | "capturing"
  | "minting"
  | "minted"
  | "storing"
  | "stored"
  | "rejected"
  | "unknown"
  | "blocked"
  | "cancelled"
  | "revoking"
  | "revoked"
  | "revoke-rejected"
  | "revoke-unknown";
export type CustodyReason =
  | null
  | "cancelled"
  | "expired"
  | "authorization-changed"
  | "mint-rejected"
  | "mint-unknown"
  | "capture-unknown"
  | "invalid-private-value"
  | "store-rejected"
  | "store-unknown"
  | "cleanup-not-authorized"
  | "journal-unavailable";
export type CustodyRecord = {
  request: CustodyRequest;
  target: CustodyTarget;
  fingerprint: string;
  revision: number;
  phase: CustodyPhase;
  cancelRequested: boolean;
  tokenId: string | null;
  secretId: string | null;
  storeStatus: "active" | "pending" | "rejected" | "unknown" | null;
  reason: CustodyReason;
};

/** A reference/observation; it grants no secret read, binding or deployment access. */
export type CustodyReceipt = {
  schema: "runway.secret-custody-receipt/v1";
  requestId: string;
  workspaceId: string;
  systemId: string;
  environmentId: string;
  environmentRevision: string;
  requirementId: string;
  consumerId: string;
  fingerprint: string;
  revision: number;
  phase: CustodyPhase;
  cancelRequested: boolean;
  accountId: string;
  storeId: string;
  secretName: string;
  tokenId: string | null;
  secretId: string | null;
  storeStatus: CustodyRecord["storeStatus"];
  reason: CustodyReason;
  journaled: boolean;
  validated: false;
  usable: false;
  bound: false;
  dispatchEnabled: false;
};

export type CustodyAuthorization = {
  principalId: string;
  clientId: string;
  sessionId: string;
  target: CustodyTarget;
};

export interface CustodyPolicyPort {
  /**
   * Verify authentication independently of request.principalId/clientId/sessionId.
   * Recheck grants, environment revision, actual target and ownership at each boundary.
   * Compensation authorizes only this operation's exact minted token at its original
   * target, even if intake expiry/cancellation now prevents further provisioning.
   * This interface is not an authorization implementation or a public endpoint.
   */
  authorize(
    authentication: unknown,
    input: {
      operation: "execute" | "inspect" | "cancel" | "compensate";
      request: CustodyRequest;
      boundTarget: CustodyTarget | null;
      mintedTokenId: string | null;
    },
  ): Promise<CustodyAuthorization>;
}

export interface CustodyJournalPort {
  read(key: string): Promise<CustodyRecord | null>;
  /**
   * Atomically and durably claim BOTH key and replayKey. Return the original record
   * on either collision. A claim is never reissued after timeout, worker eviction,
   * error, lease expiry or a lost acknowledgement. Those require reconciliation.
   */
  claim(
    key: string,
    replayKey: string,
    initial: CustodyRecord,
  ): Promise<{ claimed: boolean; record: CustodyRecord }>;
  /** Durable fenced CAS. False means no write; a thrown error has unknown outcome. */
  compareAndSwap(key: string, expectedRevision: number, next: CustodyRecord): Promise<boolean>;
}

export type CustodyDispatch = {
  request: CustodyRequest;
  target: CustodyTarget;
  fingerprint: string;
  revision: number;
};
export type MintOutcome =
  | { kind: "minted"; tokenId: string; value: string }
  | { kind: "rejected" }
  | { kind: "unknown" };
export type StoreOutcome =
  | { kind: "stored"; secretId: string; status: "active" | "pending" }
  | { kind: "rejected" }
  | { kind: "unknown" };
export type RevokeOutcome = { kind: "revoked" | "rejected" | "unknown" };

export interface CustodyProviderPort {
  /**
   * Trusted, policy-bound implementations only. Check the dispatch fence at the
   * mutation boundary; never transparently retry an ambiguous write. No raw
   * response/error logging. The value is transient and never a public tool result.
   */
  mint(dispatch: CustodyDispatch): Promise<MintOutcome>;
  store(dispatch: CustodyDispatch, value: string): Promise<StoreOutcome>;
  revoke(dispatch: CustodyDispatch, mintedTokenId: string): Promise<RevokeOutcome>;
}

export interface CustodyPrivateInputPort {
  /**
   * Host-owned one-use capture, bound to this exact authorized destination/session.
   * Consume a private handle inside the host; never export it to general tools,
   * files, model context or arbitrary URLs. Await accept; deliver at most once.
   */
  consume(dispatch: CustodyDispatch, accept: (value: string) => Promise<void>): Promise<void>;
}

const requestKeys = [
  "schema",
  "requestId",
  "idempotencyKey",
  "principalId",
  "clientId",
  "sessionId",
  "workspaceId",
  "systemId",
  "environmentId",
  "environmentRevision",
  "requirementId",
  "consumerId",
  "ownershipEpoch",
  "policyRevision",
  "expiresAt",
  "method",
];
const targetKeys = [
  "accountId",
  "storeId",
  "secretName",
  "serviceScope",
  "mintTemplateId",
  "mintPolicyDigest",
  "mintExpiresAt",
];
const phases: CustodyPhase[] = [
  "claimed",
  "capturing",
  "minting",
  "minted",
  "storing",
  "stored",
  "rejected",
  "unknown",
  "blocked",
  "cancelled",
  "revoking",
  "revoked",
  "revoke-rejected",
  "revoke-unknown",
];
const reasons: CustodyReason[] = [
  null,
  "cancelled",
  "expired",
  "authorization-changed",
  "mint-rejected",
  "mint-unknown",
  "capture-unknown",
  "invalid-private-value",
  "store-rejected",
  "store-unknown",
  "cleanup-not-authorized",
  "journal-unavailable",
];
const terminal = new Set<CustodyPhase>([
  "stored",
  "rejected",
  "unknown",
  "blocked",
  "cancelled",
  "revoked",
  "revoke-rejected",
  "revoke-unknown",
]);
const providerId = /^[a-f0-9]{32}$/;

function fail(code = "invalid_custody_metadata", status = 400): never {
  throw new DeliveryError(code, "The secure intake request could not be completed.", status);
}
function requireValue(condition: unknown): asserts condition {
  if (!condition) fail();
}
function object(value: unknown, keys: string[]): Record<string, unknown> {
  requireValue(
    value !== null &&
      typeof value === "object" &&
      Object.getPrototypeOf(value) === Object.prototype,
  );
  const descriptors = Object.getOwnPropertyDescriptors(value);
  requireValue(Reflect.ownKeys(value).length === keys.length);
  requireValue(
    keys.every((key) => Object.hasOwn(descriptors, key) && "value" in descriptors[key]!),
  );
  return value as Record<string, unknown>;
}
function time(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
function privateValue(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.isWellFormed() &&
    new TextEncoder().encode(value).byteLength <= 65536
  );
}
function clone<T>(value: T): T {
  return structuredClone(value);
}

export function parseCustodyRequest(input: unknown): CustodyRequest {
  const value = object(input, requestKeys);
  requireValue(value.schema === "runway.secret-custody/v1");
  for (const key of requestKeys.filter(
    (key) => !["schema", "principalId", "ownershipEpoch", "expiresAt", "method"].includes(key),
  )) {
    requireValue(validId(value[key]));
  }
  requireValue(
    typeof value.principalId === "string" &&
      value.principalId.length > 0 &&
      value.principalId.length <= 4096 &&
      /^[\x21-\x7e]+$/.test(value.principalId),
  );
  requireValue(Number.isSafeInteger(value.ownershipEpoch) && Number(value.ownershipEpoch) >= 0);
  requireValue(time(value.expiresAt));
  requireValue(value.method === "cloudflare-mint" || value.method === "private-capture");
  return clone(value) as CustodyRequest;
}

export function parseCustodyTarget(
  input: unknown,
  method: CustodyRequest["method"],
): CustodyTarget {
  const value = object(input, targetKeys);
  requireValue(typeof value.accountId === "string" && providerId.test(value.accountId));
  requireValue(typeof value.storeId === "string" && providerId.test(value.storeId));
  requireValue(
    typeof value.secretName === "string" &&
      /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(value.secretName),
  );
  requireValue(value.serviceScope === "workers");
  if (method === "cloudflare-mint") {
    requireValue(
      validId(value.mintTemplateId) &&
        validDigest(value.mintPolicyDigest) &&
        time(value.mintExpiresAt),
    );
  } else {
    requireValue(
      value.mintTemplateId === null &&
        value.mintPolicyDigest === null &&
        value.mintExpiresAt === null,
    );
  }
  return clone(value) as CustodyTarget;
}

function parseRecord(input: unknown): CustodyRecord {
  const value = object(input, [
    "request",
    "target",
    "fingerprint",
    "revision",
    "phase",
    "cancelRequested",
    "tokenId",
    "secretId",
    "storeStatus",
    "reason",
  ]);
  const request = parseCustodyRequest(value.request);
  const target = parseCustodyTarget(value.target, request.method);
  requireValue(validDigest(value.fingerprint));
  requireValue(Number.isSafeInteger(value.revision) && Number(value.revision) >= 0);
  requireValue(phases.includes(value.phase as CustodyPhase));
  requireValue(typeof value.cancelRequested === "boolean");
  requireValue(
    value.tokenId === null || (typeof value.tokenId === "string" && providerId.test(value.tokenId)),
  );
  requireValue(
    value.secretId === null ||
      (typeof value.secretId === "string" && providerId.test(value.secretId)),
  );
  requireValue(
    [null, "active", "pending", "rejected", "unknown"].includes(value.storeStatus as null | string),
  );
  requireValue(reasons.includes(value.reason as CustodyReason));
  requireValue(request.method === "cloudflare-mint" || value.tokenId === null);
  requireValue(
    !["minted", "revoking", "revoked", "revoke-rejected", "revoke-unknown"].includes(
      String(value.phase),
    ) || value.tokenId !== null,
  );
  requireValue(
    value.phase !== "stored" ||
      (value.secretId !== null && ["active", "pending"].includes(String(value.storeStatus))),
  );
  return { ...clone(value), request, target } as CustodyRecord;
}

/** Explicit allowlist: never spread a provider response into a public receipt. */
export function custodyReceipt(input: unknown, journaled = true): CustodyReceipt {
  requireValue(typeof journaled === "boolean");
  const record = parseRecord(input);
  return {
    schema: "runway.secret-custody-receipt/v1",
    requestId: record.request.requestId,
    workspaceId: record.request.workspaceId,
    systemId: record.request.systemId,
    environmentId: record.request.environmentId,
    environmentRevision: record.request.environmentRevision,
    requirementId: record.request.requirementId,
    consumerId: record.request.consumerId,
    fingerprint: record.fingerprint,
    revision: record.revision,
    phase: record.phase,
    cancelRequested: record.cancelRequested,
    accountId: record.target.accountId,
    storeId: record.target.storeId,
    secretName: record.target.secretName,
    tokenId: record.tokenId,
    secretId: record.secretId,
    storeStatus: record.storeStatus,
    reason: record.reason,
    journaled,
    validated: false,
    usable: false,
    bound: false,
    dispatchEnabled: false,
  };
}

/** Port-driven reference engine. A production durable journal and host adapters are not supplied. */
export class SecretCustody {
  private readonly ports: {
    policy: CustodyPolicyPort;
    journal: CustodyJournalPort;
    provider: CustodyProviderPort;
    now: () => number;
  };

  constructor(ports: SecretCustody["ports"]) {
    this.ports = ports;
  }

  private key(request: CustodyRequest): string {
    return JSON.stringify([request.workspaceId, request.requestId]);
  }
  private dispatch(record: CustodyRecord): CustodyDispatch {
    return clone({
      request: record.request,
      target: record.target,
      fingerprint: record.fingerprint,
      revision: record.revision,
    });
  }
  private async authorize(
    request: CustodyRequest,
    authentication: unknown,
    operation: "execute" | "inspect" | "cancel" | "compensate",
    record: CustodyRecord | null = null,
  ): Promise<CustodyTarget> {
    try {
      const result = object(
        await this.ports.policy.authorize(authentication, {
          operation,
          request: clone(request),
          boundTarget: record ? clone(record.target) : null,
          mintedTokenId: record?.tokenId ?? null,
        }),
        ["principalId", "clientId", "sessionId", "target"],
      );
      requireValue(
        result.principalId === request.principalId &&
          result.clientId === request.clientId &&
          result.sessionId === request.sessionId,
      );
      return parseCustodyTarget(result.target, request.method);
    } catch {
      return fail("custody_not_authorized", 403);
    }
  }
  private async read(
    request: CustodyRequest,
    fingerprint: string | null,
  ): Promise<CustodyRecord | null> {
    let record: CustodyRecord | null;
    try {
      const value = await this.ports.journal.read(this.key(request));
      record = value === null ? null : parseRecord(value);
    } catch {
      return fail("custody_journal_unavailable", 503);
    }
    if (
      record &&
      ((fingerprint !== null && record.fingerprint !== fingerprint) ||
        (await digest(record.request)) !== (await digest(request)) ||
        (await digest({ request: record.request, target: record.target })) !== record.fingerprint)
    )
      fail("custody_scope_mismatch", 409);
    return record;
  }
  private async transition(
    record: CustodyRecord,
    patch: Partial<
      Pick<
        CustodyRecord,
        "phase" | "tokenId" | "secretId" | "storeStatus" | "reason" | "cancelRequested"
      >
    >,
  ): Promise<CustodyRecord> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = await this.read(record.request, record.fingerprint);
      if (!current || current.phase !== record.phase) fail("custody_transition_conflict", 409);
      const next = parseRecord({ ...current, ...patch, revision: current.revision + 1 });
      try {
        if (
          await this.ports.journal.compareAndSwap(
            this.key(current.request),
            current.revision,
            clone(next),
          )
        )
          return next;
      } catch {
        return fail("custody_journal_unavailable", 503);
      }
    }
    return fail("custody_transition_conflict", 409);
  }
  private async prepare(
    input: unknown,
    authentication: unknown,
    method: CustodyRequest["method"],
  ): Promise<{ record: CustodyRecord; claimed: boolean }> {
    const request = parseCustodyRequest(input);
    requireValue(request.method === method);
    const target = await this.authorize(request, authentication, "execute");
    const fingerprint = await digest({ request, target });
    const existing = await this.read(request, fingerprint);
    if (existing) return { record: existing, claimed: false };
    if (
      request.expiresAt <= this.ports.now() ||
      (target.mintExpiresAt !== null && target.mintExpiresAt <= this.ports.now())
    )
      fail("custody_expired", 409);
    const initial: CustodyRecord = {
      request,
      target,
      fingerprint,
      revision: 0,
      phase: "claimed",
      cancelRequested: false,
      tokenId: null,
      secretId: null,
      storeStatus: null,
      reason: null,
    };
    let result: { claimed: boolean; record: CustodyRecord };
    try {
      const outcome = object(
        await this.ports.journal.claim(
          this.key(request),
          JSON.stringify([request.workspaceId, request.principalId, request.idempotencyKey]),
          clone(initial),
        ),
        ["claimed", "record"],
      );
      requireValue(typeof outcome.claimed === "boolean");
      result = { claimed: outcome.claimed, record: parseRecord(outcome.record) };
    } catch {
      return fail("custody_journal_unavailable", 503);
    }
    if (
      result.record.fingerprint !== fingerprint ||
      (await digest({ request: result.record.request, target: result.record.target })) !==
        fingerprint
    )
      fail("custody_scope_mismatch", 409);
    if (result.claimed && (result.record.phase !== "claimed" || result.record.revision !== 0))
      fail("custody_journal_unavailable", 503);
    return result;
  }
  private async guard(record: CustodyRecord, authentication: unknown): Promise<CustodyReason> {
    if (record.cancelRequested) return "cancelled";
    try {
      const target = await this.authorize(record.request, authentication, "execute", record);
      if ((await digest({ request: record.request, target })) !== record.fingerprint)
        return "authorization-changed";
    } catch {
      return "authorization-changed";
    }
    if (
      record.request.expiresAt <= this.ports.now() ||
      (record.target.mintExpiresAt !== null && record.target.mintExpiresAt <= this.ports.now())
    )
      return "expired";
    return null;
  }
  private uncertain(record: CustodyRecord): CustodyReceipt {
    return custodyReceipt({ ...record, phase: "unknown", reason: "journal-unavailable" }, false);
  }
  private async begin(
    record: CustodyRecord,
    phase: "minting" | "capturing" | "storing",
    authentication: unknown,
  ): Promise<{ record: CustodyRecord } | { receipt: CustodyReceipt }> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = await this.read(record.request, record.fingerprint);
      if (!current) fail("custody_journal_unavailable", 503);
      if (current.phase !== record.phase) {
        if (terminal.has(current.phase)) return { receipt: custodyReceipt(current) };
        fail("custody_transition_conflict", 409);
      }
      const reason = await this.guard(current, authentication);
      if (reason) return { receipt: await this.refuse(current, reason, authentication) };
      const next = parseRecord({ ...current, phase, revision: current.revision + 1 });
      try {
        // CAS uses the revision read BEFORE the asynchronous guard. Cancellation
        // or another journal change during authorization therefore fences dispatch.
        if (
          await this.ports.journal.compareAndSwap(
            this.key(current.request),
            current.revision,
            clone(next),
          )
        )
          return { record: next };
      } catch {
        return fail("custody_journal_unavailable", 503);
      }
    }
    return fail("custody_transition_conflict", 409);
  }
  private async refuse(
    record: CustodyRecord,
    reason: CustodyReason,
    authentication: unknown,
  ): Promise<CustodyReceipt> {
    if (record.tokenId) return this.compensate(record, reason, authentication);
    const next = await this.transition(record, {
      phase: reason === "cancelled" ? "cancelled" : "blocked",
      reason,
    });
    return custodyReceipt(next);
  }
  private async compensate(
    record: CustodyRecord,
    reason: CustodyReason,
    authentication: unknown,
  ): Promise<CustodyReceipt> {
    if (!record.tokenId || record.request.method !== "cloudflare-mint")
      fail("custody_compensation_refused", 409);
    try {
      const target = await this.authorize(record.request, authentication, "compensate", record);
      if ((await digest({ request: record.request, target })) !== record.fingerprint)
        throw new Error();
    } catch {
      return custodyReceipt(
        await this.transition(record, {
          phase: "revoke-rejected",
          reason: "cleanup-not-authorized",
        }),
      );
    }
    const intent = await this.transition(record, { phase: "revoking", reason });
    let kind: "revoked" | "rejected" | "unknown" = "unknown";
    try {
      const result = object(
        await this.ports.provider.revoke(this.dispatch(intent), intent.tokenId!),
        ["kind"],
      );
      if (result.kind === "revoked" || result.kind === "rejected") kind = result.kind;
    } catch {
      // Provider exceptions may contain secrets. Never inspect, persist, or echo them.
    }
    try {
      return custodyReceipt(
        await this.transition(intent, {
          phase:
            kind === "revoked"
              ? "revoked"
              : kind === "rejected"
                ? "revoke-rejected"
                : "revoke-unknown",
        }),
      );
    } catch {
      return this.uncertain(intent);
    }
  }
  private async store(
    record: CustodyRecord,
    value: string,
    authentication: unknown,
  ): Promise<CustodyReceipt> {
    if (!privateValue(value) && record.tokenId)
      return this.compensate(record, "invalid-private-value", authentication);
    if (!privateValue(value))
      return custodyReceipt(
        await this.transition(record, { phase: "rejected", reason: "invalid-private-value" }),
      );
    const started = await this.begin(record, "storing", authentication);
    if ("receipt" in started) return started.receipt;
    const intent = started.record;
    let outcome: StoreOutcome = { kind: "unknown" };
    try {
      const result = await this.ports.provider.store(this.dispatch(intent), value);
      const raw = object(
        result,
        result?.kind === "stored" ? ["kind", "secretId", "status"] : ["kind"],
      );
      if (
        raw.kind === "stored" &&
        typeof raw.secretId === "string" &&
        providerId.test(raw.secretId) &&
        (raw.status === "active" || raw.status === "pending")
      )
        outcome = { kind: "stored", secretId: raw.secretId, status: raw.status };
      else if (raw.kind === "rejected") outcome = { kind: "rejected" };
    } catch {
      // No raw error body or value-derived diagnostic crosses this boundary.
    }
    let observed: CustodyRecord;
    try {
      observed = await this.transition(
        intent,
        outcome.kind === "stored"
          ? { phase: "stored", secretId: outcome.secretId, storeStatus: outcome.status }
          : {
              phase: outcome.kind === "rejected" ? "rejected" : "unknown",
              storeStatus: outcome.kind,
              reason: outcome.kind === "rejected" ? "store-rejected" : "store-unknown",
            },
      );
    } catch {
      return this.uncertain(
        outcome.kind === "stored"
          ? { ...intent, secretId: outcome.secretId, storeStatus: outcome.status }
          : intent,
      );
    }
    if (record.tokenId && (outcome.kind !== "stored" || observed.cancelRequested))
      return this.compensate(
        observed,
        observed.cancelRequested ? "cancelled" : observed.reason,
        authentication,
      );
    return custodyReceipt(observed);
  }

  async executeMint(input: unknown, authentication: unknown): Promise<CustodyReceipt> {
    const prepared = await this.prepare(input, authentication, "cloudflare-mint");
    if (!prepared.claimed) return custodyReceipt(prepared.record);
    let current = prepared.record;
    try {
      const started = await this.begin(current, "minting", authentication);
      if ("receipt" in started) return started.receipt;
      current = started.record;
      let outcome: MintOutcome = { kind: "unknown" };
      try {
        const result = await this.ports.provider.mint(this.dispatch(current));
        const raw = object(
          result,
          result?.kind === "minted" ? ["kind", "tokenId", "value"] : ["kind"],
        );
        if (
          raw.kind === "minted" &&
          typeof raw.tokenId === "string" &&
          providerId.test(raw.tokenId) &&
          typeof raw.value === "string"
        )
          outcome = { kind: "minted", tokenId: raw.tokenId, value: raw.value };
        else if (raw.kind === "rejected") outcome = { kind: "rejected" };
      } catch {
        // An exception is an unknown issuance outcome, never an automatic retry.
      }
      if (outcome.kind !== "minted")
        return custodyReceipt(
          await this.transition(current, {
            phase: outcome.kind,
            reason: outcome.kind === "rejected" ? "mint-rejected" : "mint-unknown",
          }),
        );
      try {
        current = await this.transition(current, { phase: "minted", tokenId: outcome.tokenId });
      } catch {
        // Preserve an observed non-secret provider ID for recovery even when the
        // durable acknowledgement is unavailable. It grants no follow-up mutation.
        return this.uncertain({ ...current, tokenId: outcome.tokenId });
      }
      return await this.store(current, outcome.value, authentication);
    } catch {
      // A durable intent continues to fence retries even if its acknowledgement is lost.
      return this.uncertain(current);
    }
  }

  async executePrivate(
    input: unknown,
    authentication: unknown,
    source: CustodyPrivateInputPort,
  ): Promise<CustodyReceipt> {
    const prepared = await this.prepare(input, authentication, "private-capture");
    if (!prepared.claimed) return custodyReceipt(prepared.record);
    let current = prepared.record;
    try {
      const started = await this.begin(current, "capturing", authentication);
      if ("receipt" in started) return started.receipt;
      current = started.record;
      let accepting = true;
      let delivery: Promise<CustodyReceipt> | null = null;
      try {
        await source.consume(this.dispatch(current), async (value) => {
          if (!accepting || delivery) fail("custody_private_input_reused", 409);
          delivery = this.store(current, value, authentication);
          await delivery;
        });
      } catch {
        // The native host may include the input in its exception; discard it.
      } finally {
        accepting = false;
      }
      if (delivery) return await delivery;
      return custodyReceipt(
        await this.transition(current, { phase: "unknown", reason: "capture-unknown" }),
      );
    } catch {
      return this.uncertain(current);
    }
  }

  async inspect(input: unknown, authentication: unknown): Promise<CustodyReceipt | null> {
    const request = parseCustodyRequest(input);
    await this.authorize(request, authentication, "inspect");
    const record = await this.read(request, null);
    if (!record) return null;
    // Current permission is checked again against the historical destination.
    // Policy may permit history after registry drift without permitting execution.
    const target = await this.authorize(request, authentication, "inspect", record);
    if ((await digest({ request, target })) !== record.fingerprint)
      fail("custody_scope_mismatch", 409);
    return custodyReceipt(record);
  }

  async cancel(input: unknown, authentication: unknown): Promise<CustodyReceipt | null> {
    const request = parseCustodyRequest(input);
    await this.authorize(request, authentication, "cancel");
    const record = await this.read(request, null);
    if (!record) return null;
    const target = await this.authorize(request, authentication, "cancel", record);
    if ((await digest({ request, target })) !== record.fingerprint)
      fail("custody_scope_mismatch", 409);
    if (terminal.has(record.phase)) return custodyReceipt(record);
    const next = await this.transition(record, {
      cancelRequested: true,
      ...(record.phase === "claimed"
        ? { phase: "cancelled" as const, reason: "cancelled" as const }
        : {}),
    });
    return custodyReceipt(next);
  }
}
