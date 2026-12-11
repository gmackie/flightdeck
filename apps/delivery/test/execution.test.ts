import assert from "node:assert/strict";
import { test } from "node:test";
import {
  executionCatalog,
  executionPlan,
  fleetAdoptionPreview,
  forgeGraphImportPreview,
} from "../src/execution.ts";

const digest = (char: string) => `sha256:${char.repeat(64)}`;
const registration = {
  id: "private-linux",
  kind: "private-fleet",
  workspaceId: "acme",
  projectId: "web",
  configurationDigest: digest("a"),
  source: { authority: "source", repositoryId: "repo-one" },
  capabilities: {
    profiles: ["bazel"],
    platforms: ["linux-x64"],
    maxCpu: 8,
    maxMemoryMiB: 32768,
    maxDiskMiB: 102400,
    maxTimeoutSeconds: 7200,
  },
  effects: "candidate-only",
  gatewayOrigin: "https://fleet.example",
  fleet: {
    hosting: "hetzner",
    nodeNetwork: "tailscale",
    controlTransport: "outbound-agent",
    protocol: "runway-fleet-v1",
    scheduler: "runway",
    admission: "open",
    lane: "general-container",
    executionDriver: "bazel-driver",
    isolation: "sandboxed",
    toolchainDigest: digest("e"),
    poolId: "hetzner-ci",
    poolRevision: digest("f"),
    ownershipEpoch: 2,
  },
};
const env = { RUNWAY_BUILD_PROVIDERS: JSON.stringify([registration]) };
const request = {
  providerId: "private-linux",
  projectId: "web",
  buildId: "build-1",
  attemptId: "attempt-1",
  configurationDigest: digest("a"),
  source: {
    authority: "source" as const,
    repositoryId: "repo-one",
    revision: "b".repeat(40),
    treeDigest: digest("c"),
  },
  profile: "bazel" as const,
  platform: "linux-x64",
  cpu: 4,
  memoryMiB: 4096,
  diskMiB: 8192,
  timeoutSeconds: 900,
  targets: ["//app:bundle"],
};

test("provider catalog is workspace-scoped and never equates configuration with dispatch", () => {
  const catalog = executionCatalog(env, "acme");
  assert.equal(catalog.configuration, "configured");
  assert.equal(catalog.dispatchEnabled, false);
  assert.equal(catalog.providers[0]?.connection, "unqualified");
  assert.equal(JSON.stringify(catalog).includes("fleet.example"), false);
  assert.deepEqual(executionCatalog(env, "another-workspace").providers, []);
  assert.equal(executionCatalog({}, "acme").configuration, "unconfigured");
});

test("server registry cannot be overridden by a build request or a different workspace", async () => {
  const proposal = await executionPlan(env, "acme", request);
  assert.equal(proposal.operationCreated, false);
  assert.equal(proposal.dispatchEnabled, false);
  assert.equal(proposal.plan.workspaceId, "acme");
  await assert.rejects(executionPlan(env, "another-workspace", request), {
    code: "build_provider_unavailable",
  });
  await assert.rejects(
    executionPlan(env, "acme", { ...request, configurationDigest: digest("d") }),
    { code: "configuration_mismatch" },
  );
  await assert.rejects(
    executionPlan(env, "acme", {
      ...request,
      source: { ...request.source, repositoryId: "repo-other" },
    }),
    { code: "source_mismatch" },
  );
});

test("invalid and duplicate provider registrations fail closed without returning configuration", () => {
  for (const raw of [
    "not-json",
    JSON.stringify([registration, registration]),
    JSON.stringify([{ ...registration, gatewayOrigin: "https://user:secret@fleet.example" }]),
  ]) {
    assert.throws(
      () => executionCatalog({ RUNWAY_BUILD_PROVIDERS: raw }, "acme"),
      (error: unknown) => {
        assert(error instanceof Error);
        assert(!error.message.includes("secret"));
        return "code" in error && error.code === "build_providers_invalid";
      },
    );
  }
});

