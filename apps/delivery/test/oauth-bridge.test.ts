import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  decryptSession,
  encryptSession,
  handleOAuth,
  type OAuthBridgeConfig,
  type OAuthBridgePorts,
  type OAuthRecord,
  sessionTokens,
} from "../src/oauth-bridge.ts";

const config: OAuthBridgeConfig = {
  origin: "https://flightdeck.example",
  nathanOrigin: "https://id.example",
  clientId: "flightdeck-browser",
  pdpClientId: "flightdeck-policy-browser",
  applicationResource: "https://flightdeck.example/mcp",
  applicationScopes: "flightdeck:read flightdeck:write",
  pdpResource: "https://policy.example",
  pdpScopes: "authzen:evaluate",
  cookiePrefix: "flightdeck",
};
function harness() {
  const records = new Map<string, OAuthRecord>();
  let now = 1_000_000;
  const exchanges: Request[] = [];
  let verified = 0;
  const ports: OAuthBridgePorts = {
    sessions: {
      async put(id, value) {
        records.set(id, value);
      },
      async get(id) {
        return records.get(id) ?? null;
      },
      async take(id) {
        const value = records.get(id) ?? null;
        records.delete(id);
        return value;
      },
      async delete(id) {
        records.delete(id);
      },
    },
    now: () => now,
    fetch: async (input) => {
      const req = new Request(input);
      exchanges.push(req);
      return Response.json({
        access_token:
          exchanges.length === 1 ? "application-token-server-only" : "pdp-token-server-only",
        token_type: "Bearer",
        expires_in: 300,
      });
    },
    async validateApplicationToken(token) {
      assert.equal(token, "application-token-server-only");
      verified++;
      return { expiresAt: now + 250_000 };
    },
  };
  return {
    records,
    exchanges,
    ports,
    verified: () => verified,
    advance: (ms: number) => {
      now += ms;
    },
  };
}
function callback(response: Response) {
  const auth = new URL(response.headers.get("location")!);
  const url = new URL("/auth/callback", config.origin);
  url.search = new URLSearchParams({
    code: "issued-code",
    state: auth.searchParams.get("state")!,
    iss: config.nathanOrigin + "/mcp-oauth",
  }).toString();
  return new Request(url, {
    headers: { cookie: response.headers.get("set-cookie")!.split(";")[0]! },
  });
}
test("dual-resource PKCE keeps both tokens server-side and rotates login/session identifiers", async () => {
  const h = harness();
  const first = (await handleOAuth(new Request(config.origin + "/auth/start"), config, h.ports))!;
  const firstUrl = new URL(first.headers.get("location")!);
  assert.equal(firstUrl.searchParams.get("client_id"), config.clientId);
  assert.equal(firstUrl.searchParams.get("resource"), config.applicationResource);
  assert.equal(firstUrl.searchParams.get("code_challenge_method"), "S256");
  assert.equal(firstUrl.searchParams.get("code_challenge")!.length, 43);
  const firstCallback = callback(first);
  const second = (await handleOAuth(firstCallback, config, h.ports))!;
  assert.equal(
    new URL(second.headers.get("location")!).searchParams.get("client_id"),
    config.pdpClientId,
  );
  assert.equal(
    new URL(second.headers.get("location")!).searchParams.get("resource"),
    config.pdpResource,
  );
  await assert.rejects(handleOAuth(firstCallback, config, h.ports), /expired/);
  const completed = (await handleOAuth(callback(second), config, h.ports))!;
  assert.equal(completed.headers.get("location"), config.origin + "/");
  assert(!completed.headers.get("set-cookie")!.includes("token-server-only"));
  const sessionCookie = completed.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith("__Host-flightdeck-session="))!;
  const tokens = await sessionTokens(
    new Request(config.origin, { headers: { cookie: sessionCookie.split(";")[0]! } }),
    config,
    h.ports.sessions,
    h.ports.now(),
  );
  assert.equal(tokens?.applicationToken, "application-token-server-only");
  assert.equal(tokens?.pdpToken, "pdp-token-server-only");
  assert.equal(h.verified(), 2);
  const exchange = new URLSearchParams(await h.exchanges[0]!.text());
  assert.equal(exchange.get("code_verifier")!.length, 43);
  assert.equal(exchange.get("resource"), config.applicationResource);
  assert.equal(h.records.size, 1);
});
test("issuer mixup, missing state, expired attempts, and logout CSRF fail closed", async () => {
  for (const field of ["iss", "state"]) {
    const h = harness();
    const first = (await handleOAuth(new Request(config.origin + "/auth/start"), config, h.ports))!;
    const request = callback(first);
    const url = new URL(request.url);
    url.searchParams.set(field, "wrong");
    await assert.rejects(handleOAuth(new Request(url, request), config, h.ports), /did not match/);
    assert.equal(h.exchanges.length, 0);
  }
  const h = harness();
  const first = (await handleOAuth(new Request(config.origin + "/auth/start"), config, h.ports))!;
  h.advance(600_001);
  await assert.rejects(handleOAuth(callback(first), config, h.ports), /expired/);
  await assert.rejects(
    handleOAuth(new Request(config.origin + "/auth/logout", { method: "POST" }), config, h.ports),
    /exact origin/,
  );
});
test("AES-GCM encrypts session records and binds ciphertext to the opaque session identity", async () => {
  const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const record: OAuthRecord = {
    kind: "session",
    tokens: { applicationToken: "keep-this-secret", pdpToken: "also-secret", expiresAt: 123456 },
    expiresAt: 123456,
  };
  const encrypted = await encryptSession("session-one", record, secret);
  assert(!JSON.stringify(encrypted).includes("keep-this-secret"));
  assert.deepEqual(await decryptSession("session-one", encrypted, secret), record);
  await assert.rejects(decryptSession("session-two", encrypted, secret), /could not be verified/);
  const changed = { ...encrypted, expiresAt: encrypted.expiresAt + 1 };
  await assert.rejects(decryptSession("session-one", changed, secret), /could not be verified/);
});
