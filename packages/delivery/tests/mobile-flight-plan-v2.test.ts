import assert from "node:assert/strict";
import test from "node:test";
import type { FlightLegBaseV2, MobileFlightPlanInputV2 } from "../src/mobile-flight-plan-v2.ts";
import {
  mobileFlightPlanWavesV2,
  publishMobileFlightPlanV2,
} from "../src/mobile-flight-plan-v2.ts";
import type { RunnerRequirements } from "../src/runner-fleet.ts";

const h = (letter: string) => `sha256:${letter.repeat(64)}`;
const base = (id: string, dependsOn: string[] = []): FlightLegBaseV2 => ({
  id,
  name: id,
  dependsOn,
  adapter: { id: "runway-mobile-executor", revision: "r1" },
  requiredChecks: [],
  clearance: { mode: "auto", requiredApprovals: 0, policyRevision: h("f"), maxAgeSeconds: 120 },
  maxAttempts: 2,
});
const variant = "example-release";
const bundle = "com.example.release";
const iosBuild: RunnerRequirements = {
  os: "macos",
  arch: "arm64",
  pool: "native",
  capabilities: ["xcode-26"],
  resources: { cpuMillicores: 4000, memoryMiB: 8192, scratchMiB: 24000 },
  isolation: "build",
};
const androidBuild: RunnerRequirements = {
  os: "linux",
  arch: "x64",
  pool: "native",
  capabilities: ["android-sdk"],
  resources: { cpuMillicores: 4000, memoryMiB: 4096, scratchMiB: 12000 },
  isolation: "build",
};
const iosMaestro: RunnerRequirements = {
  ...iosBuild,
  capabilities: ["ios-simulator", "maestro"],
  isolation: "test",
};
const androidMaestro: RunnerRequirements = {
  ...androidBuild,
  capabilities: ["android-emulator", "maestro"],
  isolation: "test",
};
const iosSign: RunnerRequirements = {
  ...iosBuild,
  capabilities: ["signing-isolated"],
  resources: { cpuMillicores: 1000, memoryMiB: 1024, scratchMiB: 3000 },
  isolation: "sign",
};
const androidSign: RunnerRequirements = {
  ...androidBuild,
  capabilities: ["signing-isolated"],
  resources: { cpuMillicores: 1000, memoryMiB: 1024, scratchMiB: 3000 },
  isolation: "sign",
};
const ios = h("a");
const android = h("b");

