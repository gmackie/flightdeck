import assert from "node:assert/strict";
import { test } from "node:test";
import { productionConfig } from "../scripts/production-config.mjs";
import { authorize } from "../src/auth.ts";
import { validDeliveryIdentity } from "../src/hosted.ts";
import { productionPin as pin } from "./production-fixture.ts";

const issuer = "https://id.gmac.io/api/auth";
const controller = "https://runway.gmac.io";
const input = {
  RUNWAY_PRODUCTION_PDP: JSON.stringify(pin),
  CLOUDFLARE_ACCOUNT_ID: "1".repeat(32),
  CLOUDFLARE_API_TOKEN: "synthetic-read-token",
};
const provider = {
  kind: "oidc",
  id: "nathan",
  issuer,
  jwksUri: issuer + "/jwks",
  audience: pin.origin + "/mcp",
  algorithms: ["EdDSA"],
  maxTokenLifetimeSeconds: 300,
  accessTokenProfile: { kind: "rfc9068" },
  kindClaim: { name: "principal_kind", values: { agent: "agent" } },
  allowedClientIds: [pin.pdpClientId],
};
const pip = {
  issuer,
  providerId: provider.id,
  clientId: "fixture-directory",
  applications: [{ app: "flightdeck", tenant: pin.tenant }],
};
const bindings = [
  ...Object.entries({
    PRODUCTION_PRODUCT: "runway",
    PRODUCTION_RESOURCE_ID: pin.resourceId,
    AUTHZEN_PDP_ORIGIN: pin.origin,
    AUTHZEN_PDP_AUDIENCE: provider.audience,
    AUTHZEN_PDP_ALLOWED_CLIENT_IDS: pin.pdpClientId,
    AUTHZEN_IDENTITY_PROVIDERS: JSON.stringify([provider]),
    NATHAN_PIP: JSON.stringify(pip),
  }).map(([name, text]) => ({ type: "plain_text", name, text })),
  { type: "secret_text", name: "NATHAN_DIRECTORY_CLIENT_SECRET" },
];
const expected = {
  subdomain: { enabled: false, previews_enabled: false },
  domains: [],
  routes: [],
  deployments: { deployments: [{ versions: [{ version_id: pin.versionId, percentage: 100 }] }] },
  version: { id: pin.versionId, resources: { bindings } },
};
function readback(patch = {}) {
  const live = { ...expected, ...patch };
  const script = "scripts/" + pin.service;
  const urls = new Map([
    [script + "/subdomain", live.subdomain],
    ["domains?service=" + pin.service, live.domains],
    [script + "/deployments", live.deployments],
    [script + "/versions/" + pin.versionId, live.version],
  ]);
  return async (url, options) => {
    const prefix =
      "https://api.cloudflare.com/client/v4/accounts/" + input.CLOUDFLARE_ACCOUNT_ID + "/workers/";
    const base = "https://api.cloudflare.com/client/v4/zones";
    if (url.startsWith(base + "?")) {
      const page = Number(new URL(url).searchParams.get("page"));
      assert.ok(page <= 2);
      return Response.json({
        success: true,
        result_info: { page, total_pages: 2, total_count: 2 },
        result: [
          {
            id: String(page).repeat(32),
            account: { id: input.CLOUDFLARE_ACCOUNT_ID },
            name: page === 1 ? "gmac.io" : "other.test",
            status: "active",
          },
        ],
      });
    }
    if (url === base + "/" + "1".repeat(32) + "/workers/routes")
      return Response.json({ success: true, result: [] });
    if (url === base + "/" + "2".repeat(32) + "/workers/routes")
      return Response.json({ success: true, result: live.routes });
    assert.ok(url.startsWith(prefix));
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.authorization, "Bearer " + input.CLOUDFLARE_API_TOKEN);
    const result = urls.get(url.slice(prefix.length));
    assert.ok(result);
    return Response.json({ success: true, result });
  };
}

