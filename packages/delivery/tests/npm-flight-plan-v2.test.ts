import assert from "node:assert/strict";
import test from "node:test";
import type { FlightLegBaseV2, MobileFlightPlanInputV2 } from "../src/mobile-flight-plan-v2.ts";
import {
  mobileFlightPlanWavesV2,
  publishMobileFlightPlanV2,
} from "../src/mobile-flight-plan-v2.ts";

const hash = (c: string) => `sha256:${c.repeat(64)}`;
const cpu = {
  os: "linux" as const,
  arch: "x64" as const,
  pool: "native",
  capabilities: ["node", "npm"],
  resources: { cpuMillicores: 2000, memoryMiB: 4096, scratchMiB: 8192 },
  isolation: "build" as const,
};
const base = (id: string, dependsOn: string[] = []): FlightLegBaseV2 => ({
  id,
  name: id,
  dependsOn,
  adapter: { id: "runway-executor", revision: "npm-r1" },
  requiredChecks: [],
  clearance: { mode: "auto", requiredApprovals: 0, policyRevision: hash("a"), maxAgeSeconds: 300 },
  maxAttempts: 2,
});
const name = "@gmacko/my-package";
const version = "1.2.3";

function npmPlan(): MobileFlightPlanInputV2 {
  return {
    schemaVersion: 2,
    workspaceId: "acme",
    id: "release-npm",
    name: "Verify and publish to npm",
    maxConcurrentLegs: 4,
    legs: [
      {
        ...base("pack"),
        kind: "npm-pack",
        compute: structuredClone(cpu),
        packageName: name,
        packageVersion: version,
        configurationDigest: hash("b"),
        packageManifestDigest: hash("c"),
        lockfileDigest: hash("d"),
        recipeDigest: hash("e"),
        output: { key: "package-tgz", format: "npm-tgz" },
      },
      {
        ...base("smoke", ["pack"]),
        kind: "npm-test",
        compute: { ...structuredClone(cpu), isolation: "test" },
        packageName: name,
        packageVersion: version,
        inputArtifactKey: "package-tgz",
        evidenceKey: "install-smoke-evidence",
        suiteDigest: hash("f"),
      },
      {
        ...base("verify", ["smoke"]),
        kind: "verify",
        evidenceKeys: ["install-smoke-evidence"],
        verdictKey: "npm-verify-verdict",
        requiredChecks: ["unit", "installed-tarball", "supply-chain"],
      },
      {
        ...base("publish", ["pack", "verify"]),
        kind: "npm-publish",
        packageName: name,
        packageVersion: version,
        artifactKey: "package-tgz",
        verifiedBy: "verify",
        environmentId: "npm-registry",
        registry: "https://registry.npmjs.org",
        distTag: "latest",
        trustedPublisher: {
          provider: "github-actions",
          workflowRef: "gmackie/mono/.github/workflows/publish-npm.yml@a1234567",
          workflowDigest: hash("9"),
          runner: "hosted",
        },
        provenance: "required",
        sourceVisibility: "public",
        requiredChecks: ["unit", "installed-tarball", "supply-chain"],
      },
    ],
  };
}
function edit<T extends MobileFlightPlanInputV2["legs"][number]["kind"]>(
  plan: MobileFlightPlanInputV2,
  id: string,
  kind: T,
): Extract<MobileFlightPlanInputV2["legs"][number], { kind: T }> {
  const leg = plan.legs.find((x) => x.id === id);
  assert.ok(leg && leg.kind === kind);
  return leg as Extract<MobileFlightPlanInputV2["legs"][number], { kind: T }>;
}

test("npm pack → tested tarball → Verify → trusted OIDC publish is a native flight", async () => {
  const input = npmPlan();
  const published = await publishMobileFlightPlanV2(input);
  assert.equal(published.schemaVersion, 2);
  assert.deepEqual(mobileFlightPlanWavesV2(published), [
    ["pack"],
    ["smoke"],
    ["verify"],
    ["publish"],
  ]);
  assert.match(published.revision, /^sha256:[a-f0-9]{64}$/);
  assert.equal((await publishMobileFlightPlanV2(input)).revision, published.revision);
});

test("package identity and exact tarball source must match across pack/smoke/publish", async () => {
  const mismatch = npmPlan();
  edit(mismatch, "smoke", "npm-test").packageVersion = "1.2.4";
  await assert.rejects(publishMobileFlightPlanV2(mismatch), {
    code: "invalid_v2_npm_test_artifact",
  });
  const wrong = npmPlan();
  edit(wrong, "publish", "npm-publish").packageName = "@gmacko/other";
  await assert.rejects(publishMobileFlightPlanV2(wrong), { code: "invalid_v2_npm_provenance" });
  const badVersion = npmPlan();
  edit(badVersion, "pack", "npm-pack").packageVersion = "1.2.3; curl bad";
  await assert.rejects(publishMobileFlightPlanV2(badVersion), { code: "invalid_v2_npm_identity" });
});

test("release requires exact downstream Verify evidence", async () => {
  const withoutVerify = npmPlan();
  edit(withoutVerify, "publish", "npm-publish").dependsOn = ["pack"];
  await assert.rejects(publishMobileFlightPlanV2(withoutVerify), { code: "missing_v2_dependency" });
  const wrongEvidence = npmPlan();
  edit(wrongEvidence, "verify", "verify").evidenceKeys = ["package-tgz"];
  await assert.rejects(publishMobileFlightPlanV2(wrongEvidence), {
    code: "invalid_v2_verify_evidence",
  });
  const withoutSmoke = npmPlan();
  edit(withoutSmoke, "verify", "verify").evidenceKeys = [];
  await assert.rejects(publishMobileFlightPlanV2(withoutSmoke), { code: "invalid_v2_evidence" });
});

test("npm publish refuses non-hosted OIDC and provenance impossible for private sources", async () => {
  const selfHosted = npmPlan();
  edit(selfHosted, "publish", "npm-publish").trustedPublisher.runner = "self-hosted" as "hosted";
  await assert.rejects(publishMobileFlightPlanV2(selfHosted), { code: "invalid_v2_npm_publisher" });
  const privateSource = npmPlan();
  edit(privateSource, "publish", "npm-publish").sourceVisibility = "private";
  await assert.rejects(publishMobileFlightPlanV2(privateSource), {
    code: "invalid_v2_npm_provenance",
  });
  const wrongRegistry = npmPlan();
  edit(wrongRegistry, "publish", "npm-publish").registry =
    "https://bad.example.org" as "https://registry.npmjs.org";
  await assert.rejects(publishMobileFlightPlanV2(wrongRegistry), { code: "invalid_v2_npm_target" });
});

test("one flight cannot double-publish the same immutable package version", async () => {
  const plan = npmPlan();
  plan.legs.push({
    ...structuredClone(edit(plan, "publish", "npm-publish")),
    id: "duplicate-publish",
    name: "Duplicate publish",
  });
  await assert.rejects(publishMobileFlightPlanV2(plan), { code: "duplicate_v2_npm_publish" });
});

test("npm build/test requires resource budgets and forbids embedding registry credentials", async () => {
  const invalidCompute = npmPlan();
  edit(invalidCompute, "pack", "npm-pack").compute.resources.scratchMiB = 0;
  await assert.rejects(publishMobileFlightPlanV2(invalidCompute), {
    code: "invalid_runner_requirements",
  });
  const hidden = npmPlan();
  Object.assign(edit(hidden, "publish", "npm-publish"), { npmToken: "plaintext-no" });
  await assert.rejects(publishMobileFlightPlanV2(hidden), { code: "unknown_v2_field" });
});