function mobilePlan(): MobileFlightPlanInputV2 {
  return {
    schemaVersion: 2,
    workspaceId: "acme",
    id: "two-mobile-platforms",
    name: "Example iOS and Android flight",
    maxConcurrentLegs: 4,
    legs: [
      {
        ...base("ios-simulator"),
        kind: "build",
        compute: structuredClone(iosBuild),
        platform: "ios",
        variantId: variant,
        applicationId: bundle,
        configurationDigest: ios,
        recipeDigest: h("1"),
        toolchainDigest: h("2"),
        output: { key: "ios-simulator-app", format: "ios-simulator" },
      },
      {
        ...base("ios-archive"),
        kind: "build",
        compute: structuredClone(iosBuild),
        platform: "ios",
        variantId: variant,
        applicationId: bundle,
        configurationDigest: ios,
        recipeDigest: h("3"),
        toolchainDigest: h("2"),
        output: { key: "ios-archive-artifact", format: "ios-archive" },
      },
      {
        ...base("android-emulator"),
        kind: "build",
        compute: structuredClone(androidBuild),
        platform: "android",
        variantId: variant,
        applicationId: bundle,
        configurationDigest: android,
        recipeDigest: h("4"),
        toolchainDigest: h("5"),
        output: { key: "android-emulator-apk", format: "android-emulator" },
      },
      {
        ...base("android-bundle"),
        kind: "build",
        compute: structuredClone(androidBuild),
        platform: "android",
        variantId: variant,
        applicationId: bundle,
        configurationDigest: android,
        recipeDigest: h("6"),
        toolchainDigest: h("5"),
        output: { key: "android-upload-aab", format: "android-bundle" },
      },
      {
        ...base("ios-maestro", ["ios-simulator"]),
        kind: "maestro",
        compute: structuredClone(iosMaestro),
        platform: "ios",
        variantId: variant,
        applicationId: bundle,
        inputArtifactKey: "ios-simulator-app",
        evidenceKey: "ios-maestro-results",
        suite: { path: ".maestro/ios", digest: h("7") },
        devices: [{ id: "ios-sim-1", kind: "simulator" }],
        shards: 1,
      },
      {
        ...base("android-maestro", ["android-emulator"]),
        kind: "maestro",
        compute: structuredClone(androidMaestro),
        platform: "android",
        variantId: variant,
        applicationId: bundle,
        inputArtifactKey: "android-emulator-apk",
        evidenceKey: "android-maestro-results",
        suite: { path: ".maestro/android", digest: h("8") },
        devices: [{ id: "android-emulator-1", kind: "emulator" }],
        shards: 1,
      },
      {
        ...base("ios-sign", ["ios-archive"]),
        kind: "sign",
        compute: structuredClone(iosSign),
        platform: "ios",
        variantId: variant,
        applicationId: bundle,
        inputArtifactKey: "ios-archive-artifact",
        signingIdentityRef: {
          workspaceId: "acme",
          authority: "runway",
          kind: "signing-identity",
          id: "ios-signing",
          revision: h("9"),
        },
        output: { key: "ios-signed-ipa", format: "ios-ipa" },
      },
      {
        ...base("android-sign", ["android-bundle"]),
        kind: "sign",
        compute: structuredClone(androidSign),
        platform: "android",
        variantId: variant,
        applicationId: bundle,
        inputArtifactKey: "android-upload-aab",
        signingIdentityRef: {
          workspaceId: "acme",
          authority: "runway",
          kind: "signing-identity",
          id: "android-signing",
          revision: h("9"),
        },
        output: { key: "android-signed-aab", format: "android-aab" },
      },
      {
        ...base("verify-maestro", ["ios-maestro", "android-maestro"]),
        kind: "verify",
        evidenceKeys: ["ios-maestro-results", "android-maestro-results"],
        verdictKey: "verified-mobile",
        requiredChecks: ["maestro-ios", "maestro-android"],
      },
      {
        ...base("ios-store", ["ios-sign", "verify-maestro"]),
        kind: "store",
        platform: "ios",
        variantId: variant,
        applicationId: bundle,
        artifactKey: "ios-signed-ipa",
        verifiedBy: "verify-maestro",
        environmentId: "ios-testflight-internal",
        destination: { provider: "app-store-connect", track: "internal" },
        requiredChecks: ["maestro-ios", "signed-artifact"],
      },
      {
        ...base("android-store", ["android-sign", "verify-maestro"]),
        kind: "store",
        platform: "android",
        variantId: variant,
        applicationId: bundle,
        artifactKey: "android-signed-aab",
        verifiedBy: "verify-maestro",
        environmentId: "android-play-internal",
        destination: { provider: "google-play", track: "internal" },
        requiredChecks: ["maestro-android", "signed-artifact"],
      },
    ],
  };
}

function getLeg<K extends MobileFlightPlanInputV2["legs"][number]["kind"]>(
  plan: MobileFlightPlanInputV2,
  id: string,
  kind: K,
): Extract<MobileFlightPlanInputV2["legs"][number], { kind: K }> {
  const leg = plan.legs.find((entry) => entry.id === id);
  assert.ok(leg && leg.kind === kind);
  return leg as Extract<MobileFlightPlanInputV2["legs"][number], { kind: K }>;
}

