import { requireCondition as ensure } from "./errors.ts";
import type { FlightLegBaseV2, FlightLegV2, FlightVerifyLegV2 } from "./mobile-flight-plan-v2.ts";
import { validateReference, validDigest, validId } from "./plan.ts";
import type { RunnerRequirements } from "./runner-fleet.ts";
import { validateRunnerRequirements } from "./runner-fleet.ts";
import type { ObjectRef } from "./types.ts";
/**
 * Versioned, inert registry Flight Plan contract. The live v1 executor does not
 * support this schema. A registry connection is an authority-resolved catalog
 * reference, NEVER an arbitrary network URL or raw credential.
 */
export type RegistryFamily =
  | "oci"
  | "helm"
  | "python"
  | "cargo"
  | "maven"
  | "nuget"
  | "rubygems"
  | "npm-compatible"
  | "upm";

export type RegistryProvider =
  | "docker-hub"
  | "ghcr"
  | "gitlab-oci"
  | "ecr"
  | "gar"
  | "acr"
  | "quay"
  | "harbor"
  | "artifactory"
  | "private-oci"
  | "pypi"
  | "testpypi"
  | "private-python"
  | "crates-io"
  | "private-cargo"
  | "maven-central"
  | "github-maven"
  | "private-maven"
  | "nuget-org"
  | "azure-artifacts"
  | "github-nuget"
  | "private-nuget"
  | "rubygems-org"
  | "private-rubygems"
  | "github-npm"
  | "gitlab-npm"
  | "private-npm"
  | "private-upm";

export type RegistryArtifactFormat =
  | "oci-image"
  | "oci-index"
  | "helm-chart"
  | "python-wheel"
  | "python-sdist"
  | "cargo-crate"
  | "maven-bundle"
  | "nuget-nupkg"
  | "nuget-symbols"
  | "rubygems-gem"
  | "npm-tgz"
  | "upm-tgz";

export type RegistryArtifactOutput = { key: string; format: RegistryArtifactFormat };

export type RegistryDestinationV2 = {
  family: RegistryFamily;
  provider: RegistryProvider;
  connectionRef: ObjectRef;
  repository: string;
  packageName: string;
  packageVersion: string;
  visibility: "public" | "private";
  /**
   * Tags are mutable pointers. This precondition is checked by a trusted
   * registry adapter under its release-target fence immediately before push.
   * If the registry cannot safely honor it, the attempt must be held.
   */
  tag?: string;
  tagPrecondition?: { mode: "absent" } | { mode: "digest"; expectedDigest: string };
};

export type RegistryPublishingAuthV2 =
  | {
      mode: "oidc";
      issuer: "github-actions" | "gitlab-ci";
      workflowRef: string;
      workflowDigest: string;
      runner: "hosted";
    }
  | {
      mode: "federated";
      issuer: "aws" | "gcp" | "azure" | "github-actions" | "gitlab-ci";
      identityRef: ObjectRef;
    }
  | {
      mode: "broker";
      credentialRef: ObjectRef;
      grantTtlSeconds: number;
    };

export type FlightRegistryPackLegV2 = FlightLegBaseV2 & {
  kind: "registry-pack";
  compute: RunnerRequirements;
  family: RegistryFamily;
  packageName: string;
  packageVersion: string;
  sourceTreeDigest: string;
  configurationDigest: string;
  recipeDigest: string;
  outputs: RegistryArtifactOutput[];
};

export type FlightRegistryTestLegV2 = FlightLegBaseV2 & {
  kind: "registry-test";
  compute: RunnerRequirements;
  family: RegistryFamily;
  packageName: string;
  packageVersion: string;
  artifactKeys: string[];
  suiteDigest: string;
  evidenceKey: string;
};

export type FlightRegistryPublishLegV2 = FlightLegBaseV2 & {
  kind: "registry-publish";
  destination: RegistryDestinationV2;
  artifactKeys: string[];
  verifiedBy: string;
  environmentId: string;
  authentication: RegistryPublishingAuthV2;
};

