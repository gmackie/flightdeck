import assert from "node:assert/strict";
import { test } from "node:test";
import { digest, publishPlan } from "@flightdeckhq/delivery";
import { connectServices, servicePins } from "../scripts/production-services.mjs";
import { productionPin as pin } from "./production-fixture.ts";

const issuer = "https://id.gmac.io/api/auth";
const { workspaceId } = pin;
const h = (c: string) => "sha256:" + c.repeat(64);
const row = (name: string, text: string) => ({ name, text, type: "plain_text" });
const binding = (name: string, type: string) => ({ name, type });
const service = (name: string, worker: string) => ({
  ...binding(name, "service"),
  service: worker,
  environment: "production",
});

async function fixture() {
  const targets = [];
  const providers = [];
  for (const product of ["atlas", "runway"]) {
    const plan = await publishPlan({
      workspaceId,
      id: product + "-launch",
      name: product,
      maxConcurrentLegs: 1,
      legs: ["staging", "production"].map((id, i) => ({
        id,
        name: id,
        kind: "deploy",
        dependsOn: i ? ["staging"] : [],
        environmentId: product + "-" + id,
        adapter: { id: "worker", revision: h("d") },
        requiredChecks: ["unit"],
        maxAttempts: 2,
        clearance: {
          mode: "manual",
          requiredApprovals: 1,
          policyRevision: h("c"),
          maxAgeSeconds: 300,
        },
      })),
    });
    for (const leg of plan.legs) {
      providers.push(
        service(
          (product + "_" + leg.id + "_PROVIDER").toUpperCase(),
          product + "-" + leg.id + "-adapter",
        ),
      );
      targets.push({
        targetId: "worker:" + product + ":" + leg.id,
        legId: leg.id,
        plan,
        systemId: product,
        repositoryId: product + "-repo",
        reader: { issuer, subject: "reader-" + product },
        configurationDigest: h("b"),
        buildRecipeDigest: h("a"),
        policy: { id: "policy", revision: h("1"), digest: h("2") },
      });
    }
  }
  const releaseProfile = "4".repeat(64);
  const policy = [
    row("PRODUCTION_WORKSPACE_ID", workspaceId),
    row("PRODUCTION_APP_CLIENT_ID", pin.appClientId),
    row("PRODUCTION_RELEASE_ROLE", "release"),
    row("PRODUCTION_READER_ROLE", "reader"),
    row("PRODUCTION_RELEASE_PROFILE_SHA256", releaseProfile),
  ];
  const registry = row("DEPLOY_TARGETS", JSON.stringify(targets));
  const bridge = {
    ...service("OPEN_APPROVAL_CLEARANCE", "approval-prod"),
    entrypoint: "RunwayClearanceBridge",
  };
  const resources = {
    verify: [
      row("VERIFY_STAGE", "production"),
      row(
        "VERIFY_WORKSPACES",
        JSON.stringify([
          {
            workspaceId,
            targets: targets.map((t) => ({
              planId: t.plan.id,
              repositoryId: t.repositoryId,
              environmentId: t.plan.legs.find((l) => l.id === t.legId).environmentId,
              policyRevision: h("c"),
            })),
          },
        ]),
      ),
      binding("VERIFY_DB", "d1"),
      ...["NATHAN", "NATHAN_PDP"].map((name) => ({
        ...service(name, "nathan-prod-auth"),
        entrypoint: "NathanVerifier",
      })),
      service("GATEKEEPER", "verify-policy"),
    ],
    approval: [
      row("RUNWAY_NATHAN_ISSUER", issuer),
      row("RUNWAY_WORKSPACE_IDS", JSON.stringify([workspaceId])),
      service("RUNWAY_AUTHORITY", "authority"),
      binding("RUNWAY_CLEARANCES", "durable_object_namespace"),
      binding("RUNWAY_AUTHORITY_SECRET", "secret_text"),
      binding("RUNWAY_BRIDGE_SECRET", "secret_text"),
    ],
    executor: [
      registry,
      bridge,
      ...providers,
      binding("JOURNAL", "durable_object_namespace"),
      binding("OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN", "secret_text"),
    ],
  };
  const profile = async () => ({
    releaseProfile,
    ...Object.fromEntries(
      await Promise.all(
        Object.entries(resources).map(async ([key, rows], i) => [
          key,
          {
            service: key + "-prod",
            versionId: "00000000-0000-4000-8000-00000000011" + i,
            bindingsDigest: await digest(rows),
          },
        ]),
      ),
    ),
  });
  const prod = { vars: { NATHAN_ISSUER: issuer, NATHAN_CLIENT_ID: pin.appClientId }, services: [] };
  const connect = async (pins) =>
    connectServices(
      prod,
      servicePins(JSON.stringify(pins), [pin.service]),
      policy,
      workspaceId,
      async ({ service }) => resources[service.split("-")[0]],
    );
  return { prod, profile, connect, policy, resources, targets, providers, bridge, registry };
}

test("connect only reviewed private services and derive both launch plans from the executor", async () => {
  const f = await fixture();
  await f.connect(await f.profile());
  assert.deepEqual(
    f.prod.services.map((s) => [s.binding, s.entrypoint]),
    [
      ["VERIFY", "RunwayVerdicts"],
      ["OPEN_APPROVAL_CLEARANCE", "RunwayClearanceBridge"],
      ["EXECUTOR", undefined],
    ],
  );
  assert.equal(JSON.parse(f.prod.vars.RUNWAY_CLEARANCE_POLICIES).length, 4);
  assert.equal(JSON.parse(f.prod.vars.EXECUTOR_ADAPTERS).length, 1);
  assert.equal(f.prod.vars.VERIFY_ORIGIN, "https://verify.gmac.io");
  assert.ok(!JSON.stringify(f.prod).includes("RUNWAY_BRIDGE_SECRET"));
});

test("deny drift, shared roles, staging services and crossed executor bindings without partial output", async () => {
  for (const mutate of [
    (f) => {
      f.resources.verify[3].service = "nathan-stg-auth";
    },
    (f) => {
      f.resources.verify[1].text = JSON.stringify([{ workspaceId, targets: [] }]);
    },
    (f) => {
      f.policy[2].text = "reader";
    },
    (f) => {
      f.resources.verify[0].text = "staging";
    },
    (f) => {
      f.bridge.environment = "staging";
    },
    (f) => {
      f.bridge.entrypoint = "wrong";
    },
    (f) => {
      f.providers[1].service = f.providers[0].service;
    },
    (f) => {
      f.targets[1].reader.issuer = "https://nathan-stg.gmac.io/api/auth";
      f.registry.text = JSON.stringify(f.targets);
    },
    (f) => {
      f.targets.pop();
      f.registry.text = JSON.stringify(f.targets);
    },
    (f) => {
      f.resources.approval.pop();
    },
  ]) {
    const f = await fixture();
    mutate(f);
    await assert.rejects(f.connect(await f.profile()));
    assert.equal(f.prod.services.length, 0);
  }
  const f = await fixture();
  const pins = await f.profile();
  for (const patch of [
    { service: "verify-staging" },
    { service: pin.service },
    { service: pins.approval.service },
    { bindingsDigest: h("f") },
    { token: "invalid" },
  ]) {
    await assert.rejects(f.connect({ ...pins, verify: { ...pins.verify, ...patch } }));
  }
  assert.equal(f.prod.services.length, 0);
});