test("iOS and Android builds, Maestro CI, Verify, signing and store legs share one v2 DAG", async () => {
  const input = mobilePlan();
  const published = await publishMobileFlightPlanV2(input);
  assert.equal(published.schemaVersion, 2);
  assert.match(published.revision, /^sha256:[a-f0-9]{64}$/);
  const waves = mobileFlightPlanWavesV2(published);
  assert.deepEqual(waves[0], [
    "android-bundle",
    "android-emulator",
    "ios-archive",
    "ios-simulator",
  ]);
  assert.deepEqual(waves[1], ["android-maestro", "android-sign", "ios-maestro", "ios-sign"]);
  assert.deepEqual(waves[2], ["verify-maestro"]);
  assert.deepEqual(waves[3], ["android-store", "ios-store"]);
  assert.equal(input.legs[0]?.kind, "build");
  assert.equal(await publishMobileFlightPlanV2(input).then((p) => p.revision), published.revision);
});

test("rejects duplicate build output keys, duplicate legs and missing producers", async () => {
  const p = mobilePlan();
  getLeg(p, "android-emulator", "build").output.key = "ios-simulator-app";
  await assert.rejects(publishMobileFlightPlanV2(p), { code: "duplicate_v2_output" });
  const dup = mobilePlan();
  dup.legs.push(dup.legs[0]!);
  await assert.rejects(publishMobileFlightPlanV2(dup), { code: "duplicate_v2_leg" });
  const missing = mobilePlan();
  getLeg(missing, "ios-maestro", "maestro").inputArtifactKey = "ghost";
  await assert.rejects(publishMobileFlightPlanV2(missing), { code: "invalid_v2_test_artifact" });
});

test("Maestro must run the correct platform binary with matching app identity", async () => {
  const p = mobilePlan();
  getLeg(p, "ios-maestro", "maestro").inputArtifactKey = "ios-archive-artifact";
  await assert.rejects(publishMobileFlightPlanV2(p), { code: "invalid_v2_test_artifact" });
  const mismatch = mobilePlan();
  getLeg(mismatch, "android-maestro", "maestro").applicationId = "com.wrong.app";
  await assert.rejects(publishMobileFlightPlanV2(mismatch), { code: "invalid_v2_test_artifact" });
  const device = mobilePlan();
  getLeg(device, "ios-maestro", "maestro").devices = [{ id: "phone", kind: "physical" }];
  await assert.rejects(publishMobileFlightPlanV2(device), { code: "invalid_v2_maestro_device" });
});

test("requires exact artifact dependency and rejects cycles", async () => {
  const missing = mobilePlan();
  getLeg(missing, "ios-maestro", "maestro").dependsOn = [];
  await assert.rejects(publishMobileFlightPlanV2(missing), { code: "missing_v2_dependency" });
  const cycle = mobilePlan();
  getLeg(cycle, "ios-simulator", "build").dependsOn = ["ios-maestro"];
  await assert.rejects(publishMobileFlightPlanV2(cycle), { code: "cyclic_v2_plan" });
});

test("store release requires a verified same-variant, same-config Maestro result", async () => {
  const unverified = mobilePlan();
  getLeg(unverified, "ios-store", "store").dependsOn = ["ios-sign"];
  await assert.rejects(publishMobileFlightPlanV2(unverified), { code: "missing_v2_dependency" });
  const config = mobilePlan();
  getLeg(config, "ios-archive", "build").configurationDigest = h("d");
  await assert.rejects(publishMobileFlightPlanV2(config), { code: "missing_v2_release_test_gate" });
  const evidence = mobilePlan();
  getLeg(evidence, "verify-maestro", "verify").evidenceKeys = ["android-maestro-results"];
  await assert.rejects(publishMobileFlightPlanV2(evidence), {
    code: "missing_v2_release_test_gate",
  });
});

