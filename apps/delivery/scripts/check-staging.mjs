import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { productionClients, productionPdpOrigin } from "../src/production-pdp.ts";
import { stagingClients, stagingPdpAudience } from "../src/staging-pdp.ts";

const production = process.argv.includes("--production");
const base = production
  ? "https://runway.gmac.io"
  : "https://runway-delivery-staging.gmac.workers.dev";
const issuer = production ? "https://id.gmac.io/mcp-oauth" : "https://nathan-stg.gmac.io/mcp-oauth";
const expected = production ? "true" : (process.env.RUNWAY_STAGING_SIGN_IN_READY ?? "false");
assert.ok(
  ["true", "false"].includes(expected),
  "Specify true or false for staging sign-in readiness",
);
const ready = expected === "true";

async function checkAuthorization(url) {
  assert.equal(url.origin + url.pathname, issuer + "/authorize");
  const authorization = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8000) });
  assert.equal(authorization.status, 302, "Nathan must accept the anonymous authorization request");
  const location = authorization.headers.get("location");
  assert.ok(location, "Nathan must redirect to sign-in");
  const next = new URL(location, issuer);
  if (next.origin + next.pathname === base + "/auth/callback") {
    const error = next.searchParams.get("error");
    const reason = ["invalid_target", "invalid_scope", "invalid_request", "access_denied"].includes(
      error,
    )
      ? error
      : "unexpected callback";
    assert.fail(`Nathan rejected ${url.searchParams.get("resource")}: ${reason}`);
  }
  assert.ok(
    next.origin === url.origin && next.pathname === "/sign-in" && !next.searchParams.has("error"),
    "Nathan must prompt for sign-in",
  );
}

if (process.argv.includes("--check-registrations")) {
  const { APP_CLIENT_ID, PDP_CLIENT_ID, PDP_AUDIENCE } = process.env;
  assert.ok(
    APP_CLIENT_ID && PDP_AUDIENCE,
    "Set APP_CLIENT_ID and PDP_AUDIENCE to the target registrations",
  );
  assert.notEqual(PDP_AUDIENCE, base + "/mcp", "Runway and Gatekeeper require distinct audiences");
  assert.ok(
    (production ? productionClients : stagingClients)(APP_CLIENT_ID, PDP_CLIENT_ID),
    "Require distinct registered clients",
  );
  if (production) {
    const origin = new URL(PDP_AUDIENCE).origin;
    assert.ok(
      productionPdpOrigin(origin) && PDP_AUDIENCE === origin + "/mcp",
      "Unexpected production policy audience",
    );
  } else {
    assert.equal(PDP_AUDIENCE, stagingPdpAudience, "Unexpected staging policy audience");
  }
  for (const [client, resource, scope] of [
    [APP_CLIENT_ID, base + "/mcp", "flightdeck:read flightdeck:write"],
    [PDP_CLIENT_ID, PDP_AUDIENCE, "authzen:evaluate"],
  ]) {
    const url = new URL(issuer + "/authorize");
    url.search = new URLSearchParams({
      client_id: client,
      resource,
      scope,
      response_type: "code",
      redirect_uri: base + "/auth/callback",
      state: randomBytes(32).toString("base64url"),
      code_challenge_method: "S256",
      code_challenge: createHash("sha256")
        .update(randomBytes(32).toString("base64url"))
        .digest("base64url"),
    }).toString();
    await checkAuthorization(url);
    console.log("Nathan accepted the authorization request for", resource);
  }
  process.exit(0);
}

async function check() {
  const get = (path, options = {}) =>
    fetch(base + path, {
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
      ...options,
    });
  const health = await get("/health");
  assert.equal(health.status, 200);
  const version = health.headers.get("x-runway-version");
  assert.match(
    version ?? "",
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/,
    "Missing Worker version metadata",
  );
  if (process.env.RUNWAY_EXPECTED_VERSION !== undefined)
    assert.equal(
      version,
      process.env.RUNWAY_EXPECTED_VERSION,
      "The live Worker is a different version",
    );
  const h = await health.json();
  assert.deepEqual([h.service, h.status, h.configured], ["runway-delivery", "available", ready]);
  const config = await get("/auth/config");
  assert.equal(config.status, 200);
  const c = await config.json();
  assert.deepEqual(
    [c.product, c.authentication, c.authorization, c.signInReady],
    ["Runway", "Nathan", "Gatekeeper", ready],
  );
  for (const [path, pattern] of [
    ["/login", /Sign in to Runway/],
    ["/appearance.js", /runway-theme/],
    ["/runway.svg", /<svg/],
  ]) {
    const asset = await get(path);
    assert.equal(asset.status, 200, path);
    assert.match(await asset.text(), pattern);
  }
  const root = await get("/", { headers: { accept: "text/html" } });
  assert.equal(root.status, 303);
  assert.equal(new URL(root.headers.get("location"), base).href, base + "/login");
  for (const [path, options] of [
    ["/api/me", {}],
    ["/app.js", {}],
    ["/api/v1/workspaces/e3d5ca9f-afaa-4276-8b8b-494eeaa80457/migration/catalog", {}],
    [
      "/api/v1/workspaces/e3d5ca9f-afaa-4276-8b8b-494eeaa80457/migration/catalog",
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
    ],
    [
      "/mcp",
      {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      },
    ],
  ]) {
    const response = await get(path, options);
    assert.ok(
      (ready ? [401] : [401, 403, 503]).includes(response.status),
      path + " anonymous HTTP " + response.status,
    );
  }
  const start = await get("/auth/start");
  if (ready) {
    assert.equal(start.status, 303, "Nathan sign-in must start");
    const url = new URL(start.headers.get("location"));
    assert.equal(url.origin + url.pathname, issuer + "/authorize");
    assert.equal(url.searchParams.get("resource"), base + "/mcp");
    assert.equal(url.searchParams.get("redirect_uri"), base + "/auth/callback");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    const scopes = [...new Set(url.searchParams.get("scope")?.match(/\S+/g))].sort();
    assert.ok(scopes.includes("flightdeck:read") && scopes.includes("flightdeck:write"));
    const discovery = await get("/.well-known/oauth-protected-resource/mcp");
    assert.equal(discovery.status, 200);
    const metadata = await discovery.json();
    assert.equal(metadata.resource, base + "/mcp");
    assert.deepEqual(metadata.authorization_servers, [issuer]);
    assert.deepEqual(metadata.scopes_supported?.sort(), scopes);
    await checkAuthorization(url);
  } else {
    assert.equal(start.status, 503, "Unconfigured sign-in must remain closed");
  }
  return version;
}

for (let attempt = 1; ; attempt++) {
  try {
    const version = await check();
    console.log(
      JSON.stringify({ origin: base, version, signInReady: ready, anonymousAccess: "denied" }),
    );
    break;
  } catch (error) {
    if (attempt === 8) throw error;
    await setTimeout(1500);
  }
}
