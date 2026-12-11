import { requireCondition as ensure } from "./errors.ts";
import { digest } from "./hash.ts";
import { validateReference, validDigest, validId } from "./plan.ts";
import type { RegistryFlightLegV2 } from "./registry-flight-v2.ts";
import {
  registryLegFields,
  registryWriterKey,
  validateRegistryDependencies,
  validateRegistryLeg,
} from "./registry-flight-v2.ts";
import type { RunnerRequirements } from "./runner-fleet.ts";
import { validateRunnerRequirements } from "./runner-fleet.ts";
import type { ObjectRef } from "./types.ts";

/**
 * Proposed v2 Flight Plan contract. This is a pure planner/validator only:
 * the v1 REST/MCP API, clearance, persistence and executor do NOT accept v2.
 * Keep it inert until a distinct v2 execution authority is qualified.
 */
export type MobilePlatformV2 = "ios" | "android";
export type MobileArtifactFormatV2 =
  | "ios-simulator"
  | "ios-archive"
  | "ios-ipa"
  | "android-emulator"
  | "android-bundle"
  | "android-aab";

export type FlightLegBaseV2 = {
  id: string;
  name: string;
  dependsOn: string[];
  adapter: { id: string; revision: string };
  requiredChecks: string[];
  clearance: {
    mode: "auto" | "manual";
    requiredApprovals: number;
    policyRevision: string;
    maxAgeSeconds: number;
  };
  maxAttempts: number;
};

export type FlightBuildLegV2 = FlightLegBaseV2 & {
  kind: "build";
  compute: RunnerRequirements;
  platform: MobilePlatformV2;
  variantId: string;
  applicationId: string;
  configurationDigest: string;
  recipeDigest: string;
  toolchainDigest: string;
  output: { key: string; format: MobileArtifactFormatV2 };
};

export type FlightMaestroLegV2 = FlightLegBaseV2 & {
  kind: "maestro";
  compute: RunnerRequirements;
  platform: MobilePlatformV2;
  variantId: string;
  inputArtifactKey: string;
  evidenceKey: string;
  applicationId: string;
  suite: { path: string; digest: string };
  devices: { id: string; kind: "simulator" | "emulator" | "physical" }[];
  shards: number;
};

export type FlightSignLegV2 = FlightLegBaseV2 & {
  kind: "sign";
  compute: RunnerRequirements;
  platform: MobilePlatformV2;
  variantId: string;
  applicationId: string;
  inputArtifactKey: string;
  signingIdentityRef: ObjectRef;
  output: { key: string; format: "ios-ipa" | "android-aab" };
};

export type FlightVerifyLegV2 = FlightLegBaseV2 & {
  kind: "verify";
  evidenceKeys: string[];
  verdictKey: string;
};

export type FlightStoreLegV2 = FlightLegBaseV2 & {
  kind: "store";
  platform: MobilePlatformV2;
  variantId: string;
  applicationId: string;
  artifactKey: string;
  verifiedBy: string;
  environmentId: string;
  destination: {
    provider: "app-store-connect" | "google-play";
    track: "internal" | "beta" | "production";
  };
};

/**
 * npm distribution is also a Flight Plan destination. Pack/test are ordinary
 * compute legs; the final publish runs only in the pinned trusted OIDC workflow.
 * Never execute npm publish with an untrusted self-hosted build token.
 */
export type FlightNpmPackLegV2 = FlightLegBaseV2 & {
  kind: "npm-pack";
  compute: RunnerRequirements;
  packageName: string;
  packageVersion: string;
  configurationDigest: string;
  packageManifestDigest: string;
  lockfileDigest: string;
  recipeDigest: string;
  output: { key: string; format: "npm-tgz" };
};

export type FlightNpmTestLegV2 = FlightLegBaseV2 & {
  kind: "npm-test";
  compute: RunnerRequirements;
  packageName: string;
  packageVersion: string;
  inputArtifactKey: string;
  suiteDigest: string;
  evidenceKey: string;
};

export type FlightNpmPublishLegV2 = FlightLegBaseV2 & {
  kind: "npm-publish";
  packageName: string;
  packageVersion: string;
  artifactKey: string;
  verifiedBy: string;
  environmentId: string;
  registry: "https://registry.npmjs.org";
  distTag: string;
  trustedPublisher: {
    provider: "github-actions" | "gitlab-ci";
    workflowRef: string;
    workflowDigest: string;
    runner: "hosted";
  };
  provenance: "required" | "optional";
  sourceVisibility: "public" | "private";
};

