import assert from "node:assert/strict";
import { test } from "node:test";
import { stagingConfig } from "../scripts/staging-config.mjs";
import { authorize } from "../src/auth.ts";
import { validDeliveryIdentity } from "../src/hosted.ts";

const origin = "https://gatekeeper-runway-stg.gmac.io";
const workspaceId = "e3d5ca9f-afaa-4276-8b8b-494eeaa80457";
const resource = "runway-delivery-" + workspaceId;
const workers = { atlas: "atlas-fixture", runway: "runway-fixture" };
const registration = {
  GATEKEEPER_STAGING_WORKERS: JSON.stringify(workers),
  APP_CLIENT_ID: "application",
  PDP_CLIENT_ID: "runway-policy",
  PDP_AUDIENCE: origin + "/mcp",
  DELIVERY_RESOURCE: resource,
  CLOUDFLARE_ACCOUNT_ID: "example",
  CLOUDFLARE_API_TOKEN: "test-only",
};
const bindings = Object.entries({
  STAGING_PRODUCT: "runway",
  STAGING_RESOURCE_ID: resource,
  AUTHZEN_PDP_ORIGIN: origin,
  AUTHZEN_PDP_AUDIENCE: registration.PDP_AUDIENCE,
  AUTHZEN_PDP_ALLOWED_CLIENT_IDS: registration.PDP_CLIENT_ID,
}).map(([name, text]) => ({ name, text, type: "plain_text" }));
const readback = async (url, options) => {
  assert.equal(
    url,
    "https://api.cloudflare.com/client/v4/accounts/example/workers/scripts/runway-fixture/settings",
  );
  assert.equal(options.redirect, "error");
  return Response.json({ success: true, result: { bindings } });
};

test("the staging upload requires verified Runway bindings and contains no credentials or production profile", async () => {
  const config = await stagingConfig(registration, readback);
  assert.equal(config.env, undefined);
  assert.ok(!JSON.stringify(config).includes(registration.CLOUDFLARE_API_TOKEN));
  assert.deepEqual(
    config.services.filter((s) => s.binding === "GATEKEEPER"),
    [{ binding: "GATEKEEPER", service: workers.runway }],
  );
  assert.deepEqual(JSON.parse(config.vars.FLIGHTDECK_GATEKEEPER_RESOURCES), {
    [workspaceId]: { delivery: resource },
  });
  const stage = { ...config.vars, NATHAN: { mcpGrant() {} }, GATEKEEPER: { fetch() {} } };
  const valid = (patch = {}) =>
    validDeliveryIdentity({ ...stage, ...patch }, stage.FLIGHTDECK_ORIGIN);
  assert.ok(valid());
  for (const patch of [
    { GATEKEEPER: undefined },
    { GATEKEEPER: {} },
    { GATEKEEPER_ORIGIN: "https://gatekeeper.gmac.io" },
    { GATEKEEPER_RESOURCE: "https://gatekeeper-atlas-stg.gmac.io/mcp" },
    { GATEKEEPER_SCOPES: "authzen:evaluate authzen:approve" },
    { PDP_OAUTH_CLIENT_ID: stage.NATHAN_CLIENT_ID },
    { PDP_OAUTH_CLIENT_ID: undefined },
    { NATHAN_CLIENT_ID: "" },
    { FLIGHTDECK_GATEKEEPER_RESOURCES: "{}" },
    { FLIGHTDECK_GATEKEEPER_RESOURCES: JSON.stringify({ other: { delivery: resource } }) },
    {
      FLIGHTDECK_GATEKEEPER_RESOURCES: JSON.stringify({
        [workspaceId]: { delivery: resource, secrets: resource },
      }),
    },
  ])
    assert.equal(valid(patch), false);
});

test("incomplete, shared or crossed registrations stop before Cloudflare or Nathan", async () => {
  let calls = 0;
  for (const patch of [
    { GATEKEEPER_STAGING_WORKERS: undefined },
    {
      GATEKEEPER_STAGING_WORKERS: JSON.stringify({
        ...workers,
        runway: "gatekeeper-console-dev-123",
      }),
    },
    { GATEKEEPER_STAGING_WORKERS: "{}" },
    { GATEKEEPER_STAGING_WORKERS: JSON.stringify({ ...workers, atlas: workers.runway }) },
    { GATEKEEPER_STAGING_WORKERS: JSON.stringify({ ...workers, runway: "../console" }) },
    { PDP_CLIENT_ID: registration.APP_CLIENT_ID },
    { PDP_CLIENT_ID: " " },
    { PDP_CLIENT_ID: undefined },
    { PDP_AUDIENCE: "https://gatekeeper-atlas-stg.gmac.io/mcp" },
    { DELIVERY_RESOURCE: "other" },
  ])
    await assert.rejects(
      stagingConfig({ ...registration, ...patch }, async () => {
        calls++;
      }),
    );
  assert.equal(calls, 0);
  for (const binding of bindings) {
    for (const changed of [
      bindings.filter((b) => b !== binding),
      [...bindings, binding],
      bindings.map((b) => (b === binding ? { ...b, text: "invalid" } : b)),
    ])
      await assert.rejects(
        stagingConfig(registration, async () =>
          Response.json({ success: true, result: { bindings: changed } }),
        ),
        /registration mismatch/,
      );
  }
  await assert.rejects(
    stagingConfig(registration, async () => new Response(null, { status: 403 })),
  );
});

test("private discovery precedes the PDP grant and rejects crossed services without forwarding it", async () => {
  const auth = {
    scopes: ["flightdeck:read"],
    principalId: "actor",
    pdpToken: "example",
    expiresAt: Date.now() + 60000,
  };
  const resources = JSON.stringify({ [workspaceId]: { delivery: resource } });
  let advertised = "https://gatekeeper-atlas-stg.gmac.io";
  const methods: string[] = [];
  let expireDuringDiscovery = false;
  const binding = {
    async fetch(request: Request) {
      methods.push(request.method);
      assert.equal(request.redirect, "manual");
      if (request.method === "GET") {
        assert.equal(request.url, origin + "/.well-known/authzen-configuration");
        assert.equal(request.headers.get("authorization"), null);
        if (expireDuringDiscovery) auth.expiresAt = 0;
        return Response.json({
          policy_decision_point: advertised,
          access_evaluation_endpoint: advertised + "/access/v1/evaluation",
        });
      }
      assert.equal(request.url, origin + "/access/v1/evaluation");
      assert.equal(request.headers.get("authorization"), "Bearer example");
      assert.equal((await request.json()).resource.id, resource);
      return Response.json({ decision: true });
    },
  };
  const read = (workspace = workspaceId) =>
    authorize(auth, "flightdeck.read", { workspaceId: workspace }, { origin, resources, binding });
  await assert.rejects(read("other"), { code: "policy_not_configured" });
  assert.deepEqual(methods, []);
  await assert.rejects(read(), { code: "policy_unavailable" });
  assert.deepEqual(methods, ["GET"]);
  advertised = origin;
  await read();
  assert.deepEqual(methods, ["GET", "GET", "POST"]);
  expireDuringDiscovery = true;
  await assert.rejects(read(), { code: "policy_unavailable" });
  assert.deepEqual(methods, ["GET", "GET", "POST", "GET"]);
});
