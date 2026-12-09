/**
 * Two-resource PKCE BFF for Nathan applications and the Gatekeeper PDP.
 * Shared unchanged with sibling products. Tokens stay encrypted in server-side
 * storage; browsers receive only random, HttpOnly session identifiers.
 */
export type OAuthBridgeConfig = {
  origin: string;
  nathanOrigin: string;
  clientId: string;
  /** Optional separate PDP client; both registrations need this callback URI. */
  pdpClientId?: string;
  applicationResource: string;
  applicationScopes: string;
  pdpResource: string;
  pdpScopes: string;
  cookiePrefix: string;
};
export type SessionTokens = { applicationToken: string; pdpToken: string; expiresAt: number };
type PendingLogin = {
  kind: "pending";
  stage: "application" | "pdp";
  state: string;
  verifier: string;
  expiresAt: number;
  applicationToken?: string;
  applicationExpiresAt?: number;
};
type StoredSession = { kind: "session"; tokens: SessionTokens; expiresAt: number };
export type OAuthRecord = PendingLogin | StoredSession;
export interface OAuthSessionStore {
  put(id: string, value: OAuthRecord): Promise<void>;
  /** Atomic read-and-delete prevents authorization-code callback replay. */
  take(id: string): Promise<OAuthRecord | null>;
  get(id: string): Promise<OAuthRecord | null>;
  delete(id: string): Promise<void>;
}
export interface OAuthBridgePorts {
  sessions: OAuthSessionStore;
  fetch: typeof globalThis.fetch;
  now(): number;
  /** Must verify signature, exact resource, current grant and app permissions. */
  validateApplicationToken(token: string): Promise<{ expiresAt: number }>;
}
export class OAuthBridgeError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = "OAuthBridgeError";
    this.code = code;
    this.status = status;
  }
}
function fail(condition: unknown, code: string, message: string, status = 400): asserts condition {
  if (!condition) throw new OAuthBridgeError(code, message, status);
}
const random = () => encode(new Uint8Array(crypto.getRandomValues(new Uint8Array(32))));
function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
function decode(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (character) =>
    character.charCodeAt(0),
  );
}
function cookieName(config: OAuthBridgeConfig, suffix: string): string {
  return `__Host-${config.cookiePrefix}-${suffix}`;
}
function cookie(config: OAuthBridgeConfig, suffix: string, value: string, maxAge: number): string {
  return `${cookieName(config, suffix)}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAge))}`;
}
export function readCookie(request: Request, name: string): string | null {
  const matches = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`));
  if (matches.length !== 1) return null;
  const value = matches[0]!.slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}
export function validateOAuthConfig(config: OAuthBridgeConfig): void {
  for (const value of [
    config.origin,
    config.nathanOrigin,
    config.applicationResource,
    config.pdpResource,
  ]) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new OAuthBridgeError(
        "oauth_not_configured",
        "OAuth resources and origins must be configured.",
        503,
      );
    }
    fail(
      url.protocol === "https:" && !url.username && !url.password && !url.hash,
      "oauth_not_configured",
      "OAuth resources must use HTTPS without credentials or fragments.",
      503,
    );
  }
  fail(
    new URL(config.origin).origin === config.origin &&
      new URL(config.nathanOrigin).origin === config.nathanOrigin,
    "oauth_not_configured",
    "Configure bare HTTPS origins.",
    503,
  );
  fail(
    config.clientId.length > 0 &&
      config.clientId.length <= 512 &&
      /^[a-z0-9-]{1,40}$/.test(config.cookiePrefix) &&
      config.applicationScopes.length > 0 &&
      config.pdpScopes.length > 0 &&
      config.applicationResource !== config.pdpResource,
    "oauth_not_configured",
    "Register an OAuth client with distinct application and PDP resources.",
    503,
  );
  fail(
    config.pdpClientId === undefined ||
      (config.pdpClientId.length > 0 && config.pdpClientId.length <= 512),
    "oauth_not_configured",
    "Configure a valid PDP client ID.",
    503,
  );
}
export function requireSameOrigin(request: Request, origin: string): void {
  fail(
    request.headers.get("origin") === origin,
    "origin_required",
    "This browser mutation requires the application's exact origin.",
    403,
  );
}
function redirect(url: string, cookies: string[]): Response {
  const headers = new Headers({
    location: url,
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
  });
  for (const value of cookies) headers.append("set-cookie", value);
  return new Response(null, { status: 303, headers });
}
async function authorizeUrl(config: OAuthBridgeConfig, pending: PendingLogin): Promise<string> {
  const url = new URL("/mcp-oauth/authorize", config.nathanOrigin);
  const challenge = encode(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pending.verifier)),
    ),
  );
  url.search = new URLSearchParams({
    response_type: "code",
    client_id:
      pending.stage === "application" ? config.clientId : (config.pdpClientId ?? config.clientId),
    redirect_uri: `${config.origin}/auth/callback`,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: pending.state,
    resource: pending.stage === "application" ? config.applicationResource : config.pdpResource,
    scope: pending.stage === "application" ? config.applicationScopes : config.pdpScopes,
  }).toString();
  return url.toString();
}
async function exchange(
  config: OAuthBridgeConfig,
  ports: OAuthBridgePorts,
  code: string,
  pending: PendingLogin,
): Promise<{ token: string; expiresAt: number }> {
  const response = await ports.fetch(
    new Request(`${config.nathanOrigin}/mcp-oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id:
          pending.stage === "application"
            ? config.clientId
            : (config.pdpClientId ?? config.clientId),
        code,
        redirect_uri: `${config.origin}/auth/callback`,
        code_verifier: pending.verifier,
        resource: pending.stage === "application" ? config.applicationResource : config.pdpResource,
      }),
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    }),
  );
  fail(
    response.ok,
    "oauth_exchange_failed",
    "Nathan did not accept the authorization code. Start sign-in again.",
    401,
  );
  const body = await boundedJson(response, 32_768);
  fail(
    typeof body.access_token === "string" &&
      body.access_token.length >= 20 &&
      body.access_token.length <= 16_384 &&
      body.token_type === "Bearer" &&
      Number.isSafeInteger(body.expires_in) &&
      Number(body.expires_in) > 0,
    "invalid_token_response",
    "Nathan returned an invalid token response.",
    502,
  );
  return {
    token: body.access_token,
    expiresAt: ports.now() + Math.min(Number(body.expires_in), 28_800) * 1000,
  };
}
export async function boundedJson(
  response: Response,
  limit: number,
): Promise<Record<string, unknown>> {
  const reader = response.body?.getReader();
  fail(reader, "empty_response", "The upstream service returned an empty response.", 502);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new OAuthBridgeError(
        "response_too_large",
        "The upstream response exceeded its limit.",
        502,
      );
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  let result: unknown;
  try {
    result = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new OAuthBridgeError("invalid_response", "The upstream response was not JSON.", 502);
  }
  fail(
    result && typeof result === "object" && !Array.isArray(result),
    "invalid_response",
    "The upstream response must be an object.",
    502,
  );
  return result as Record<string, unknown>;
}
/** Returns null for non-OAuth routes. No return URL is accepted from the caller. */
export async function handleOAuth(
  request: Request,
  config: OAuthBridgeConfig,
  ports: OAuthBridgePorts,
): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (!["/auth/start", "/auth/callback", "/auth/logout"].includes(path)) return null;
  validateOAuthConfig(config);
  fail(
    new URL(request.url).origin === config.origin,
    "origin_mismatch",
    "Use the registered application origin.",
    400,
  );
  if (path === "/auth/logout") {
    fail(request.method === "POST", "method_not_allowed", "Use POST to sign out.", 405);
    requireSameOrigin(request, config.origin);
    const id = readCookie(request, cookieName(config, "session"));
    if (id) await ports.sessions.delete(id);
    return redirect(`${config.origin}/login`, [
      cookie(config, "session", "", 0),
      cookie(config, "login", "", 0),
    ]);
  }
  fail(
    request.method === "GET",
    "method_not_allowed",
    "Use browser navigation for this OAuth step.",
    405,
  );
  if (path === "/auth/start") {
    const pending: PendingLogin = {
      kind: "pending",
      stage: "application",
      state: random(),
      verifier: random(),
      expiresAt: ports.now() + 600_000,
    };
    const id = random();
    await ports.sessions.put(id, pending);
    return redirect(await authorizeUrl(config, pending), [cookie(config, "login", id, 600)]);
  }
  const url = new URL(request.url);
  const id = readCookie(request, cookieName(config, "login"));
  fail(id, "login_expired", "This sign-in attempt has expired. Start again.", 401);
  const pending = await ports.sessions.take(id);
  fail(
    pending?.kind === "pending" && pending.expiresAt > ports.now(),
    "login_expired",
    "This sign-in attempt has expired. Start again.",
    401,
  );
  fail(
    url.searchParams.get("state") === pending.state &&
      url.searchParams.get("iss") === `${config.nathanOrigin}/mcp-oauth`,
    "oauth_state_mismatch",
    "The OAuth response did not match this browser's sign-in attempt.",
    401,
  );
  fail(
    !url.searchParams.has("error"),
    "oauth_declined",
    "The requested grant was not approved.",
    403,
  );
  const code = url.searchParams.get("code");
  fail(
    code && code.length <= 4096,
    "oauth_code_missing",
    "An authorization code is required.",
    401,
  );
  const token = await exchange(config, ports, code, pending);
  if (pending.stage === "application") {
    const verified = await ports.validateApplicationToken(token.token);
    const next: PendingLogin = {
      kind: "pending",
      stage: "pdp",
      state: random(),
      verifier: random(),
      expiresAt: ports.now() + 600_000,
      applicationToken: token.token,
      applicationExpiresAt: Math.min(token.expiresAt, verified.expiresAt),
    };
    const nextId = random();
    await ports.sessions.put(nextId, next);
    return redirect(await authorizeUrl(config, next), [cookie(config, "login", nextId, 600)]);
  }
  fail(
    pending.applicationToken &&
      pending.applicationExpiresAt &&
      pending.applicationExpiresAt > ports.now(),
    "login_expired",
    "The application grant expired during sign-in. Start again.",
    401,
  );
  // Gatekeeper independently verifies the PDP token and enforces the same canonical subject on every decision.
  const verified = await ports.validateApplicationToken(pending.applicationToken);
  const expiresAt = Math.min(pending.applicationExpiresAt, verified.expiresAt, token.expiresAt);
  const sessionId = random();
  await ports.sessions.put(sessionId, {
    kind: "session",
    tokens: { applicationToken: pending.applicationToken, pdpToken: token.token, expiresAt },
    expiresAt,
  });
  return redirect(config.origin + "/", [
    cookie(config, "login", "", 0),
    cookie(config, "session", sessionId, (expiresAt - ports.now()) / 1000),
  ]);
}
export async function sessionTokens(
  request: Request,
  config: OAuthBridgeConfig,
  sessions: OAuthSessionStore,
  now: number,
): Promise<SessionTokens | null> {
  const id = readCookie(request, cookieName(config, "session"));
  if (!id) return null;
  const record = await sessions.get(id);
  if (record?.kind !== "session" || record.expiresAt <= now) {
    await sessions.delete(id);
    return null;
  }
  return record.tokens;
}
export type EncryptedRecord = { version: 1; iv: string; ciphertext: string; expiresAt: number };
async function encryptionKey(secret: string): Promise<CryptoKey> {
  let key: Uint8Array<ArrayBuffer>;
  try {
    key = decode(secret);
  } catch {
    throw new OAuthBridgeError("session_key_missing", "Configure the session encryption key.", 503);
  }
  fail(
    key.byteLength === 32,
    "session_key_missing",
    "Configure a 32-byte base64url session encryption key.",
    503,
  );
  return crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function encryptSession(
  id: string,
  value: OAuthRecord,
  secret: string,
): Promise<EncryptedRecord> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(`oauth-session/v1:${id}`) },
    await encryptionKey(secret),
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return {
    version: 1,
    iv: encode(iv),
    ciphertext: encode(new Uint8Array(bytes)),
    expiresAt: value.expiresAt,
  };
}
export async function decryptSession(
  id: string,
  value: EncryptedRecord,
  secret: string,
): Promise<OAuthRecord> {
  fail(value.version === 1, "invalid_session", "Unknown session format.", 401);
  try {
    const bytes = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: decode(value.iv),
        additionalData: new TextEncoder().encode(`oauth-session/v1:${id}`),
      },
      await encryptionKey(secret),
      decode(value.ciphertext),
    );
    const record = JSON.parse(new TextDecoder().decode(bytes)) as OAuthRecord;
    fail(
      record.expiresAt === value.expiresAt && ["session", "pending"].includes(record.kind),
      "invalid_session",
      "The session payload is invalid.",
      401,
    );
    return record;
  } catch {
    throw new OAuthBridgeError(
      "invalid_session",
      "The session could not be verified. Sign in again.",
      401,
    );
  }
}