export type RegistryFlightLegV2 =
  | FlightRegistryPackLegV2
  | FlightRegistryTestLegV2
  | FlightRegistryPublishLegV2;

export const REGISTRY_LEG_FIELDS: Record<RegistryFlightLegV2["kind"], readonly string[]> = {
  "registry-pack": [
    "compute",
    "family",
    "packageName",
    "packageVersion",
    "sourceTreeDigest",
    "configurationDigest",
    "recipeDigest",
    "outputs",
  ],
  "registry-test": [
    "compute",
    "family",
    "packageName",
    "packageVersion",
    "artifactKeys",
    "suiteDigest",
    "evidenceKey",
  ],
  "registry-publish": [
    "destination",
    "artifactKeys",
    "verifiedBy",
    "environmentId",
    "authentication",
  ],
};

const PROVIDERS: Record<RegistryFamily, readonly RegistryProvider[]> = {
  oci: [
    "docker-hub",
    "ghcr",
    "gitlab-oci",
    "ecr",
    "gar",
    "acr",
    "quay",
    "harbor",
    "artifactory",
    "private-oci",
  ],
  helm: [
    "docker-hub",
    "ghcr",
    "gitlab-oci",
    "ecr",
    "gar",
    "acr",
    "quay",
    "harbor",
    "artifactory",
    "private-oci",
  ],
  python: ["pypi", "testpypi", "private-python", "artifactory"],
  cargo: ["crates-io", "private-cargo", "artifactory"],
  maven: ["maven-central", "github-maven", "private-maven", "artifactory"],
  nuget: ["nuget-org", "azure-artifacts", "github-nuget", "private-nuget", "artifactory"],
  rubygems: ["rubygems-org", "private-rubygems", "artifactory"],
  "npm-compatible": ["github-npm", "gitlab-npm", "private-npm", "artifactory"],
  upm: ["private-upm", "private-npm", "artifactory"],
};

const FORMATS: Record<RegistryFamily, readonly RegistryArtifactFormat[]> = {
  oci: ["oci-image", "oci-index"],
  helm: ["helm-chart"],
  python: ["python-wheel", "python-sdist"],
  cargo: ["cargo-crate"],
  maven: ["maven-bundle"],
  nuget: ["nuget-nupkg", "nuget-symbols"],
  rubygems: ["rubygems-gem"],
  "npm-compatible": ["npm-tgz"],
  upm: ["upm-tgz", "npm-tgz"],
};