export type FlightLegV2 =
  | FlightBuildLegV2
  | FlightMaestroLegV2
  | FlightSignLegV2
  | FlightVerifyLegV2
  | FlightStoreLegV2
  | FlightNpmPackLegV2
  | FlightNpmTestLegV2
  | FlightNpmPublishLegV2
  | RegistryFlightLegV2;

export type MobileFlightPlanInputV2 = {
  schemaVersion: 2;
  workspaceId: string;
  id: string;
  name: string;
  maxConcurrentLegs: number;
  legs: FlightLegV2[];
};

export type MobileFlightPlanV2 = MobileFlightPlanInputV2 & { revision: string };
/** Generic release naming; retain the older mobile name for existing callers. */
export type RunwayFlightPlanInputV2 = MobileFlightPlanInputV2;
export type RunwayFlightPlanV2 = MobileFlightPlanV2;

function keysOnly(value: object, names: string[]): void {
  const allowed = new Set(names);
  ensure(
    Object.keys(value).every((key) => allowed.has(key)),
    "unknown_v2_field",
    "Unexpected field in a v2 Flight Plan; never embed credentials or mutable execution state.",
    400,
  );
}
function ensureText(value: unknown, label: string, max = 256): asserts value is string {
  ensure(validId(value) && value.length <= max, "invalid_v2_identifier", label, 400);
}
function ensureDigest(value: unknown, label: string): void {
  ensure(validDigest(value), "invalid_v2_digest", label, 400);
}
function ensureLegBase(leg: FlightLegV2): void {
  ensureText(leg.id, "Invalid v2 leg identifier.");
  ensure(
    typeof leg.name === "string" && leg.name.trim().length > 0 && leg.name.length <= 160,
    "invalid_v2_name",
    "Each leg needs a bounded name.",
    400,
  );
  ensure(
    Array.isArray(leg.dependsOn) &&
      leg.dependsOn.length <= 64 &&
      leg.dependsOn.every((dep) => validId(dep)) &&
      new Set(leg.dependsOn).size === leg.dependsOn.length,
    "invalid_v2_dependencies",
    "A leg requires distinct, bounded dependency identifiers.",
    400,
  );
  ensure(
    leg.adapter &&
      validId(leg.adapter.id) &&
      validId(leg.adapter.revision) &&
      Object.keys(leg.adapter).length === 2,
    "invalid_v2_adapter",
    "Every leg must pin a trusted adapter ID and immutable revision.",
    400,
  );
  ensure(
    Number.isInteger(leg.maxAttempts) && leg.maxAttempts >= 1 && leg.maxAttempts <= 10,
    "invalid_v2_attempt_limit",
    "A v2 leg supports between one and ten attempts.",
    400,
  );
  ensure(
    Array.isArray(leg.requiredChecks) &&
      leg.requiredChecks.length <= 32 &&
      leg.requiredChecks.every(validId) &&
      new Set(leg.requiredChecks).size === leg.requiredChecks.length,
    "invalid_v2_checks",
    "Check identifiers must be distinct and bounded.",
    400,
  );
  const p = leg.clearance;
  ensure(
    p &&
      (p.mode === "auto" || p.mode === "manual") &&
      Number.isInteger(p.requiredApprovals) &&
      p.requiredApprovals >= 0 &&
      p.requiredApprovals <= 5 &&
      Number.isInteger(p.maxAgeSeconds) &&
      p.maxAgeSeconds >= 10 &&
      p.maxAgeSeconds <= 86400 &&
      validDigest(p.policyRevision),
    "invalid_v2_clearance",
    "A leg needs an exact immutable clearance policy and bounded expiry.",
    400,
  );
  ensure(
    p.mode === "auto" ? p.requiredApprovals === 0 : p.requiredApprovals >= 1,
    "invalid_v2_clearance",
    "Manual clearance needs reviewers; automated clearance does not.",
    400,
  );
  keysOnly(p, ["mode", "requiredApprovals", "policyRevision", "maxAgeSeconds"]);
}
/** npm package/version naming is validated before a release can be planned. */
function ensureNpmIdentity(name: string, version: string): void {
  ensure(
    typeof name === "string" &&
      name.length <= 214 &&
      /^(@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|[a-z0-9][a-z0-9._-]*)$/.test(name) &&
      typeof version === "string" &&
      version.length <= 128 &&
      /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(
        version,
      ),
    "invalid_v2_npm_identity",
    "npm package name and semver must be explicit and pinned.",
    400,
  );
}

