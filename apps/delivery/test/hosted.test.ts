import assert from "node:assert/strict";
import { test } from "node:test";
import { unstable_readConfig } from "wrangler";
import { allowsDeployment, validDeliveryIdentity } from "../src/hosted.ts";
import {
  deliveryPorts,
  dispatchOperation,
  requireAcceptedSpecification,
} from "../src/providers.ts";
import { productionVars } from "./production-fixture.ts";

const config = unstable_readConfig({ config: "wrangler.jsonc" });
const origin = "https://runway-delivery-staging.gmac.workers.dev";
const nathan = "https://nathan-stg.gmac.io";
const beta = "https://beta.tasks.gmac.io";
const staging = { ...config.vars, NATHAN: { mcpGrant: async () => ({ active: false }) } };

const production = {
  ...unstable_readConfig({ config: "wrangler.jsonc", env: "production" }).vars,
  ...productionVars,
  GATEKEEPER: { fetch() {} },
  NATHAN: staging.NATHAN,
};
test("hosted identity rejects partial, crossed and aliased profiles", () => {
  for (const patch of [
    { RUNWAY_HOSTED_STAGE: undefined },
    { RUNWAY_HOSTED_STAGE: "production" },
    { FLIGHTDECK_ORIGIN: "https://standalone.example" },
    { NATHAN_ORIGIN: "https://id.gmac.io" },
    { NATHAN_ISSUER: "https://id.gmac.io/api/auth" },
    { NATHAN_ISSUER: nathan + "/mcp-oauth" },
    { NATHAN_ISSUER: undefined },
    { NATHAN_RESOURCE: origin + "/mcp/" },
    { NATHAN_RESOURCE: "https://portal.example/mcp" },
    { NATHAN: undefined },
  ]) {
    assert.equal(validDeliveryIdentity({ ...staging, ...patch }, origin), false);
  }

  assert.equal(validDeliveryIdentity(staging, "https://alias.example"), false);
  assert.equal(validDeliveryIdentity(staging, "https://runway.gmac.io"), false);
  assert.equal(validDeliveryIdentity(production, "https://runway.gmac.io"), true);
  assert.equal(validDeliveryIdentity(production, origin), false);
  for (const patch of [
    { RUNWAY_HOSTED_STAGE: undefined },
    { NATHAN_ORIGIN: nathan },
    { KANBANGER_ORIGIN: beta },
    { NATHAN_RESOURCE: origin + "/mcp" },
    { NATHAN_ISSUER: nathan + "/api/auth" },
    { GATEKEEPER_ORIGIN: "https://gatekeeper-runway-stg.gmac.io" },
    { GATEKEEPER_RESOURCE: "https://gatekeeper-runway-stg.gmac.io/mcp" },
  ])
    assert.equal(
      validDeliveryIdentity({ ...production, ...patch }, "https://runway.gmac.io"),
      false,
    );
  const independent = { FLIGHTDECK_ORIGIN: "https://independent.example" };
  assert.equal(validDeliveryIdentity(independent, origin), false);
  assert.equal(validDeliveryIdentity(independent, independent.FLIGHTDECK_ORIGIN), true);
});

test("staging requires separate beta credentials and project IDs before reading acceptance", async () => {
  const ref = {
    authority: "kanbanger",
    kind: "specification",
    id: "spec-1",
    workspaceId: "acme",
    revision: "1",
  };

  const requests: Request[] = [];

  const env = {
    ...staging,
    KANBANGER_READ_TOKEN: "legacy",
    KANBANGER_PLAN_PROJECTS: '{"acme":{"launch":"old"}}',
    KANBANGER_STAGING_READ_TOKEN: "beta-only",
    KANBANGER_STAGING_PLAN_PROJECTS: '{"acme":{"launch":"beta-project"}}',
    KANBANGER: {
      async fetch(request: Request) {
        requests.push(request);

        return Response.json({
          projectId: "beta-project",
          id: "spec-1",
          revision: 1,
          status: "approved",
          counts: { approved: 1, proposed: 0 },
        });
      },
    },
  };

  for (const patch of [
    { KANBANGER_STAGING_READ_TOKEN: undefined },
    { KANBANGER_STAGING_READ_TOKEN: "legacy" },
    { KANBANGER_STAGING_PLAN_PROJECTS: "{}" },
    { KANBANGER_STAGING_PLAN_PROJECTS: '{"other":{"launch":"beta-project"}}' },
    { KANBANGER_ORIGIN: "https://tasks.gmac.io" },
    { KANBANGER_ORIGIN: beta + "/" },
    { NATHAN_ORIGIN: "https://id.gmac.io" },
    {
      RUNWAY_HOSTED_STAGE: undefined,
      FLIGHTDECK_ORIGIN: "https://app.example",
      NATHAN_RESOURCE: "https://app.example/mcp",
    },
  ]) {
    await assert.rejects(
      requireAcceptedSpecification({ ...env, ...patch }, "acme", "launch", ref),
      { code: "kanbanger_not_configured" },
    );
  }

  assert.equal(requests.length, 0);
  await requireAcceptedSpecification(env, "acme", "launch", ref);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, beta + "/api/workspaces/acme/shaping/sessions/spec-1/summary");
  assert.equal(requests[0].headers.get("authorization"), "Bearer beta-only");
  assert.equal(requests[0].redirect, "manual");
});

