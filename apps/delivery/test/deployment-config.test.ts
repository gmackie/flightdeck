import { strict as assert } from "node:assert";
import test from "node:test";
import { unstable_readConfig as config } from "wrangler";
import { catalogPin } from "../scripts/catalog-pin.mjs";

const workspace = "e3d5ca9f-afaa-4276-8b8b-494eeaa80457";
const file = { config: "wrangler.jsonc" };
test("production isolates Runway, its issuer, callback and persistent resources from staging and Flightdeck", () => {
  const staging = config(file);
  const production = config({ ...file, env: "production" });
  assert.equal(staging.name, "runway-delivery-staging");
  assert.equal(staging.workers_dev, true);
  assert.equal(staging.routes, undefined);
  assert.equal(staging.vars.NATHAN_ORIGIN, "https://nathan-stg.gmac.io");
  assert.equal(staging.services.find((s) => s.binding === "NATHAN")?.service, "nathan-stg-auth");
  assert.equal(production.name, "runway-delivery");
  assert.equal(production.workers_dev, false);
  assert.equal(production.preview_urls, false);
  assert.deepEqual(production.routes, [{ pattern: "runway.gmac.io", custom_domain: true }]);
  assert.equal(production.vars.FLIGHTDECK_ORIGIN, "https://runway.gmac.io");
  assert.equal(production.vars.NATHAN_RESOURCE, "https://runway.gmac.io/mcp");
  assert.equal(production.vars.NATHAN_ISSUER, "https://id.gmac.io/api/auth");
  assert.equal(production.vars.NATHAN_ORIGIN, "https://id.gmac.io");
  assert.deepEqual(
    production.services.find((s) => s.binding === "NATHAN"),
    {
      binding: "NATHAN",
      service: "nathan-prod-auth",
      entrypoint: "NathanVerifier",
      props: { applicationId: "flightdeck" },
    },
  );
  assert.deepEqual(production.durable_objects, staging.durable_objects);
  assert.deepEqual(production.migrations, staging.migrations);
  assert.deepEqual(
    production.migrations.map((m) => m.tag),
    ["delivery-v1", "runway-fleet-v1"],
  );
  assert.equal(production.assets?.run_worker_first, true);
  assert.doesNotMatch(JSON.stringify(production.vars), /workers\.dev|nathan-stg|flightdeck\.gmac/);
  assert.equal(staging.vars.RUNWAY_HOSTED_STAGE, "staging");
  assert.equal(staging.vars.KANBANGER_ORIGIN, "https://beta.tasks.gmac.io");
  assert.equal(
    staging.services.find((s) => s.binding === "KANBANGER")?.service,
    "linear-clone-beta",
  );
  assert.equal(staging.vars.KANBANGER_STAGING_PLAN_PROJECTS, "{}");
  assert.equal(staging.vars.RUNWAY_STAGING_ENVIRONMENT_IDS, "{}");
  assert.equal(staging.vars.KANBANGER_PLAN_PROJECTS, undefined);
  assert.equal(production.vars.RUNWAY_HOSTED_STAGE, "production");
  assert.equal(
    production.services.some((s) => s.binding === "GATEKEEPER"),
    false,
  );
  assert.equal(production.vars.GATEKEEPER_ORIGIN, "");
  assert.equal(production.vars.GATEKEEPER_RESOURCE, "");
  assert.equal(production.vars.RUNWAY_PRODUCTION_PDP, undefined);
  assert.equal(production.vars.KANBANGER_ORIGIN, "https://tasks.gmac.io");
  assert.equal(
    production.services.find((s) => s.binding === "KANBANGER")?.service,
    "linear-clone-router",
  );
  assert.equal(production.vars.KANBANGER_STAGING_PLAN_PROJECTS, undefined);
  assert.equal(
    JSON.parse(production.vars.KANBANGER_PLAN_PROJECTS)[workspace]["runway-launch"],
    "1c20dfd4-25a9-4c04-a105-5b5bc2fe3e15",
  );
  for (const target of [staging, production]) {
    assert.deepEqual(target.version_metadata, { binding: "CF_VERSION_METADATA" });
    assert.equal(target.vars.KANBANGER_STAGING_READ_TOKEN, undefined);
    assert.equal(target.vars.SESSION_ENCRYPTION_KEY, undefined);
    assert.equal(target.vars.KANBANGER_READ_TOKEN, undefined);
  }
});

test("staging accepts only hashes pinned to the reviewed workspace and Forgejo origin", () => {
  const pin = {
    workspaceId: workspace,
    sourceWorkspaceId: "11111111-2222-3333-4444-555555555555",
    forgejoOrigin: "https://git.forgegraf.com",
    sha256: "a".repeat(64),
    forgejoSha256: "b".repeat(64),
  };
  assert.deepEqual(JSON.parse(catalogPin(JSON.stringify(pin), pin.sourceWorkspaceId)), pin);
  for (const change of [
    { workspaceId: "other" },
    { sourceWorkspaceId: "other" },
    { forgejoOrigin: "https://git.forgegraf.com.example" },
    { sha256: null },
    { forgejoSha256: "" },
    { other: 1 },
  ])
    assert.throws(() => catalogPin(JSON.stringify({ ...pin, ...change }), pin.sourceWorkspaceId));
  assert.throws(() => catalogPin(""));
  assert.throws(() => catalogPin(JSON.stringify(pin), ""));
});