const TOOLCHAIN: Record<RegistryFamily, string> = {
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

const id = (value: unknown) => typeof value === "string" && validId(value);
const plain = (value: unknown): value is Record<string, unknown> =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

function exactFields(
  value: unknown,
  keys: readonly string[],
  code = "unknown_registry_field",
): void {
  ensure(
    plain(value) && Object.keys(value).every((key) => keys.includes(key)),
    code,
    "Unexpected registry field or untrusted credential data.",
    400,
  );
}
function isFamily(value: unknown): value is RegistryFamily {
  return typeof value === "string" && Object.hasOwn(PROVIDERS, value);
}
function checkedIdentity(family: RegistryFamily, name: string, version: string): void {
  ensure(
    typeof name === "string" &&
      name.length > 0 &&
      name.length <= 214 &&
      /^[a-zA-Z0-9@][a-zA-Z0-9._:@/+-]*$/.test(name) &&
      !name.includes("..") &&
      !name.includes("//") &&
      !name.endsWith("/") &&
      typeof version === "string" &&
      version.length > 0 &&
      version.length <= 128 &&
      /^[a-zA-Z0-9][a-zA-Z0-9.+_-]*$/.test(version) &&
      // An OCI image path, Python wheel, Maven group:artifact, etc., cannot
      // be replaced with a network endpoint or local filesystem path.
      !name.includes("://") &&
      !name.startsWith("/") &&
      (family !== "cargo" || /^[a-zA-Z0-9_-]+$/.test(name)),
    "invalid_registry_identity",
    "Artifact identity and version must be exact, bounded and family compatible.",
    400,
  );
}
function exactRef(ref: ObjectRef, workspaceId: string, kind: string): void {
  exactFields(ref, ["workspaceId", "authority", "kind", "id", "revision"]);
  validateReference(ref, workspaceId);
  ensure(
    ref.authority === "runway" && ref.kind === kind && validDigest(ref.revision),
    "invalid_registry_reference",
    "Only immutable Runway registry/credential connections may be referenced.",
    400,
  );
}

export function validateRegistryDestination(
  target: RegistryDestinationV2,
  workspaceId: string,
): void {
  exactFields(target, [
    "family",
    "provider",
    "connectionRef",
    "repository",
    "packageName",
    "packageVersion",
    "visibility",
    "tag",
    "tagPrecondition",
  ]);
  ensure(
    isFamily(target.family) && PROVIDERS[target.family].includes(target.provider),
    "registry_provider_mismatch",
    "Registry provider is not supported for the selected artifact family.",
    400,
  );
  checkedIdentity(target.family, target.packageName, target.packageVersion);
  ensure(
    id(target.repository) &&
      target.repository.length <= 256 &&
      !target.repository.includes("://") &&
      ["public", "private"].includes(target.visibility),
    "invalid_registry_destination",
    "Registry repository and visibility must be pinned to a named catalog connection.",
    400,
  );
  exactRef(target.connectionRef, workspaceId, "registry-connection");
  const mayTag = ["oci", "helm", "npm-compatible", "upm"].includes(target.family);
  ensure(
    target.tag === undefined
      ? target.tagPrecondition === undefined
      : mayTag &&
          typeof target.tag === "string" &&
          /^[a-zA-Z0-9_][a-zA-Z0-9._-]{0,127}$/.test(target.tag) &&
          !!target.tagPrecondition,
    "invalid_registry_tag",
    "Mutable tags need an explicit expected state; immutable versions must not carry tags.",
    400,
  );
  if (target.tagPrecondition) {
    exactFields(
      target.tagPrecondition,
      target.tagPrecondition.mode === "digest" ? ["mode", "expectedDigest"] : ["mode"],
    );
    ensure(
      target.tagPrecondition.mode === "absent" ||
        (target.tagPrecondition.mode === "digest" &&
          validDigest(target.tagPrecondition.expectedDigest)),
      "invalid_registry_tag_precondition",
      "Registry tag updates must name an absent tag or an exact prior digest.",
      400,
    );
  }
}

export function validateRegistryAuthentication(
  auth: RegistryPublishingAuthV2,
  dest: RegistryDestinationV2,
  workspaceId: string,
): void {
  ensure(
    plain(auth),
    "invalid_registry_auth",
    "A reviewed registry credential mode is required.",
    400,
  );
  if (auth.mode === "oidc") {
    exactFields(auth, ["mode", "issuer", "workflowRef", "workflowDigest", "runner"]);
    const supportsOIDC =
      dest.provider === "pypi" || dest.provider === "testpypi" || dest.provider === "nuget-org";
    ensure(
      supportsOIDC &&
        ["github-actions", "gitlab-ci"].includes(auth.issuer) &&
        auth.runner === "hosted" &&
        id(auth.workflowRef) &&
        validDigest(auth.workflowDigest),
      "unsupported_registry_oidc",
      "Trusted publishing needs a qualified provider, hosted workflow and pinned workflow digest.",
      400,
    );
  } else if (auth.mode === "federated") {
    exactFields(auth, ["mode", "issuer", "identityRef"]);
    const expected: Partial<Record<RegistryProvider, RegistryPublishingAuthV2["mode"] | string>> = {
      ecr: "aws",
      gar: "gcp",
      acr: "azure",
      ghcr: "github-actions",
      "gitlab-oci": "gitlab-ci",
      "github-npm": "github-actions",
      "github-maven": "github-actions",
      "github-nuget": "github-actions",
      "gitlab-npm": "gitlab-ci",
      "azure-artifacts": "azure",
    };
    ensure(
      expected[dest.provider] === auth.issuer,
      "unsupported_registry_federation",
      "Federated release credentials must match the registry's supported identity provider.",
      400,
    );
    exactRef(auth.identityRef, workspaceId, "registry-identity");
  } else if (auth.mode === "broker") {
    exactFields(auth, ["mode", "credentialRef", "grantTtlSeconds"]);
    exactRef(auth.credentialRef, workspaceId, "registry-credential");
    ensure(
      Number.isSafeInteger(auth.grantTtlSeconds) &&
        auth.grantTtlSeconds >= 30 &&
        auth.grantTtlSeconds <= 3600,
      "invalid_registry_grant_ttl",
      "Brokered release grants must be short-lived, with a bounded lifetime.",
      400,
    );
  } else {
    ensure(false, "invalid_registry_auth", "Unsupported registry credential mode.", 400);
  }
}

function compute(leg: FlightRegistryPackLegV2 | FlightRegistryTestLegV2): void {
  validateRunnerRequirements(leg.compute);
  exactFields(leg.compute, [
    "os",
    "arch",
    "pool",
    "capabilities",
    "resources",
    "hostId",
    "isolation",
  ]);
  exactFields(leg.compute.resources, ["cpuMillicores", "memoryMiB", "scratchMiB"]);
  ensure(
    leg.compute.isolation === (leg.kind === "registry-pack" ? "build" : "test") &&
      leg.compute.capabilities.includes(TOOLCHAIN[leg.family]),
    "invalid_registry_compute",
    "Registry build/test needs a qualified toolchain and explicit CPU/RAM/disk budget.",
    400,
  );
}

function outputsMatchFamily(leg: FlightRegistryPackLegV2): void {
  ensure(
    Array.isArray(leg.outputs) && leg.outputs.length > 0 && leg.outputs.length <= 16,
    "invalid_registry_outputs",
    "Registry packages need a bounded nonempty immutable artifact set.",
    400,
  );
  const keys = new Set<string>();
  for (const item of leg.outputs) {
    exactFields(item, ["key", "format"]);
    ensure(
      id(item.key) && FORMATS[leg.family].includes(item.format) && !keys.has(item.key),
      "invalid_registry_outputs",
      "Output keys must be unique and each artifact format must match its package family.",
      400,
    );
    keys.add(item.key);
  }
  if (leg.family === "nuget")
    ensure(
      leg.outputs.some((item) => item.format === "nuget-nupkg"),
      "invalid_registry_outputs",
      "NuGet package requires a .nupkg artifact; symbol packages are optional.",
      400,
    );
}

export function registryLegFields(kind: RegistryFlightLegV2["kind"]): readonly string[] {
  return REGISTRY_LEG_FIELDS[kind];
}

export function validateRegistryLeg(
  leg: RegistryFlightLegV2,
  workspaceId: string,
  outputs: Map<string, FlightLegV2>,
): void {
  if (leg.kind === "registry-pack") {
    ensure(
      isFamily(leg.family),
      "invalid_registry_family",
      "Unknown registry package family.",
      400,
    );
    checkedIdentity(leg.family, leg.packageName, leg.packageVersion);
    compute(leg);
    for (const value of [leg.sourceTreeDigest, leg.configurationDigest, leg.recipeDigest])
      ensure(
        validDigest(value),
        "invalid_registry_build_digest",
        "Registry builds require immutable source/config/recipe digests.",
        400,
      );
    outputsMatchFamily(leg);
    for (const item of leg.outputs) outputKey(outputs, item.key, leg);
  } else if (leg.kind === "registry-test") {
    ensure(
      isFamily(leg.family),
      "invalid_registry_family",
      "Unknown registry package family.",
      400,
    );
    checkedIdentity(leg.family, leg.packageName, leg.packageVersion);
    compute(leg);
    ensure(
      validDigest(leg.suiteDigest),
      "invalid_registry_test_digest",
      "Pin the exact test recipe.",
      400,
    );
    artifactKeys(leg.artifactKeys);
    outputKey(outputs, leg.evidenceKey, leg);
  } else {
    validateRegistryDestination(leg.destination, workspaceId);
    validateRegistryAuthentication(leg.authentication, leg.destination, workspaceId);
    artifactKeys(leg.artifactKeys);
    ensure(
      id(leg.verifiedBy) && id(leg.environmentId) && leg.requiredChecks.length > 0,
      "unguarded_registry_publish",
      "Registry publishes require Verify and a fenced environment with explicit checks.",
      400,
    );
  }
}

function outputKey(outputs: Map<string, FlightLegV2>, key: string, leg: FlightLegV2): void {
  ensure(
    id(key) && !outputs.has(key),
    "duplicate_v2_output",
    "Artifact/evidence keys need one producer.",
    400,
  );
  outputs.set(key, leg);
}
function artifactKeys(values: string[]): void {
  ensure(
    Array.isArray(values) &&
      values.length >= 1 &&
      values.length <= 16 &&
      values.every(id) &&
      new Set(values).size === values.length,
    "invalid_registry_artifact_keys",
    "Artifact references must be distinct and bounded.",
    400,
  );
}
function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v) => b.includes(v));
}