function platform(value: unknown): value is MobilePlatformV2 {
  return value === "ios" || value === "android";
}
function artifactForPlatform(format: MobileArtifactFormatV2, forPlatform: MobilePlatformV2) {
  return format.startsWith(forPlatform + "-");
}
function requireOutputKey(key: unknown, outputs: Map<string, FlightLegV2>, leg: FlightLegV2) {
  ensureText(key, "Invalid artifact or evidence key.");
  ensure(
    !outputs.has(key),
    "duplicate_v2_output",
    "Every artifact/evidence key needs one producer.",
    400,
  );
  outputs.set(key, leg);
}
function requireDependency(
  upstream: FlightLegV2,
  downstream: FlightLegV2,
  byId: Map<string, FlightLegV2>,
): void {
  const visited = new Set<string>();
  function hasAncestor(id: string): boolean {
    if (id === upstream.id) return true;
    if (visited.has(id)) return false;
    visited.add(id);
    return (byId.get(id)?.dependsOn ?? []).some(hasAncestor);
  }
  ensure(
    downstream.dependsOn.some(hasAncestor),
    "missing_v2_dependency",
    "A consumer must depend on the exact producing leg (directly or transitively).",
    400,
  );
}
function validateCompute(
  compute: RunnerRequirements,
  platform: MobilePlatformV2,
  kind: "build" | "maestro" | "sign",
): void {
  validateRunnerRequirements(compute);
  keysOnly(compute, ["os", "arch", "pool", "capabilities", "resources", "hostId", "isolation"]);
  keysOnly(compute.resources, ["cpuMillicores", "memoryMiB", "scratchMiB"]);
  ensure(
    compute.isolation === (kind === "maestro" ? "test" : kind),
    "invalid_v2_compute_isolation",
    "Compute isolation must match the native leg.",
    400,
  );
  if (platform === "ios")
    ensure(
      compute.os === "macos",
      "ios_requires_macos",
      "iOS native builds/tests/signing require a Mac runner.",
      400,
    );
  if (kind === "build")
    ensure(
      platform === "ios"
        ? compute.capabilities.some((value) => value.startsWith("xcode-"))
        : compute.capabilities.includes("android-sdk"),
      "missing_native_build_toolchain",
      "Native builds must pin an eligible OS toolchain capability.",
      400,
    );
  if (kind === "maestro")
    ensure(
      compute.capabilities.includes("maestro") &&
        (platform === "ios"
          ? compute.capabilities.includes("ios-simulator")
          : compute.capabilities.some(
              (value) => value === "android-emulator" || value === "android-device",
            )),
      "missing_maestro_device_capability",
      "Maestro requires a compatible device and runner CLI.",
      400,
    );
}

const base = [
  "id",
  "name",
  "kind",
  "dependsOn",
  "adapter",
  "requiredChecks",
  "clearance",
  "maxAttempts",
];
function acceptedFields(leg: FlightLegV2): string[] {
  switch (leg.kind) {
    case "build":
      return [
        ...base,
        "compute",
        "platform",
        "variantId",
        "applicationId",
        "configurationDigest",
        "recipeDigest",
        "toolchainDigest",
        "output",
      ];
    case "maestro":
      return [
        ...base,
        "compute",
        "platform",
        "variantId",
        "inputArtifactKey",
        "evidenceKey",
        "applicationId",
        "suite",
        "devices",
        "shards",
      ];
    case "sign":
      return [
        ...base,
        "compute",
        "platform",
        "variantId",
        "applicationId",
        "inputArtifactKey",
        "signingIdentityRef",
        "output",
      ];
    case "verify":
      return [...base, "evidenceKeys", "verdictKey"];
    case "npm-pack":
      return [
        ...base,
        "compute",
        "packageName",
        "packageVersion",
        "configurationDigest",
        "packageManifestDigest",
        "lockfileDigest",
        "recipeDigest",
        "output",
      ];
    case "npm-test":
      return [
        ...base,
        "compute",
        "packageName",
        "packageVersion",
        "inputArtifactKey",
        "suiteDigest",
        "evidenceKey",
      ];
    case "npm-publish":
      return [
        ...base,
        "packageName",
        "packageVersion",
        "artifactKey",
        "verifiedBy",
        "environmentId",
        "registry",
        "distTag",
        "trustedPublisher",
        "provenance",
        "sourceVisibility",
      ];
    case "registry-pack":
    case "registry-test":
    case "registry-publish":
      return [...base, ...registryLegFields(leg.kind)];
    case "store":
      return [
        ...base,
        "platform",
        "variantId",
        "applicationId",
        "artifactKey",
        "verifiedBy",
        "environmentId",
        "destination",
      ];
  }
}

