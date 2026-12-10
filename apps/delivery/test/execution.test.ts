import assert from "node:assert/strict";
import { test } from "node:test";
import { executionCatalog, executionPlan, forgeGraphImportPreview } from "../src/execution.ts";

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