test("production never forwards the staging credential, even when both variables are present", async () => {
  const calls: string[] = [];
  const env = {
    ...production,
    KANBANGER_STAGING_READ_TOKEN: "beta",
    KANBANGER_STAGING_PLAN_PROJECTS: '{"acme":{"launch":"beta-project"}}',
    KANBANGER_PLAN_PROJECTS: '{"acme":{"launch":"prod-project"}}',
    KANBANGER: {
      async fetch(request: Request) {
        assert.equal(new URL(request.url).origin, "https://tasks.gmac.io");
        calls.push(request.headers.get("authorization")!);
        return Response.json({
          projectId: "prod-project",
          id: "spec",
          revision: 2,
          status: "approved",
          counts: { approved: 1, proposed: 0 },
        });
      },
    },
  };
  const ref = {
    authority: "kanbanger",
    kind: "specification",
    workspaceId: "acme",
    id: "spec",
    revision: "2",
  };
  for (const change of [
    {},
    { KANBANGER_READ_TOKEN: "beta" },
    { KANBANGER_READ_TOKEN: "prod", KANBANGER_PLAN_PROJECTS: "{}" },
    { KANBANGER_READ_TOKEN: "prod", KANBANGER_ORIGIN: beta },
  ])
    await assert.rejects(
      requireAcceptedSpecification({ ...env, ...change }, "acme", "launch", ref),
      { code: "kanbanger_not_configured" },
    );
  assert.deepEqual(calls, []);
  await requireAcceptedSpecification(
    { ...env, KANBANGER_READ_TOKEN: "prod" },
    "acme",
    "launch",
    ref,
  );
  assert.deepEqual(calls, ["Bearer prod"]);
});

test("the staging allowlist gates environment observation, dispatch and deferred execution", async () => {
  let io = 0;
  const adapter = { id: "worker", revision: "v1" };
  const env = {
    ...staging,
    RUNWAY_STAGING_ENVIRONMENT_IDS: '{"acme":["staging"]}',
    EXECUTOR_ADAPTERS: JSON.stringify([{ ...adapter, kinds: ["deploy"] }]),
    EXECUTOR: {
      async fetch() {
        io++;
        return Response.json({ operationId: "op", status: "running" });
      },
    },
  };
  assert.equal(allowsDeployment(env, "acme", "staging"), true);
  assert.equal(allowsDeployment(env, "other", "staging"), false);
  assert.equal(allowsDeployment(staging, "acme", "staging"), false);
  assert.equal(
    allowsDeployment({ ...env, RUNWAY_STAGING_ENVIRONMENT_IDS: "{" }, "acme", "staging"),
    false,
  );
  const subject = {
    workspaceId: "acme",
    environment: { id: "production", epoch: 1 },
    leg: { kind: "deploy", adapter },
  };
  const ports = deliveryPorts(env, {}, { sql: { exec() {} } }, async () => {});
  await assert.rejects(ports.environment("acme", "production"), {
    code: "environment_not_registered",
  });
  await assert.rejects(ports.dispatchAuthorization({}, subject, "unused"), {
    code: "operation_not_dispatchable",
  });
  const operation = { id: "op", workspaceId: "acme", subject };
  await assert.rejects(
    dispatchOperation(env, operation, true, () => {}),
    { code: "operation_not_dispatchable" },
  );
  assert.equal(io, 0);
  // Already-submitted effects remain observable after the allowed targets change.
  assert.equal(await dispatchOperation(env, operation, false), null);
  assert.equal(io, 1);
});