export function validateRegistryDependencies(
  leg: RegistryFlightLegV2,
  outputs: Map<string, FlightLegV2>,
  byId: Map<string, FlightLegV2>,
  requireDependency: (
    producer: FlightLegV2,
    downstream: FlightLegV2,
    byId: Map<string, FlightLegV2>,
  ) => void,
): void {
  if (leg.kind === "registry-pack") return;
  if (leg.kind === "registry-test") {
    const producers = leg.artifactKeys.map((key) => outputs.get(key));
    ensure(
      producers.length > 0 &&
        producers.every(
          (p) =>
            p?.kind === "registry-pack" &&
            p.family === leg.family &&
            p.packageName === leg.packageName &&
            p.packageVersion === leg.packageVersion,
        ) &&
        producers.every((p) => p === producers[0]) &&
        producers[0]?.kind === "registry-pack" &&
        sameSet(
          leg.artifactKeys,
          producers[0].outputs.map((out) => out.key),
        ),
      "registry_test_artifact_mismatch",
      "Registry tests must install/inspect every artifact in the exact package's immutable build set.",
      400,
    );
    requireDependency(producers[0]!, leg, byId);
  } else {
    const packaged = leg.artifactKeys.map((key) => outputs.get(key));
    const verified = byId.get(leg.verifiedBy);
    ensure(
      packaged.length > 0 &&
        packaged.every(
          (p) =>
            p?.kind === "registry-pack" &&
            p.family === leg.destination.family &&
            p.packageName === leg.destination.packageName &&
            p.packageVersion === leg.destination.packageVersion,
        ) &&
        packaged.every((p) => p === packaged[0]) &&
        packaged[0]?.kind === "registry-pack" &&
        sameSet(
          leg.artifactKeys,
          packaged[0].outputs.map((out) => out.key),
        ) &&
        verified?.kind === "verify",
      "registry_release_provenance_mismatch",
      "A registry release must bind one exact package artifact set and downstream Verify decision.",
      400,
    );
    requireDependency(packaged[0]!, leg, byId);
    requireDependency(verified, leg, byId);
    const tested = (verified as FlightVerifyLegV2).evidenceKeys.some((key) => {
      const proof = outputs.get(key);
      return (
        proof?.kind === "registry-test" &&
        proof.family === leg.destination.family &&
        proof.packageName === leg.destination.packageName &&
        proof.packageVersion === leg.destination.packageVersion &&
        sameSet(proof.artifactKeys, leg.artifactKeys) &&
        byId.has(proof.id)
      );
    });
    ensure(
      tested,
      "registry_release_unverified_artifacts",
      "Registry publication requires Verify evidence from testing the complete exact artifact set.",
      400,
    );
  }
}

/** Collision key is *target authority + named version/tag*, not order within the plan. */
export function registryWriterKey(leg: FlightRegistryPublishLegV2): string {
  const d = leg.destination;
  return JSON.stringify([
    d.connectionRef.workspaceId,
    d.connectionRef.id,
    d.connectionRef.revision,
    d.provider,
    d.family,
    d.repository,
    d.packageName,
    d.packageVersion,
    d.tag ?? "",
  ]);
}