test("signing must use the native distribution build and only reference signing identity", async () => {
  const p = mobilePlan();
  getLeg(p, "ios-sign", "sign").inputArtifactKey = "ios-simulator-app";
  await assert.rejects(publishMobileFlightPlanV2(p), { code: "invalid_v2_sign_artifact" });
  const secret = mobilePlan();
  const sign = getLeg(secret, "ios-sign", "sign");
  Object.assign(sign.signingIdentityRef, { privateKey: "never-serialize-me" });
  await assert.rejects(publishMobileFlightPlanV2(secret), { code: "unknown_v2_field" });
  const provider = mobilePlan();
  getLeg(provider, "android-store", "store").destination.provider =
    "app-store-connect" as "google-play";
  await assert.rejects(publishMobileFlightPlanV2(provider), { code: "invalid_v2_store_target" });
});

test("invalid flow paths, device shards, injected credential fields and unknown schema versions fail closed", async () => {
  const traversing = mobilePlan();
  getLeg(traversing, "ios-maestro", "maestro").suite.path = "../secrets";
  await assert.rejects(publishMobileFlightPlanV2(traversing), { code: "invalid_v2_maestro_suite" });
  const shards = mobilePlan();
  getLeg(shards, "ios-maestro", "maestro").shards = 2;
  await assert.rejects(publishMobileFlightPlanV2(shards), { code: "invalid_v2_maestro_devices" });
  const credentials = mobilePlan();
  Object.assign(getLeg(credentials, "ios-sign", "sign"), { plaintextP12: "not-allowed" });
  await assert.rejects(publishMobileFlightPlanV2(credentials), { code: "unknown_v2_field" });
  const version = mobilePlan();
  (version as unknown as { schemaVersion: number }).schemaVersion = 1;
  await assert.rejects(publishMobileFlightPlanV2(version), { code: "invalid_v2_version" });
});

test("store targets are single-writer and signing refs cannot point at arbitrary authorities", async () => {
  const colliding = mobilePlan();
  const store = getLeg(colliding, "ios-store", "store");
  colliding.legs.push({
    ...structuredClone(store),
    id: "ios-store-duplicate",
    name: "Duplicate release",
  });
  await assert.rejects(publishMobileFlightPlanV2(colliding), { code: "duplicate_v2_store_target" });

  const signer = mobilePlan();
  getLeg(signer, "ios-sign", "sign").signingIdentityRef.authority = "untrusted";
  await assert.rejects(publishMobileFlightPlanV2(signer), { code: "invalid_v2_signing_ref" });
});

test("native Flight Plan v2 requires explicit OS/CPU/RAM/disk and toolchain admission", async () => {
  const macRequired = mobilePlan();
  getLeg(macRequired, "ios-simulator", "build").compute.os = "linux";
  await assert.rejects(publishMobileFlightPlanV2(macRequired), { code: "ios_requires_macos" });

  const cpuRequired = mobilePlan();
  getLeg(cpuRequired, "android-emulator", "build").compute.resources.cpuMillicores = 0;
  await assert.rejects(publishMobileFlightPlanV2(cpuRequired), {
    code: "invalid_runner_requirements",
  });

  const diskRequired = mobilePlan();
  getLeg(diskRequired, "ios-maestro", "maestro").compute.resources.scratchMiB = 0;
  await assert.rejects(publishMobileFlightPlanV2(diskRequired), {
    code: "invalid_runner_requirements",
  });

  const signingRequired = mobilePlan();
  getLeg(signingRequired, "ios-sign", "sign").compute.isolation = "build";
  await assert.rejects(publishMobileFlightPlanV2(signingRequired), {
    code: "invalid_v2_compute_isolation",
  });

  const noAgent = mobilePlan();
  getLeg(noAgent, "android-maestro", "maestro").compute.capabilities = ["android-emulator"];
  await assert.rejects(publishMobileFlightPlanV2(noAgent), {
    code: "missing_maestro_device_capability",
  });

  const unknownField = mobilePlan();
  Object.assign(getLeg(unknownField, "ios-simulator", "build").compute, { rootKey: "not-allowed" });
  await assert.rejects(publishMobileFlightPlanV2(unknownField), { code: "unknown_v2_field" });
});