test("production requires exact private profile both at installation and on the Worker", async () => {
  const config = await productionConfig(input, readback());
  const production = config.env.production;
  assert.ok(!JSON.stringify(config).includes(input.CLOUDFLARE_API_TOKEN));
  assert.ok(!JSON.stringify(config.vars).includes(pin.service));
  assert.deepEqual(
    production.services.filter((s) => s.binding === "GATEKEEPER"),
    [{ binding: "GATEKEEPER", service: pin.service }],
  );
  const active = { ...production.vars, GATEKEEPER: { fetch() {} }, NATHAN: { mcpGrant() {} } };
  assert.ok(validDeliveryIdentity(active, controller));
  for (const patch of [
    { RUNWAY_PRODUCTION_PDP: undefined },
    { RUNWAY_PRODUCTION_PDP: "{}" },
    { NATHAN_CLIENT_ID: pin.pdpClientId },
    { PDP_OAUTH_CLIENT_ID: undefined },
    { GATEKEEPER: undefined },
    { GATEKEEPER: {} },
    { GATEKEEPER_ORIGIN: "https://gatekeeper.gmac.io" },
    { GATEKEEPER_RESOURCE: pin.origin + "/mcp/" },
    { GATEKEEPER_SCOPES: "authzen:approve" },
    { FLIGHTDECK_GATEKEEPER_RESOURCES: "{}" },
    { NATHAN_SCOPES: "flightdeck:write" },
  ])
    assert.equal(validDeliveryIdentity({ ...active, ...patch }, controller), false);
});
test("a missing, shared, legacy, wrong workspace or staging registration triggers no external requests", async () => {
  let calls = 0;
  for (const patch of [
    { service: "gatekeeper-console-dev-123" },
    { service: "gatekeeper-runway-stg" },
    { service: "../prod" },
    { origin: "https://gatekeeper.gmac.io" },
    { origin: "https://gatekeeper-runway-stg.gmac.io" },
    { origin: "https://runway-dev.gmac.io" },
    { origin: "https://runway.gmac.io" },
    { origin: pin.origin + ".example" },
    { origin: pin.origin + "/path" },
    { versionId: "" },
    { token: "unexpected" },
    { tenant: pin.workspaceId },
    { workspaceId: "other" },
    { resourceId: " " },
    { appClientId: pin.pdpClientId },
    { pdpClientId: " " },
  ]) {
    await assert.rejects(
      productionConfig(
        { ...input, RUNWAY_PRODUCTION_PDP: JSON.stringify({ ...pin, ...patch }) },
        async () => {
          calls++;
        },
      ),
    );
  }
  assert.equal(calls, 0);
});
test("fail closed on public routes, split traffic, ambiguous or crossed Worker metadata", async () => {
  const changed = (name, text) => ({
    version: {
      id: pin.versionId,
      resources: { bindings: bindings.map((b) => (b.name === name ? { ...b, text } : b)) },
    },
  });
  for (const patch of [
    { domains: [{}] },
    { routes: [{ script: pin.service }] },
    changed("PRODUCTION_RESOURCE_ID", "other"),
    changed("PRODUCTION_PRODUCT", "atlas"),
    { subdomain: { enabled: true, previews_enabled: false } },
    { subdomain: { enabled: false, previews_enabled: true } },
    {
      deployments: { deployments: [{ versions: [{ version_id: pin.versionId, percentage: 50 }] }] },
    },
    { version: { ...expected.version, id: "other" } },
    { version: { ...expected.version, resources: { bindings: [...bindings, bindings[0]] } } },
    { version: { ...expected.version, resources: { bindings: bindings.slice(0, -1) } } },
    changed("AUTHZEN_PDP_ALLOWED_CLIENT_IDS", pin.appClientId),
    changed(
      "AUTHZEN_IDENTITY_PROVIDERS",
      JSON.stringify([{ ...provider, issuer: "https://nathan-stg.gmac.io/api/auth" }]),
    ),
    changed(
      "NATHAN_PIP",
      JSON.stringify({ ...pip, applications: [{ app: "atlas", tenant: pin.tenant }] }),
    ),
    changed("NATHAN_PIP", "malformed"),
  ])
    await assert.rejects(productionConfig(input, readback(patch)));
});
test("crossed production service gets only anonymous discovery, never a policy grant", async () => {
  const methods = [];
  const config = await productionConfig(input, readback());
  await assert.rejects(
    authorize(
      { expiresAt: Date.now() + 30000, scopes: ["flightdeck:read"], pdpToken: "test" },
      "flightdeck.read",
      { workspaceId: pin.workspaceId },
      {
        origin: pin.origin,
        resources: config.env.production.vars.FLIGHTDECK_GATEKEEPER_RESOURCES,
        binding: {
          async fetch(req) {
            methods.push(req.method);
            assert.equal(req.headers.has("authorization"), false);
            return Response.json({ policy_decision_point: "https://gatekeeper.gmac.io" });
          },
        },
      },
    ),
    { code: "policy_unavailable" },
  );
  assert.deepEqual(methods, ["GET"]);
});
