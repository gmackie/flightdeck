import assert from "node:assert/strict";
import test from "node:test";
import type { MobileFlightPlanInputV2 } from "../src/mobile-flight-plan-v2.ts";
import {
  mobileFlightPlanWavesV2,
  publishRunwayFlightPlanV2,
} from "../src/mobile-flight-plan-v2.ts";
import type {
  RegistryArtifactFormat,
  RegistryFamily,
  RegistryProvider,
  RegistryPublishingAuthV2,
} from "../src/registry-flight-v2.ts";

const h = (c: string) => "sha256:" + c.repeat(64);
const ref = (kind: string, id: string) => ({
  workspaceId: "acme",
  authority: "runway",
  kind,
  id,
  revision: h("c"),
});
const base = (id: string, dependsOn: string[] = []) => ({
  id,
  name: id,
  dependsOn,
  adapter: { id: "registry-executor", revision: h("a") },
  requiredChecks: [],
  clearance: {
    mode: "auto" as const,
    requiredApprovals: 0,
    policyRevision: h("b"),
    maxAgeSeconds: 300,
  },
  maxAttempts: 2,
});
const toolchains: Record<RegistryFamily, string> = {
  oci: "oci-builder",
  helm: "helm",
  python: "python",
  cargo: "cargo",
  maven: "maven",
  nuget: "dotnet",
  rubygems: "ruby",
  "npm-compatible": "npm",
  upm: "npm",
};
type Case = {
  family: RegistryFamily;
  provider: RegistryProvider;
  formats: RegistryArtifactFormat[];
  tag?: string;
  authentication?: RegistryPublishingAuthV2;
};
const cases: Case[] = [
  {
    family: "oci",
    provider: "ghcr",
    formats: ["oci-index"],
    tag: "v1.2.3",
    authentication: {
      mode: "federated",
      issuer: "github-actions",
      identityRef: ref("registry-identity", "github-release"),
    },
  },
  {
    family: "helm",
    provider: "ecr",
    formats: ["helm-chart"],
    tag: "v1.2.3",
    authentication: {
      mode: "federated",
      issuer: "aws",
      identityRef: ref("registry-identity", "aws-release"),
    },
  },
  {
    family: "python",
    provider: "pypi",
    formats: ["python-wheel", "python-sdist"],
    authentication: {
      mode: "oidc",
      issuer: "github-actions",
      workflowRef: "org/repo/.github/workflows/release.yml",
      workflowDigest: h("d"),
      runner: "hosted",
    },
  },
  { family: "cargo", provider: "crates-io", formats: ["cargo-crate"] },
  { family: "maven", provider: "maven-central", formats: ["maven-bundle"] },
  {
    family: "nuget",
    provider: "nuget-org",
    formats: ["nuget-nupkg", "nuget-symbols"],
    authentication: {
      mode: "oidc",
      issuer: "github-actions",
      workflowRef: "org/repo/.github/workflows/release.yml",
      workflowDigest: h("e"),
      runner: "hosted",
    },
  },
  { family: "rubygems", provider: "rubygems-org", formats: ["rubygems-gem"] },
  {
    family: "npm-compatible",
    provider: "github-npm",
    formats: ["npm-tgz"],
    tag: "latest",
    authentication: {
      mode: "federated",
      issuer: "github-actions",
      identityRef: ref("registry-identity", "gh-packages"),
    },
  },
  { family: "upm", provider: "private-upm", formats: ["upm-tgz"] },
];