/**
 * Validates a versioned DAG where each simulator/emulator build produces one
 * immutable artifact, Maestro consumes exactly that artifact and produces
 * evidence, Verify consumes evidence, and the store leg consumes an independently
 * signed artifact under that verification gate.
 *
 * This does not synthesize real receipts, run tests, or grant clearance.
 */
export async function publishMobileFlightPlanV2(
  input: MobileFlightPlanInputV2,
): Promise<MobileFlightPlanV2> {
  ensure(
    input && input.schemaVersion === 2,
    "invalid_v2_version",
    "Mobile Flight Plan v2 requires schemaVersion 2.",
    400,
  );
  keysOnly(input, ["schemaVersion", "workspaceId", "id", "name", "maxConcurrentLegs", "legs"]);
  ensureText(input.workspaceId, "Invalid workspace ID.");
  ensureText(input.id, "Invalid plan ID.");
  ensure(
    typeof input.name === "string" && input.name.trim().length > 0 && input.name.length <= 160,
    "invalid_v2_name",
    "Flight Plan v2 requires a name.",
    400,
  );
  ensure(
    Number.isInteger(input.maxConcurrentLegs) &&
      input.maxConcurrentLegs > 0 &&
      input.maxConcurrentLegs <= 16 &&
      Array.isArray(input.legs) &&
      input.legs.length > 0 &&
      input.legs.length <= 64,
    "invalid_v2_size",
    "A Flight Plan supports 1-64 legs and 1-16 concurrent legs.",
    400,
  );
  const byId = new Map<string, FlightLegV2>();
  const outputs = new Map<string, FlightLegV2>();
  const storeTargets = new Set<string>();
  const npmTargets = new Set<string>();
  const registryTargets = new Set<string>();
  for (const leg of input.legs) {
    ensure(leg && typeof leg === "object", "invalid_v2_leg", "Invalid leg.", 400);
    ensure(
      [
        "build",
        "maestro",
        "sign",
        "verify",
        "store",
        "npm-pack",
        "npm-test",
        "npm-publish",
        "registry-pack",
        "registry-test",
        "registry-publish",
      ].includes(leg.kind),
      "invalid_v2_leg",
      "Unsupported v2 mobile leg kind.",
      400,
    );
    keysOnly(leg, acceptedFields(leg));
    ensureLegBase(leg);
    ensure(!byId.has(leg.id), "duplicate_v2_leg", "Duplicate Flight Plan leg ID.", 400);
    byId.set(leg.id, leg);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function visit(id: string): void {
    ensure(!visiting.has(id), "cyclic_v2_plan", "A Flight Plan cannot contain a cycle.", 400);
    if (visited.has(id)) return;
    const leg = byId.get(id);
    ensure(leg, "missing_v2_leg", "Every dependency must name a defined leg.", 400);
    visiting.add(id);
    for (const dep of leg.dependsOn) visit(dep);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of byId.keys()) visit(id);

  for (const leg of input.legs) {
    if (leg.kind === "build") {
      ensure(
        platform(leg.platform),
        "invalid_v2_platform",
        "Build platform must be iOS or Android.",
        400,
      );
      validateCompute(leg.compute, leg.platform, "build");
      ensureText(leg.variantId, "Invalid Create variant ID.");
      ensureText(leg.applicationId, "Native build needs an exact platform application ID.");
      ensureDigest(leg.configurationDigest, "Build configuration must be pinned.");
      ensureDigest(leg.recipeDigest, "Build recipe must be pinned.");
      ensureDigest(leg.toolchainDigest, "Build toolchain must be pinned.");
      ensure(
        leg.output &&
          ["ios-simulator", "ios-archive", "android-emulator", "android-bundle"].includes(
            leg.output.format,
          ) &&
          artifactForPlatform(leg.output.format, leg.platform),
        "invalid_v2_build_output",
        "Build output must match a native platform and unsigned/simulator recipe.",
        400,
      );
      keysOnly(leg.output, ["key", "format"]);
      requireOutputKey(leg.output.key, outputs, leg);
    } else if (leg.kind === "maestro") {
      ensure(
        platform(leg.platform),
        "invalid_v2_platform",
        "Maestro platform must be iOS or Android.",
        400,
      );
      validateCompute(leg.compute, leg.platform, "maestro");
      ensureText(leg.variantId, "Invalid Create variant ID.");
      ensureText(leg.applicationId, "Maestro needs an exact native application ID.");
      ensureText(leg.inputArtifactKey, "Maestro needs a pinned simulator/emulator artifact key.");
      ensure(
        leg.suite &&
          typeof leg.suite.path === "string" &&
          leg.suite.path.length > 0 &&
          leg.suite.path.length <= 512 &&
          !leg.suite.path.startsWith("/") &&
          !leg.suite.path.startsWith("\\") &&
          !leg.suite.path.split(/[\\/]/).includes(".."),
        "invalid_v2_maestro_suite",
        "Maestro suite must use a bounded repository-relative path.",
        400,
      );
      keysOnly(leg.suite, ["path", "digest"]);
      ensureDigest(leg.suite.digest, "Maestro flows must be pinned by content digest.");
      ensure(
        Array.isArray(leg.devices) &&
          leg.devices.length > 0 &&
          leg.devices.length <= 16 &&
          Number.isInteger(leg.shards) &&
          leg.shards >= 1 &&
          leg.shards <= leg.devices.length,
        "invalid_v2_maestro_devices",
        "Maestro needs one or more devices and a bounded, feasible shard count.",
        400,
      );
      const deviceIds = new Set<string>();
      for (const device of leg.devices) {
        ensure(
          device &&
            validId(device.id) &&
            (leg.platform === "ios"
              ? device.kind === "simulator"
              : device.kind === "emulator" || device.kind === "physical") &&
            !deviceIds.has(device.id),
          "invalid_v2_maestro_device",
          "Maestro device IDs must be distinct and compatible with the platform.",
          400,
        );
        deviceIds.add(device.id);
        keysOnly(device, ["id", "kind"]);
      }
      requireOutputKey(leg.evidenceKey, outputs, leg);
    } else if (leg.kind === "sign") {
      ensure(
        platform(leg.platform),
        "invalid_v2_platform",
        "Sign platform must be iOS or Android.",
        400,
      );
      validateCompute(leg.compute, leg.platform, "sign");
      ensureText(leg.variantId, "Invalid Create variant ID.");
      ensureText(leg.applicationId, "Signing needs an exact platform application ID.");
      ensureText(leg.inputArtifactKey, "Sign must consume a pinned unsigned artifact key.");
      validateReference(leg.signingIdentityRef, input.workspaceId);
      keysOnly(leg.signingIdentityRef, ["workspaceId", "authority", "kind", "id", "revision"]);
      ensure(
        leg.signingIdentityRef.authority === "runway" &&
          leg.signingIdentityRef.kind === "signing-identity",
        "invalid_v2_signing_ref",
        "Signing may only use a reviewed Runway signing-identity reference.",
        400,
      );
      ensure(
        leg.output && leg.output.format === (leg.platform === "ios" ? "ios-ipa" : "android-aab"),
        "invalid_v2_signed_output",
        "A signing leg must produce a platform-correct distribution artifact.",
        400,
      );
      keysOnly(leg.output, ["key", "format"]);
      requireOutputKey(leg.output.key, outputs, leg);
    } else if (
      leg.kind === "registry-pack" ||
      leg.kind === "registry-test" ||
      leg.kind === "registry-publish"
    ) {
      validateRegistryLeg(leg, input.workspaceId, outputs);
      if (leg.kind === "registry-publish") {
        const writer = registryWriterKey(leg);
        ensure(
          !registryTargets.has(writer),
          "duplicate_registry_writer",
          "One registry version/tag may have only one writer per flight.",
          400,
        );
        registryTargets.add(writer);
      }
    } else if (leg.kind === "npm-pack") {
      validateRunnerRequirements(leg.compute);
      keysOnly(leg.compute, [
        "os",
        "arch",
        "pool",
        "capabilities",
        "resources",
        "hostId",
        "isolation",
      ]);
      keysOnly(leg.compute.resources, ["cpuMillicores", "memoryMiB", "scratchMiB"]);
      ensure(
        leg.compute.isolation === "build" &&
          leg.compute.capabilities.includes("node") &&
          leg.compute.capabilities.includes("npm"),
        "invalid_v2_npm_compute",
        "npm packing requires a resource-budgeted Node/npm build runner.",
        400,
      );
      ensureNpmIdentity(leg.packageName, leg.packageVersion);
      ensureDigest(leg.configurationDigest, "npm build config must be pinned.");
      ensureDigest(leg.packageManifestDigest, "npm package.json must be pinned.");
      ensureDigest(leg.lockfileDigest, "npm lockfile must be pinned.");
      ensureDigest(leg.recipeDigest, "npm recipe must be pinned.");
      ensure(
        leg.output?.format === "npm-tgz",
        "invalid_v2_npm_artifact",
        "npm pack must produce an immutable tarball artifact.",
        400,
      );
      keysOnly(leg.output, ["key", "format"]);
      requireOutputKey(leg.output.key, outputs, leg);
    } else if (leg.kind === "npm-test") {
      validateRunnerRequirements(leg.compute);
      keysOnly(leg.compute, [
        "os",
        "arch",
        "pool",
        "capabilities",
        "resources",
        "hostId",
        "isolation",
      ]);
      keysOnly(leg.compute.resources, ["cpuMillicores", "memoryMiB", "scratchMiB"]);
      ensure(
        leg.compute.isolation === "test" &&
          leg.compute.capabilities.includes("node") &&
          leg.compute.capabilities.includes("npm"),
        "invalid_v2_npm_compute",
        "npm test needs a qualified isolated Node/npm test runner.",
        400,
      );
      ensureNpmIdentity(leg.packageName, leg.packageVersion);
      ensureText(leg.inputArtifactKey, "npm test requires a packed tarball artifact.");
      ensureDigest(leg.suiteDigest, "npm test suite must be pinned.");
      requireOutputKey(leg.evidenceKey, outputs, leg);
    } else if (leg.kind === "npm-publish") {
      ensureNpmIdentity(leg.packageName, leg.packageVersion);
      ensureText(leg.artifactKey, "npm publish needs a packed artifact.");
      ensureText(leg.verifiedBy, "npm publish needs the exact Verify leg.");
      ensureText(leg.environmentId, "npm publish needs a fenced registry target.");
      ensure(
        leg.registry === "https://registry.npmjs.org" &&
          /^[a-z][a-z0-9._-]{0,63}$/.test(leg.distTag) &&
          !["node_modules", "latest-next"].includes(leg.distTag),
        "invalid_v2_npm_target",
        "npm publish targets must use a reviewed npm registry and dist-tag.",
        400,
      );
      ensure(
        leg.trustedPublisher &&
          ["github-actions", "gitlab-ci"].includes(leg.trustedPublisher.provider) &&
          leg.trustedPublisher.runner === "hosted" &&
          validId(leg.trustedPublisher.workflowRef) &&
          validDigest(leg.trustedPublisher.workflowDigest),
        "invalid_v2_npm_publisher",
        "npm publishing requires an explicitly pinned hosted OIDC workflow.",
        400,
      );
      keysOnly(leg.trustedPublisher, ["provider", "workflowRef", "workflowDigest", "runner"]);
      ensure(
        ["public", "private"].includes(leg.sourceVisibility) &&
          ["required", "optional"].includes(leg.provenance) &&
          !(leg.provenance === "required" && leg.sourceVisibility !== "public"),
        "invalid_v2_npm_provenance",
        "Mandatory npm provenance requires a public source repository and trusted publisher.",
        400,
      );
      ensure(
        leg.requiredChecks.length > 0,
        "unguarded_v2_npm_publish",
        "npm publishing requires verification checks and clearance.",
        400,
      );
      const key = JSON.stringify([leg.registry, leg.packageName, leg.packageVersion]);
      ensure(
        !npmTargets.has(key),
        "duplicate_v2_npm_publish",
        "A package version can have only one publisher in this flight.",
        400,
      );
      npmTargets.add(key);
    } else if (leg.kind === "verify") {
      ensure(
        Array.isArray(leg.evidenceKeys) &&
          leg.evidenceKeys.length > 0 &&
          leg.evidenceKeys.length <= 32 &&
          new Set(leg.evidenceKeys).size === leg.evidenceKeys.length,
        "invalid_v2_evidence",
        "Verify requires a bounded distinct list of evidence keys.",
        400,
      );
      for (const key of leg.evidenceKeys) ensureText(key, "Invalid evidence key.");
      requireOutputKey(leg.verdictKey, outputs, leg);
      ensure(
        leg.requiredChecks.length > 0,
        "invalid_v2_verify",
        "Verify must declare actual required policy checks.",
        400,
      );
    } else if (leg.kind === "store") {
      ensure(
        platform(leg.platform),
        "invalid_v2_platform",
        "Store platform must be iOS or Android.",
        400,
      );
      ensureText(leg.variantId, "Invalid Create variant ID.");
      ensureText(leg.applicationId, "Store needs an exact platform application ID.");
      ensureText(leg.artifactKey, "Store must consume a signed artifact.");
      ensureText(leg.verifiedBy, "Store requires a named Verify gate.");
      ensureText(leg.environmentId, "Store target needs a fenced environment.");
      ensure(
        leg.destination &&
          leg.destination.provider ===
            (leg.platform === "ios" ? "app-store-connect" : "google-play") &&
          ["internal", "beta", "production"].includes(leg.destination.track),
        "invalid_v2_store_target",
        "Store target must agree with the platform and track.",
        400,
      );
      keysOnly(leg.destination, ["provider", "track"]);
      const storeKey = JSON.stringify([
        leg.platform,
        leg.applicationId,
        leg.destination.provider,
        leg.destination.track,
        leg.environmentId,
      ]);
      ensure(
        !storeTargets.has(storeKey),
        "duplicate_v2_store_target",
        "A store track can have only one writer per flight.",
        400,
      );
      storeTargets.add(storeKey);
      ensure(
        leg.requiredChecks.length > 0,
        "unguarded_v2_store",
        "Store mutation requires policy checks.",
        400,
      );
    }
  }

  for (const leg of input.legs) {
    if (leg.kind === "maestro") {
      const producer = outputs.get(leg.inputArtifactKey);
      ensure(
        producer?.kind === "build" &&
          producer.platform === leg.platform &&
          producer.variantId === leg.variantId &&
          producer.applicationId === leg.applicationId &&
          producer.output.format ===
            (leg.platform === "ios" ? "ios-simulator" : "android-emulator"),
        "invalid_v2_test_artifact",
        "Maestro must test an exact native simulator/emulator build of the same variant.",
        400,
      );
      requireDependency(producer, leg, byId);
    } else if (leg.kind === "sign") {
      const producer = outputs.get(leg.inputArtifactKey);
      ensure(
        producer?.kind === "build" &&
          producer.platform === leg.platform &&
          producer.variantId === leg.variantId &&
          producer.applicationId === leg.applicationId &&
          producer.output.format === (leg.platform === "ios" ? "ios-archive" : "android-bundle"),
        "invalid_v2_sign_artifact",
        "Signing must consume the same-variant native archive/bundle build.",
        400,
      );
      requireDependency(producer, leg, byId);
    } else if (leg.kind === "verify") {
      for (const key of leg.evidenceKeys) {
        const producer = outputs.get(key);
        ensure(
          producer?.kind === "maestro" ||
            producer?.kind === "npm-test" ||
            producer?.kind === "registry-test",
          "invalid_v2_verify_evidence",
          "Verify must consume trusted test evidence, not a build result or arbitrary key.",
          400,
        );
        requireDependency(producer, leg, byId);
      }
    } else if (
      leg.kind === "registry-pack" ||
      leg.kind === "registry-test" ||
      leg.kind === "registry-publish"
    ) {
      validateRegistryDependencies(leg, outputs, byId, requireDependency);
    } else if (leg.kind === "npm-test") {
      const producer = outputs.get(leg.inputArtifactKey);
      ensure(
        producer?.kind === "npm-pack" &&
          producer.packageName === leg.packageName &&
          producer.packageVersion === leg.packageVersion,
        "invalid_v2_npm_test_artifact",
        "npm tests must consume the exact packed package and version.",
        400,
      );
      requireDependency(producer, leg, byId);
    } else if (leg.kind === "npm-publish") {
      const packed = outputs.get(leg.artifactKey);
      const gate = byId.get(leg.verifiedBy);
      ensure(
        packed?.kind === "npm-pack" &&
          packed.packageName === leg.packageName &&
          packed.packageVersion === leg.packageVersion &&
          gate?.kind === "verify",
        "invalid_v2_npm_provenance",
        "npm publication needs an exact package artifact and a Verify verdict.",
        400,
      );
      requireDependency(packed, leg, byId);
      requireDependency(gate, leg, byId);
      const tested = gate.evidenceKeys.some((key) => {
        const evidence = outputs.get(key);
        return (
          evidence?.kind === "npm-test" &&
          evidence.packageName === leg.packageName &&
          evidence.packageVersion === leg.packageVersion &&
          evidence.inputArtifactKey === leg.artifactKey
        );
      });
      ensure(
        tested,
        "missing_v2_npm_test_gate",
        "npm publish must depend on Verify evidence for the exact tarball.",
        400,
      );
    } else if (leg.kind === "store") {
      const signed = outputs.get(leg.artifactKey);
      const gate = byId.get(leg.verifiedBy);
      ensure(
        signed?.kind === "sign" &&
          signed.platform === leg.platform &&
          signed.variantId === leg.variantId &&
          signed.applicationId === leg.applicationId &&
          gate?.kind === "verify",
        "invalid_v2_store_provenance",
        "Store needs a signed artifact and an explicit Verify verdict for this variant.",
        400,
      );
      requireDependency(signed, leg, byId);
      requireDependency(gate, leg, byId);
      const unsigned = outputs.get(signed.inputArtifactKey);
      ensure(
        unsigned?.kind === "build",
        "invalid_v2_store_provenance",
        "Missing signed source build.",
        400,
      );
      const tested = gate.evidenceKeys.some((key) => {
        const suite = outputs.get(key);
        if (
          suite?.kind !== "maestro" ||
          suite.platform !== leg.platform ||
          suite.variantId !== leg.variantId ||
          suite.applicationId !== leg.applicationId
        )
          return false;
        const testBuild = outputs.get(suite.inputArtifactKey);
        return (
          testBuild?.kind === "build" &&
          testBuild.configurationDigest === unsigned.configurationDigest
        );
      });
      ensure(
        tested,
        "missing_v2_release_test_gate",
        "Store release requires Verify evidence from a same-variant Maestro test on the exact release configuration.",
        400,
      );
    }
  }
  const normalized = structuredClone(input);
  normalized.name = normalized.name.trim();
  return { ...normalized, revision: await digest(normalized) };
}

/** Generic public alias preserves existing mobile v2 input and revision encoding. */
export const publishRunwayFlightPlanV2 = publishMobileFlightPlanV2;

/** Display-only dependency waves, not actual admission/scheduling or a readiness verdict. */
export function mobileFlightPlanWavesV2(plan: MobileFlightPlanV2): string[][] {
  const completed = new Set<string>();
  const pending = new Map(plan.legs.map((leg) => [leg.id, leg]));
  const waves: string[][] = [];
  while (pending.size) {
    const next = [...pending.values()]
      .filter((leg) => leg.dependsOn.every((id) => completed.has(id)))
      .map((leg) => leg.id)
      .sort();
    ensure(
      next.length > 0,
      "invalid_v2_graph",
      "Cannot display a cyclic or incomplete v2 graph.",
      400,
    );
    waves.push(next);
    for (const id of next) {
      completed.add(id);
      pending.delete(id);
    }
  }
  return waves;
}