test("ForgeGraph preview returns an import plan without changing the existing writer", async () => {
  const report = await forgeGraphImportPreview("acme", {
    app: "example",
    stages: [
      {
        name: "production",
        targets: [
          {
            name: "worker",
            platform: "cloudflare-workers",
            config: { workerName: "example", appDir: "apps/web", deployTool: "cf" },
          },
        ],
      },
    ],
  });
  assert.equal(report.targets[0]?.currentWriter, "forgegraph");
  assert.equal(report.targets[0]?.executionEnabled, false);
  await assert.rejects(
    forgeGraphImportPreview("acme", { app: "example", token: "not-a-real-token", stages: [] }),
    (error: unknown) => {
      assert(error instanceof Error);
      assert(!error.message.includes("not-a-real-token"));
      return "code" in error && error.code === "raw_secret_forbidden";
    },
  );
});

test("fleet adoption is server-scoped, deterministic and never treats static configuration as live evidence", async () => {
  const report = await fleetAdoptionPreview(env, "acme", registration.id);
  assert.deepEqual(await fleetAdoptionPreview(env, "acme", registration.id), report);
  assert.equal(
    report.requirements.every((item) => item.configured),
    true,
  );
  assert.equal(report.evidence.inventory, "not-connected");
  assert.equal(report.evidence.nodeCount, null);
  assert.equal(report.evidence.freeSlots, null);
  assert.equal(report.transferReady, false);
  assert.equal(report.dispatchEnabled, false);
  assert.equal(report.operationCreated, false);
  assert.equal(report.authorityTransferred, false);
  assert.equal(report.networkChanged, false);
  assert.equal(
    report.stages.every((stage) => stage.status === "pending"),
    true,
  );
  assert.ok(report.blockers.includes("acknowledged-owner-handoff"));
  assert.ok(!JSON.stringify(report).includes("fleet.example"));
  await assert.rejects(fleetAdoptionPreview(env, "different-workspace", registration.id), {
    code: "build_provider_unavailable",
  });
  await assert.rejects(fleetAdoptionPreview(env, "acme", "unregistered"), {
    code: "build_provider_unavailable",
  });
  const changed = {
    RUNWAY_BUILD_PROVIDERS: JSON.stringify([
      { ...registration, fleet: { ...registration.fleet, controlTransport: "cloudflare-vpc" } },
    ]),
  };
  const revised = await fleetAdoptionPreview(changed, "acme", registration.id);
  assert.notEqual(revised.registrationDigest, report.registrationDigest);
  assert.notEqual(revised.planDigest, report.planDigest);
});

test("legacy fleet planning preserves scheduler ownership and exposes missing qualification without enabling builds", async () => {
  for (const protocol of ["forgejo-actions", "forgegraph-native"]) {
    const fleet = {
      ...registration.fleet,
      protocol,
      scheduler: "forgegraph",
      admission: "draining",
      executionDriver: "legacy",
      isolation: "unqualified",
      toolchainDigest: null,
    };
    const legacy = { RUNWAY_BUILD_PROVIDERS: JSON.stringify([{ ...registration, fleet }]) };
    const report = await fleetAdoptionPreview(legacy, "acme", registration.id);
    assert.equal(executionCatalog(legacy, "acme").providers[0]?.fleet?.scheduler, "forgegraph");
    assert.equal(report.fleet?.scheduler, "forgegraph");
    assert.equal(report.fleet?.admission, "draining");
    assert.ok(report.blockers.includes("control-contract"));
    assert.ok(report.blockers.includes("scheduler-owner"));
    await assert.rejects(executionPlan(legacy, "acme", request), {
      code: "fleet_protocol_unqualified",
    });
  }
  const old = { RUNWAY_BUILD_PROVIDERS: JSON.stringify([{ ...registration, fleet: undefined }]) };
  assert.equal((await fleetAdoptionPreview(old, "acme", registration.id)).fleet, null);
  await assert.rejects(executionPlan(old, "acme", request), { code: "fleet_profile_required" });
  const invalid = {
    RUNWAY_BUILD_PROVIDERS: JSON.stringify([
      { ...registration, fleet: { ...registration.fleet, token: "must-stay-private" } },
    ]),
  };
  await assert.rejects(fleetAdoptionPreview(invalid, "acme", registration.id), (error: unknown) => {
    assert(error instanceof Error);
    assert.ok(!error.message.includes("must-stay-private"));
    return "code" in error && error.code === "build_providers_invalid";
  });
});