function buildPlan(input: Case): MobileFlightPlanInputV2 {
  const { family, provider, formats, tag, authentication } = input;
  const packageName = family === "maven" ? "io.gmac:example" : "examplelib";
  const packageVersion = "1.2.3";
  const artifacts = formats.map((format, i) => ({ key: "artifact-" + i, format }));
  const compute = (isolation: "build" | "test") => ({
    os: "linux" as const,
    arch: "x64" as const,
    pool: "native",
    capabilities: [toolchains[family]],
    resources: { cpuMillicores: 2000, memoryMiB: 4096, scratchMiB: 12000 },
    isolation,
  });
  return {
    schemaVersion: 2,
    workspaceId: "acme",
    id: "registry-release",
    name: "Release to " + provider,
    maxConcurrentLegs: 4,
    legs: [
      {
        ...base("pack"),
        kind: "registry-pack",
        compute: compute("build"),
        family,
        packageName,
        packageVersion,
        sourceTreeDigest: h("f"),
        configurationDigest: h("1"),
        recipeDigest: h("2"),
        outputs: artifacts,
      },
      {
        ...base("test", ["pack"]),
        kind: "registry-test",
        compute: compute("test"),
        family,
        packageName,
        packageVersion,
        artifactKeys: artifacts.map((x) => x.key),
        suiteDigest: h("3"),
        evidenceKey: "complete-test",
      },
      {
        ...base("verify", ["test"]),
        kind: "verify",
        requiredChecks: ["unit", "installed-artifacts", "supply-chain"],
        evidenceKeys: ["complete-test"],
        verdictKey: "verified",
      },
      {
        ...base("publish", ["pack", "verify"]),
        kind: "registry-publish",
        destination: {
          family,
          provider,
          connectionRef: ref("registry-connection", "verified-registry"),
          repository: "team-release",
          packageName,
          packageVersion,
          visibility: "public",
          ...(tag ? { tag, tagPrecondition: { mode: "absent" as const } } : {}),
        },
        authentication: authentication
          ? structuredClone(authentication)
          : {
              mode: "broker" as const,
              credentialRef: ref("registry-credential", "registry-broker"),
              grantTtlSeconds: 120,
            },
        artifactKeys: artifacts.map((x) => x.key),
        verifiedBy: "verify",
        environmentId: "registry-prod",
        requiredChecks: ["unit", "installed-artifacts", "supply-chain"],
      },
    ],
  };
}
const publish = (plan: MobileFlightPlanInputV2) => publishRunwayFlightPlanV2(plan);
function leg<K extends MobileFlightPlanInputV2["legs"][number]["kind"]>(
  plan: MobileFlightPlanInputV2,
  id: string,
  kind: K,
): Extract<MobileFlightPlanInputV2["legs"][number], { kind: K }> {
  const found = plan.legs.find((entry) => entry.id === id);
  assert.ok(found && found.kind === kind);
  return found as Extract<MobileFlightPlanInputV2["legs"][number], { kind: K }>;
}
test("all nine registry families validate as first-class pack/test/Verify/publish DAGs", async () => {
  for (const row of cases) {
    const input = buildPlan(row);
    const value = await publish(input);
    assert.deepEqual(
      mobileFlightPlanWavesV2(value),
      [["pack"], ["test"], ["verify"], ["publish"]],
      row.family,
    );
    assert.equal(value.revision, (await publish(input)).revision);
  }
});
test("private registry targets reuse the same governed release path", async () => {
  const variants: Case[] = [
    { family: "oci", provider: "harbor", formats: ["oci-image"] },
    { family: "oci", provider: "private-oci", formats: ["oci-index"], tag: "stable" },
    { family: "python", provider: "private-python", formats: ["python-wheel"] },
    { family: "cargo", provider: "private-cargo", formats: ["cargo-crate"] },
    { family: "maven", provider: "private-maven", formats: ["maven-bundle"] },
    { family: "nuget", provider: "azure-artifacts", formats: ["nuget-nupkg"] },
    { family: "rubygems", provider: "private-rubygems", formats: ["rubygems-gem"] },
    { family: "npm-compatible", provider: "private-npm", formats: ["npm-tgz"] },
  ];
  for (const item of variants) assert.match((await publish(buildPlan(item))).revision, /^sha256:/);
});
test("provider mismatch, wrong formats and missing artifacts are rejected", async () => {
  const mismatched = buildPlan(cases[2]!);
  leg(mismatched, "publish", "registry-publish").destination.provider = "ecr";
  await assert.rejects(publish(mismatched), { code: "registry_provider_mismatch" });
  const wrongFormat = buildPlan(cases[1]!);
  leg(wrongFormat, "pack", "registry-pack").outputs[0]!.format = "python-wheel";
  await assert.rejects(publish(wrongFormat), { code: "invalid_registry_outputs" });
  const missing = buildPlan(cases[2]!);
  leg(missing, "test", "registry-test").artifactKeys.pop();
  await assert.rejects(publish(missing), { code: "registry_test_artifact_mismatch" });
});
test("Verify must test the complete exact package set before publishing", async () => {
  const bypass = buildPlan(cases[2]!);
  leg(bypass, "publish", "registry-publish").dependsOn = ["pack"];
  await assert.rejects(publish(bypass), { code: "missing_v2_dependency" });
  const wrongEvidence = buildPlan(cases[2]!);
  leg(wrongEvidence, "verify", "verify").evidenceKeys = ["artifact-0"];
  await assert.rejects(publish(wrongEvidence), { code: "invalid_v2_verify_evidence" });
  const incomplete = buildPlan(cases[2]!);
  leg(incomplete, "publish", "registry-publish").artifactKeys.pop();
  await assert.rejects(publish(incomplete), { code: "registry_release_provenance_mismatch" });
});
test("unknown credential keys, arbitrary URLs and wrong connection authorities fail closed", async () => {
  const url = buildPlan(cases[0]!);
  leg(url, "publish", "registry-publish").destination.repository = "https://evil.example/upload";
  await assert.rejects(publish(url), { code: "invalid_registry_destination" });
  const extra = buildPlan(cases[0]!);
  Object.assign(leg(extra, "publish", "registry-publish").authentication, { token: "plaintext" });
  await assert.rejects(publish(extra), { code: "unknown_registry_field" });
  const authority = buildPlan(cases[0]!);
  leg(authority, "publish", "registry-publish").destination.connectionRef.authority = "external";
  await assert.rejects(publish(authority), { code: "invalid_registry_reference" });
});
test("mutable tags require exact prior-state preconditions and one writer", async () => {
  const noPrecondition = buildPlan(cases[0]!);
  delete leg(noPrecondition, "publish", "registry-publish").destination.tagPrecondition;
  await assert.rejects(publish(noPrecondition), { code: "invalid_registry_tag" });
  const previous = buildPlan(cases[0]!);
  leg(previous, "publish", "registry-publish").destination.tagPrecondition = {
    mode: "digest",
    expectedDigest: h("4"),
  };
  assert.match((await publish(previous)).revision, /^sha256:/);
  const duplicate = buildPlan(cases[0]!);
  duplicate.legs.push({
    ...structuredClone(leg(duplicate, "publish", "registry-publish")),
    id: "publish-2",
    name: "Duplicate",
  });
  await assert.rejects(publish(duplicate), { code: "duplicate_registry_writer" });
});
test("OIDC and cloud federation are checked against provider support", async () => {
  const cargo = buildPlan(cases[3]!);
  leg(cargo, "publish", "registry-publish").authentication = {
    mode: "oidc",
    issuer: "github-actions",
    workflowRef: "org/repo/release.yml",
    workflowDigest: h("1"),
    runner: "hosted",
  };
  await assert.rejects(publish(cargo), { code: "unsupported_registry_oidc" });
  const pypi = buildPlan(cases[2]!);
  const oidc = leg(pypi, "publish", "registry-publish").authentication;
  assert.equal(oidc.mode, "oidc");
  if (oidc.mode === "oidc") oidc.runner = "self-hosted" as "hosted";
  await assert.rejects(publish(pypi), { code: "unsupported_registry_oidc" });
  const mismatch = buildPlan(cases[0]!);
  leg(mismatch, "publish", "registry-publish").authentication = {
    mode: "federated",
    issuer: "aws",
    identityRef: ref("registry-identity", "wrong-cloud"),
  };
  await assert.rejects(publish(mismatch), { code: "unsupported_registry_federation" });
});
test("native compute budgets, missing toolchains and symbol-only packages fail closed", async () => {
  const tooSmall = buildPlan(cases[4]!);
  leg(tooSmall, "pack", "registry-pack").compute.resources.scratchMiB = 0;
  await assert.rejects(publish(tooSmall), { code: "invalid_runner_requirements" });
  const wrong = buildPlan(cases[4]!);
  leg(wrong, "test", "registry-test").compute.capabilities = ["cargo"];
  await assert.rejects(publish(wrong), { code: "invalid_registry_compute" });
  const symbols = buildPlan(cases[5]!);
  leg(symbols, "pack", "registry-pack").outputs = [{ key: "symbols", format: "nuget-symbols" }];
  await assert.rejects(publish(symbols), { code: "invalid_registry_outputs" });
});
