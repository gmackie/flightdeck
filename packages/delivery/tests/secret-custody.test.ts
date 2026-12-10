import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type CustodyJournalPort,
  type CustodyPolicyPort,
  type CustodyProviderPort,
  type CustodyRecord,
  type CustodyRequest,
  type CustodyTarget,
  custodyReceipt,
  type MintOutcome,
  parseCustodyRequest,
  parseCustodyTarget,
  SecretCustody,
} from "../src/secret-custody.ts";

const START = 1796947200000;
const CANARY = "synthetic-custody-canary-never-a-real-credential";
const TOKEN = "a".repeat(32);
const SECRET = "b".repeat(32);
const clone = <T>(value: T): T => structuredClone(value);

function request(method: CustodyRequest["method"] = "cloudflare-mint"): CustodyRequest {
  return {
    schema: "runway.secret-custody/v1",
    requestId: "intake-1",
    idempotencyKey: "operation-1",
    principalId: "principal:https%3A%2F%2Fnathan.example:sub:operator%40example.com",
    clientId: "runway-web",
    sessionId: "session-1",
    workspaceId: "acme",
    systemId: "payments",
    environmentId: "staging",
    environmentRevision: "r1",
    requirementId: "source-access",
    consumerId: "api-worker",
    ownershipEpoch: 0,
    policyRevision: "p1",
    expiresAt: START + 60_000,
    method,
  };
}
function target(method: CustodyRequest["method"] = "cloudflare-mint"): CustodyTarget {
  return {
    accountId: "c".repeat(32),
    storeId: "d".repeat(32),
    secretName: "payments_staging_source_r1",
    serviceScope: "workers",
    mintTemplateId: method === "cloudflare-mint" ? "source-read" : null,
    mintPolicyDigest: method === "cloudflare-mint" ? `sha256:${"e".repeat(64)}` : null,
    mintExpiresAt: method === "cloudflare-mint" ? START + 3_600_000 : null,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** In-memory atomic test double, not evidence of production durable correctness. */
function harness(method: CustodyRequest["method"] = "cloudflare-mint") {
  const input = request(method);
  const approved = target(method);
  const authentication = Object.freeze({ trustedHostSession: true });
  const entries = new Map<string, CustodyRecord>();
  const replay = new Map<string, string>();
  const writes: CustodyRecord[] = [];
  const calls = { reads: 0, claims: 0, mint: 0, store: 0, revoke: 0 };
  const values: string[] = [];
  const revocations: string[] = [];
  let now = START;
  let authorizeHook:
    | ((input: Parameters<CustodyPolicyPort["authorize"]>[1]) => Promise<void>)
    | null = null;
  const policy: CustodyPolicyPort = {
    async authorize(context, state) {
      if (context !== authentication) throw new Error(`denied ${CANARY}`);
      if (authorizeHook) await authorizeHook(state);
      return {
        principalId: input.principalId,
        clientId: input.clientId,
        sessionId: input.sessionId,
        target: clone(
          state.operation !== "execute" && state.boundTarget ? state.boundTarget : approved,
        ),
      };
    },
  };
  const journal: CustodyJournalPort = {
    async read(key) {
      calls.reads++;
      return entries.has(key) ? clone(entries.get(key)!) : null;
    },
    async claim(key, replayKey, initial) {
      calls.claims++;
      const oldKey = entries.has(key) ? key : replay.get(replayKey);
      if (oldKey) return { claimed: false, record: clone(entries.get(oldKey)!) };
      entries.set(key, clone(initial));
      replay.set(replayKey, key);
      writes.push(clone(initial));
      return { claimed: true, record: clone(initial) };
    },
    async compareAndSwap(key, revision, next) {
      if (entries.get(key)?.revision !== revision) return false;
      entries.set(key, clone(next));
      writes.push(clone(next));
      return true;
    },
  };
  const provider: CustodyProviderPort = {
    async mint(dispatch) {
      calls.mint++;
      assert.equal([...entries.values()][0]!.phase, "minting");
      assert.equal(dispatch.target.accountId, approved.accountId);
      return { kind: "minted", tokenId: TOKEN, value: CANARY };
    },
    async store(_dispatch, value) {
      calls.store++;
      assert.equal([...entries.values()][0]!.phase, "storing");
      values.push(value);
      return { kind: "stored", secretId: SECRET, status: "active" };
    },
    async revoke(_dispatch, tokenId) {
      calls.revoke++;
      assert.equal([...entries.values()][0]!.phase, "revoking");
      revocations.push(tokenId);
      return { kind: "revoked" };
    },
  };
  const engine = new SecretCustody({ policy, journal, provider, now: () => now });
  return {
    input,
    approved,
    authentication,
    entries,
    writes,
    calls,
    values,
    revocations,
    policy,
    journal,
    provider,
    engine,
    setNow(value: number) {
      now = value;
    },
    setAuthorizeHook(value: typeof authorizeHook) {
      authorizeHook = value;
    },
  };
}

test("minted credentials cross only private provider inputs; journal and receipts are metadata-only", async () => {
  const h = harness();
  const result = await h.engine.executeMint(h.input, h.authentication);
  assert.equal(result.phase, "stored");
  assert.equal(result.secretId, SECRET);
  assert.equal(result.tokenId, TOKEN);
  assert.equal(result.journaled, true);
  assert.deepEqual(h.values, [CANARY]);
  assert.deepEqual(
    h.writes.map((record) => record.phase),
    ["claimed", "minting", "minted", "storing", "stored"],
  );
  assert.equal(h.writes[2]!.tokenId, TOKEN);
  assert.equal(JSON.stringify({ result, writes: h.writes }).includes(CANARY), false);
  assert.equal(result.validated, false);
  assert.equal(result.usable, false);
  assert.equal(result.bound, false);
  assert.equal(result.dispatchEnabled, false);
  assert.equal("value" in result, false);
  assert.equal("valueHash" in result, false);
});

test("private intake preserves exact bytes and grants no agent value access", async () => {
  const h = harness("private-capture");
  const value = `  ${CANARY}\n🙂\t`;
  let consumed = 0;
  const source = {
    async consume(
      dispatch: Parameters<CustodyProviderPort["store"]>[0],
      accept: (value: string) => Promise<void>,
    ) {
      consumed++;
      assert.equal(dispatch.request.sessionId, h.input.sessionId);
      assert.equal(dispatch.target.secretName, h.approved.secretName);
      await accept(value);
    },
  };
  const result = await h.engine.executePrivate(h.input, h.authentication, source);
  assert.equal(result.phase, "stored");
  assert.equal(result.tokenId, null);
  assert.deepEqual(h.values, [value]);
  assert.equal(h.calls.mint, 0);
  assert.equal(h.calls.revoke, 0);
  assert.deepEqual(await h.engine.executePrivate(h.input, h.authentication, source), result);
  assert.equal(consumed, 1);
  assert.equal(JSON.stringify({ result, writes: h.writes }).includes(CANARY), false);
});

test("authorization precedes lookup, and body identity cannot impersonate the authenticated host", async () => {
  const h = harness();
  for (const execute of [
    () => h.engine.inspect(h.input, { trustedHostSession: true }),
    () => h.engine.cancel(h.input, { trustedHostSession: true }),
    () => h.engine.executeMint(h.input, { trustedHostSession: true }),
    () => h.engine.executeMint({ ...h.input, principalId: "attacker" }, h.authentication),
  ]) {
    await assert.rejects(execute, (error: unknown) => {
      assert.equal((error as { code: string }).code, "custody_not_authorized");
      assert.equal(String(error).includes(CANARY), false);
      return true;
    });
  }
  assert.equal(h.calls.reads, 0);
  assert.equal(h.calls.claims, 0);
  assert.equal(h.calls.mint, 0);
});

test("closed parsers reject value injection, excess target properties and coercible fields", () => {
  const input = request();
  assert.equal(parseCustodyRequest(input).principalId, input.principalId);
  assert.equal(parseCustodyRequest(input).ownershipEpoch, 0);
  for (const mutation of [
    { ...input, value: CANARY },
    { ...input, privateHandle: CANARY },
    { ...input, expiresAt: String(input.expiresAt) },
    { ...input, ownershipEpoch: -1 },
    { ...input, method: { toString: () => "cloudflare-mint" } },
  ])
    assert.throws(() => parseCustodyRequest(mutation), { code: "invalid_custody_metadata" });
  assert.throws(() =>
    parseCustodyTarget({ ...target(), callbackUrl: "https://attacker.example" }, "cloudflare-mint"),
  );
  assert.throws(() =>
    parseCustodyTarget({ ...target(), serviceScope: ["workers", "agents"] }, "cloudflare-mint"),
  );
  const accessor = { ...input };
  Object.defineProperty(accessor, "requestId", {
    get() {
      throw new Error(CANARY);
    },
  });
  assert.throws(() => parseCustodyRequest(accessor), { code: "invalid_custody_metadata" });
});

test("concurrent claims and idempotent replays never issue a second credential", async () => {
  const h = harness();
  const gate = deferred<MintOutcome>();
  const entered = deferred<void>();
  h.provider.mint = async () => {
    h.calls.mint++;
    entered.resolve();
    return gate.promise;
  };
  const first = h.engine.executeMint(h.input, h.authentication);
  await entered.promise;
  const second = await h.engine.executeMint(h.input, h.authentication);
  assert.equal(second.phase, "minting");
  assert.equal(h.calls.mint, 1);
  gate.resolve({ kind: "minted", tokenId: TOKEN, value: CANARY });
  const stored = await first;
  h.setNow(h.input.expiresAt + 1);
  assert.deepEqual(await h.engine.executeMint(h.input, h.authentication), stored);
  assert.equal(h.calls.mint, 1);
  assert.equal(h.calls.store, 1);
});

test("request, session, policy and actual destination drift block replay", async () => {
  const h = harness();
  await h.engine.executeMint(h.input, h.authentication);
  for (const mutation of [
    { ...h.input, requestId: "intake-2" },
    { ...h.input, environmentRevision: "r2" },
    { ...h.input, consumerId: "another-worker" },
    { ...h.input, policyRevision: "p2" },
    { ...h.input, ownershipEpoch: 1 },
  ])
    await assert.rejects(h.engine.executeMint(mutation, h.authentication), {
      code: "custody_scope_mismatch",
    });
  await assert.rejects(
    h.engine.executeMint({ ...h.input, sessionId: "other-session" }, h.authentication),
    { code: "custody_not_authorized" },
  );
  h.approved.secretName = "different_destination_same_revision";
  await assert.rejects(h.engine.executeMint(h.input, h.authentication), {
    code: "custody_scope_mismatch",
  });
  assert.equal(h.calls.mint, 1);
  assert.equal(h.calls.store, 1);
  // Current policy explicitly authorizes access to the original historical target.
  assert.equal(
    (await h.engine.inspect(h.input, h.authentication))!.secretName,
    "payments_staging_source_r1",
  );
});

test("ambiguous mint exceptions and malformed results remain unknown and never retry", async () => {
  for (const mint of [
    async () => {
      throw new Error(`provider response contained ${CANARY}`);
    },
    async () =>
      ({ kind: "minted", tokenId: TOKEN, value: CANARY, extra: CANARY }) as unknown as MintOutcome,
  ]) {
    const h = harness();
    h.provider.mint = async () => {
      h.calls.mint++;
      return mint();
    };
    const first = await h.engine.executeMint(h.input, h.authentication);
    assert.equal(first.phase, "unknown");
    assert.equal(first.reason, "mint-unknown");
    assert.deepEqual(await h.engine.executeMint(h.input, h.authentication), first);
    assert.equal(h.calls.mint, 1);
    assert.equal(h.calls.store, 0);
    assert.equal(h.calls.revoke, 0);
    assert.equal(JSON.stringify({ first, writes: h.writes }).includes(CANARY), false);
  }
});

test("store rejection or uncertainty revokes only the exact token minted by this operation", async () => {
  for (const kind of ["rejected", "unknown"] as const) {
    const h = harness();
    h.provider.store = async () => {
      h.calls.store++;
      if (kind === "unknown") throw new Error(CANARY);
      return { kind };
    };
    const receipt = await h.engine.executeMint(h.input, h.authentication);
    assert.equal(receipt.phase, "revoked");
    assert.equal(receipt.storeStatus, kind);
    assert.equal(receipt.reason, kind === "rejected" ? "store-rejected" : "store-unknown");
    assert.deepEqual(h.revocations, [TOKEN]);
    assert.equal(h.writes.find((entry) => entry.phase === "revoking")!.tokenId, TOKEN);
    assert.deepEqual(await h.engine.executeMint(h.input, h.authentication), receipt);
    assert.equal(h.calls.mint, 1);
    assert.equal(h.calls.store, 1);
    assert.equal(JSON.stringify({ receipt, writes: h.writes }).includes(CANARY), false);
  }
});

test("failed or uncertain compensation stays blocked with the known minted ID", async () => {
  for (const outcome of ["rejected", "throw", "denied"] as const) {
    const h = harness();
    h.provider.store = async () => ({ kind: "rejected" });
    h.provider.revoke = async (_dispatch, tokenId) => {
      h.calls.revoke++;
      assert.equal(tokenId, TOKEN);
      if (outcome === "throw") throw new Error(CANARY);
      return { kind: "rejected" };
    };
    if (outcome === "denied")
      h.setAuthorizeHook(async (state) => {
        if (state.operation === "compensate") throw new Error(CANARY);
      });
    const receipt = await h.engine.executeMint(h.input, h.authentication);
    assert.equal(receipt.phase, outcome === "throw" ? "revoke-unknown" : "revoke-rejected");
    assert.equal(receipt.tokenId, TOKEN);
    assert.equal(receipt.usable, false);
    assert.equal(h.calls.revoke, outcome === "denied" ? 0 : 1);
    assert.equal(JSON.stringify({ receipt, writes: h.writes }).includes(CANARY), false);
  }
});

test("imported secret storage failure never revokes an upstream credential", async () => {
  const h = harness("private-capture");
  h.provider.store = async () => {
    throw new Error(CANARY);
  };
  const result = await h.engine.executePrivate(h.input, h.authentication, {
    async consume(_dispatch, accept) {
      await accept(CANARY);
    },
  });
  assert.equal(result.phase, "unknown");
  assert.equal(result.reason, "store-unknown");
  assert.equal(result.tokenId, null);
  assert.equal(h.calls.revoke, 0);
});

test("cancellation during token issuance prevents storage and compensates the minted token", async () => {
  const h = harness();
  const gate = deferred<MintOutcome>();
  const entered = deferred<void>();
  h.provider.mint = async () => {
    h.calls.mint++;
    entered.resolve();
    return gate.promise;
  };
  const task = h.engine.executeMint(h.input, h.authentication);
  await entered.promise;
  const cancellation = await h.engine.cancel(h.input, h.authentication);
  assert.equal(cancellation!.phase, "minting");
  assert.equal(cancellation!.cancelRequested, true);
  gate.resolve({ kind: "minted", tokenId: TOKEN, value: CANARY });
  const result = await task;
  assert.equal(result.phase, "revoked");
  assert.equal(result.reason, "cancelled");
  assert.equal(h.calls.store, 0);
  assert.deepEqual(h.revocations, [TOKEN]);
});

test("cancellation racing the async pre-store guard fences the subsequent write intent", async () => {
  const h = harness();
  let cancelled = false;
  h.setAuthorizeHook(async (state) => {
    if (state.operation === "execute" && state.mintedTokenId && !cancelled) {
      cancelled = true;
      await h.engine.cancel(h.input, h.authentication);
    }
  });
  const receipt = await h.engine.executeMint(h.input, h.authentication);
  assert.equal(receipt.phase, "revoked");
  assert.equal(receipt.reason, "cancelled");
  assert.equal(h.calls.store, 0);
  assert.equal(
    h.writes.some((entry) => entry.phase === "storing"),
    false,
  );
});

test("expiry and destination drift between mint and store require cleanup, not privilege widening", async () => {
  for (const change of ["expiry", "destination"] as const) {
    const h = harness();
    h.provider.mint = async () => {
      h.calls.mint++;
      if (change === "expiry") h.setNow(h.input.expiresAt + 1);
      else h.approved.secretName = "other-name";
      return { kind: "minted", tokenId: TOKEN, value: CANARY };
    };
    const receipt = await h.engine.executeMint(h.input, h.authentication);
    assert.equal(receipt.phase, "revoked");
    assert.equal(receipt.reason, change === "expiry" ? "expired" : "authorization-changed");
    assert.equal(h.calls.store, 0);
    assert.deepEqual(h.revocations, [TOKEN]);
  }
});

test("journal acknowledgement loss after mint intent never dispatches or retries a mint", async () => {
  const h = harness();
  const original = h.journal.compareAndSwap;
  h.journal.compareAndSwap = async (key, revision, next) => {
    const stored = await original(key, revision, next);
    if (next.phase === "minting") throw new Error(CANARY);
    return stored;
  };
  const first = await h.engine.executeMint(h.input, h.authentication);
  assert.equal(first.phase, "unknown");
  assert.equal(first.journaled, false);
  assert.equal(first.reason, "journal-unavailable");
  const replay = await h.engine.executeMint(h.input, h.authentication);
  assert.equal(replay.phase, "minting");
  assert.equal(h.calls.mint, 0);
  assert.equal(JSON.stringify(first).includes(CANARY), false);
});

test("journal failure after mint leaves a durable unknown intent and no unjournaled cleanup", async () => {
  const h = harness();
  const original = h.journal.compareAndSwap;
  h.journal.compareAndSwap = async (key, revision, next) => {
    if (next.phase === "minted") throw new Error(CANARY);
    return original(key, revision, next);
  };
  const receipt = await h.engine.executeMint(h.input, h.authentication);
  assert.equal(receipt.phase, "unknown");
  assert.equal(receipt.journaled, false);
  assert.equal(receipt.tokenId, TOKEN);
  assert.equal(h.calls.store, 0);
  assert.equal(h.calls.revoke, 0);
  assert.equal((await h.engine.executeMint(h.input, h.authentication)).phase, "minting");
  assert.equal(h.calls.mint, 1);
});

test("private input is bounded in UTF-8 bytes, is not coerced and cannot be delivered twice", async () => {
  for (const value of ["", "🙂".repeat(16385), "\ud800", 12]) {
    const h = harness("private-capture");
    const result = await h.engine.executePrivate(h.input, h.authentication, {
      async consume(_dispatch, accept) {
        await accept(value as string);
      },
    });
    assert.equal(result.phase, "rejected");
    assert.equal(result.reason, "invalid-private-value");
    assert.equal(h.calls.store, 0);
  }
  const h = harness("private-capture");
  let later: ((value: string) => Promise<void>) | null = null;
  const receipt = await h.engine.executePrivate(h.input, h.authentication, {
    async consume(_dispatch, accept) {
      later = accept;
      await accept(CANARY);
      await assert.rejects(accept("another value"), { code: "custody_private_input_reused" });
    },
  });
  assert.equal(receipt.phase, "stored");
  assert.equal(h.calls.store, 1);
  await assert.rejects(later!(CANARY), { code: "custody_private_input_reused" });
});

test("unknown private capture and strict receipt projection never surface input/error payloads", async () => {
  const h = harness("private-capture");
  const receipt = await h.engine.executePrivate(h.input, h.authentication, {
    async consume() {
      throw { nested: { value: CANARY } };
    },
  });
  assert.equal(receipt.phase, "unknown");
  assert.equal(receipt.reason, "capture-unknown");
  assert.equal(JSON.stringify({ receipt, writes: h.writes }).includes(CANARY), false);
  assert.throws(() => custodyReceipt({ ...h.writes[0]!, value: CANARY }), {
    code: "invalid_custody_metadata",
  });
  assert.throws(() => custodyReceipt(h.writes[0]!, CANARY as unknown as boolean));
  assert.throws(
    () =>
      custodyReceipt({ ...h.writes[0]!, target: { ...h.writes[0]!.target, secretValue: CANARY } }),
    { code: "invalid_custody_metadata" },
  );
});

test("new expired intake fails before durable claim and before private capture", async () => {
  const h = harness("private-capture");
  h.setNow(h.input.expiresAt);
  let consumed = false;
  await assert.rejects(
    h.engine.executePrivate(h.input, h.authentication, {
      async consume() {
        consumed = true;
      },
    }),
    { code: "custody_expired" },
  );
  assert.equal(consumed, false);
  assert.equal(h.calls.claims, 0);
  assert.equal(h.calls.store, 0);
});

test("cancellation before the first provider intent completes without minting", async () => {
  const h = harness();
  let cancelled = false;
  h.setAuthorizeHook(async (state) => {
    if (state.operation === "execute" && state.boundTarget && !cancelled) {
      cancelled = true;
      await h.engine.cancel(h.input, h.authentication);
    }
  });
  const receipt = await h.engine.executeMint(h.input, h.authentication);
  assert.equal(receipt.phase, "cancelled");
  assert.equal(h.calls.mint, 0);
  assert.equal(h.calls.store, 0);
});

test("malformed minted value retains the exact token ID and requires compensation", async () => {
  const h = harness();
  h.provider.mint = async () => ({ kind: "minted", tokenId: TOKEN, value: "" });
  const receipt = await h.engine.executeMint(h.input, h.authentication);
  assert.equal(receipt.phase, "revoked");
  assert.equal(receipt.reason, "invalid-private-value");
  assert.equal(h.calls.store, 0);
  assert.deepEqual(h.revocations, [TOKEN]);
});

test("store receipt journal loss preserves the observed secret ID without claiming durable readiness", async () => {
  const h = harness("private-capture");
  const original = h.journal.compareAndSwap;
  h.journal.compareAndSwap = async (key, revision, next) => {
    if (next.phase === "stored") throw new Error(CANARY);
    return original(key, revision, next);
  };
  const receipt = await h.engine.executePrivate(h.input, h.authentication, {
    async consume(_dispatch, accept) {
      await accept(CANARY);
    },
  });
  assert.equal(receipt.phase, "unknown");
  assert.equal(receipt.journaled, false);
  assert.equal(receipt.secretId, SECRET);
  assert.equal(receipt.usable, false);
  assert.equal((await h.engine.inspect(h.input, h.authentication))!.phase, "storing");
});
