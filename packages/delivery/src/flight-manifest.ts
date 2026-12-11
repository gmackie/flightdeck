import { requireCondition as ensure } from "./errors.ts";
import { digest } from "./hash.ts";
import { validDigest, validId } from "./plan.ts";
import type { Artifact } from "./types.ts";

export const ALCHEMY_PROVIDER_VERSION = "2.0.0-beta.88" as const;
export type BundleKind = "worker" | "module" | "container";
export type ComponentKind = "worker" | "durable-object" | "workflow" | "container";
export type BindingKind =
  | "durable-object"
  | "workflow"
  | "container"
  | "r2"
  | "d1"
  | "kv"
  | "queue"
  | "service"
  | "secret";
export type FlightBundle = {
  id: string;
  kind: BundleKind;
  digest: string;
  entrypoint: string | null;
  mediaType: string;
};
export type FlightComponent = {
  id: string;
  package: string;
  kind: ComponentKind;
  bundleId: string;
  unitId: string;
  exportName: string | null;
  hostComponentId: string | null;
};
export type WorkerDeploymentUnit = {
  id: string;
  workerComponentId: string;
  componentIds: string[];
  dependsOn: string[];
  compatibilityDate: string;
  compatibilityFlags: string[];
};
export type ManifestBinding = {
  unitId: string;
  name: string;
  kind: BindingKind;
  target: string;
  access: "read" | "write" | "read-write";
};

/** Environment-free, content-addressed release composition. No locators or credentials. */
export type FlightManifest = {
  schema: "runway.flight-manifest/v1";
  workspaceId: string;
  systemId: string;
  source: { repositoryId: string; revision: string; treeDigest: string };
  build: { id: string; recipeDigest: string; toolchainDigest: string };
  bundles: FlightBundle[];
  components: FlightComponent[];
  units: WorkerDeploymentUnit[];
  bindings: ManifestBinding[];
};
export type SealedFlightManifest = { manifest: FlightManifest; digest: string };
export type ResourceMapping = {
  requirementId: string;
  kind: "r2" | "d1" | "kv" | "queue" | "service" | "workflow" | "container";
  accountId: string;
  resourceId: string;
};
export type SecretMapping = {
  requirementId: string;
  kind: "secrets-store";
  accountId: string;
  storeId: string;
  secretName: string;
  rotationRevision: string;
  semantics: "mutable-slot";
};
/** Server-owned metadata. revision/rotationRevision are not secret-value versions. */
export type FlightEnvironment = {
  workspaceId: string;
  systemId: string;
  id: string;
  revision: string;
  accountId: string;
  ownershipEpoch: number;
  configurationDigest: string;
  alchemy: { stack: string; stage: string; providerVersion: typeof ALCHEMY_PROVIDER_VERSION };
  unitNames: { unitId: string; workerName: string }[];
  resources: ResourceMapping[];
  secrets: SecretMapping[];
};

const identifier = /^[A-Za-z_$][A-Za-z0-9_$]{0,127}$/;
const account = /^[a-f0-9]{32}$/;
const resourceName = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const workerName = /^[a-z0-9][a-z0-9-]{0,62}$/;
const componentKinds = ["worker", "durable-object", "workflow", "container"];
const bindingKinds = [
  "durable-object",
  "workflow",
  "container",
  "r2",
  "d1",
  "kv",
  "queue",
  "service",
  "secret",
];
const resourceKinds = ["r2", "d1", "kv", "queue", "service", "workflow", "container"];
function fail(
  condition: unknown,
  code = "invalid_flight_manifest",
  message = "Provide a complete, reference-only flight manifest.",
): asserts condition {
  ensure(condition, code, message, 400);
}
function member(value: unknown, choices: string[]): boolean {
  return typeof value === "string" && choices.includes(value);
}

function record(value: unknown, keys: string[]): Record<string, unknown> {
  fail(value !== null && typeof value === "object" && !Array.isArray(value));
  fail(Object.getPrototypeOf(value) === Object.prototype);
  const input = value as Record<string, unknown>;
  fail(Object.keys(input).length === keys.length && keys.every((key) => Object.hasOwn(input, key)));
  return input;
}
function array(value: unknown, max: number, min = 0): asserts value is unknown[] {
  fail(Array.isArray(value) && value.length >= min && value.length <= max);
}
function string(value: unknown, pattern: RegExp): asserts value is string {
  fail(typeof value === "string" && pattern.test(value));
}
function unique(values: unknown[]): void {
  fail(
    new Set(values).size === values.length,
    "duplicate_manifest_identity",
    "Manifest and mapping identities must be unique within their scope.",
  );
}
function ids(value: unknown, max: number, min = 0): asserts value is string[] {
  array(value, max, min);
  fail(value.every(validId));
  unique(value);
}
function relativeModule(value: unknown): void {
  fail(typeof value === "string" && value.length > 0 && value.length <= 256);
  fail(/^[A-Za-z0-9_./-]+\.(mjs|js)$/.test(value));
  fail(
    !value.startsWith("/") &&
      !value.split("/").some((part) => part === ".." || part === "." || !part),
  );
}
function sorted<T>(values: T[], key: (value: T) => string): T[] {
  return [...values].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/** Reject excess fields at every level so values/credentials cannot enter the public contract. */
export function parseFlightManifest(value: unknown): FlightManifest {
  const input = record(value, [
    "schema",
    "workspaceId",
    "systemId",
    "source",
    "build",
    "bundles",
    "components",
    "units",
    "bindings",
  ]);
  fail(
    input.schema === "runway.flight-manifest/v1" &&
      validId(input.workspaceId) &&
      validId(input.systemId),
  );
  const source = record(input.source, ["repositoryId", "revision", "treeDigest"]);
  fail(validId(source.repositoryId) && validDigest(source.treeDigest));
  string(source.revision, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
  const build = record(input.build, ["id", "recipeDigest", "toolchainDigest"]);
  fail(validId(build.id) && validDigest(build.recipeDigest) && validDigest(build.toolchainDigest));
  array(input.bundles, 256, 1);
  array(input.components, 256, 1);
  array(input.units, 64, 1);
  array(input.bindings, 512);
  for (const value of input.bundles) {
    const bundle = record(value, ["id", "kind", "digest", "entrypoint", "mediaType"]);
    fail(
      validId(bundle.id) &&
        validDigest(bundle.digest) &&
        member(bundle.kind, ["worker", "module", "container"]),
    );
    if (bundle.kind === "container") {
      fail(
        bundle.entrypoint === null &&
          bundle.mediaType === "application/vnd.oci.image.manifest.v1+json",
      );
    } else {
      relativeModule(bundle.entrypoint);
      fail(bundle.mediaType === "application/vnd.runway.artifact-index.v1+json");
    }
  }
  for (const value of input.components) {
    const component = record(value, [
      "id",
      "package",
      "kind",
      "bundleId",
      "unitId",
      "exportName",
      "hostComponentId",
    ]);
    fail([component.id, component.bundleId, component.unitId].every(validId));
    string(component.package, /^(?:@[A-Za-z0-9._-]+\/)?[A-Za-z0-9][A-Za-z0-9._/-]{0,191}$/);
    fail(!component.package.split("/").some((part) => !part || part === "." || part === ".."));
    fail(member(component.kind, componentKinds));
    if (component.kind === "durable-object" || component.kind === "workflow") {
      string(component.exportName, identifier);
      fail(
        !["default", "__proto__", "constructor", "prototype"].includes(component.exportName) &&
          component.hostComponentId === null,
      );
    } else fail(component.exportName === null);
    if (component.kind === "container") fail(validId(component.hostComponentId));
    else fail(component.hostComponentId === null);
  }
  for (const value of input.units) {
    const unit = record(value, [
      "id",
      "workerComponentId",
      "componentIds",
      "dependsOn",
      "compatibilityDate",
      "compatibilityFlags",
    ]);
    fail(validId(unit.id) && validId(unit.workerComponentId));
    ids(unit.componentIds, 256, 1);
    ids(unit.dependsOn, 63);
    string(unit.compatibilityDate, /^\d{4}-\d{2}-\d{2}$/);
    fail(
      Number.isFinite(Date.parse(unit.compatibilityDate)) &&
        new Date(unit.compatibilityDate).toISOString().slice(0, 10) === unit.compatibilityDate,
    );
    ids(unit.compatibilityFlags, 64);
  }
  for (const value of input.bindings) {
    const binding = record(value, ["unitId", "name", "kind", "target", "access"]);
    fail(validId(binding.unitId) && validId(binding.target));
    string(binding.name, identifier);
    fail(!["__proto__", "constructor", "prototype"].includes(binding.name));
    fail(
      member(binding.kind, bindingKinds) && member(binding.access, ["read", "write", "read-write"]),
    );
    if (binding.kind === "secret") fail(binding.access === "read");
  }
  const manifest = structuredClone(value) as FlightManifest;
  unique(manifest.bundles.map((item) => item.id));
  unique(manifest.components.map((item) => item.id));
  unique(manifest.units.map((item) => item.id));
  unique(manifest.bindings.map((item) => `${item.unitId}:${item.name}`));
  const bundles = new Map(manifest.bundles.map((item) => [item.id, item]));
  const components = new Map(manifest.components.map((item) => [item.id, item]));
  const units = new Map(manifest.units.map((item) => [item.id, item]));
  const usedBundles = new Set<string>();
  for (const component of manifest.components) {
    const bundle = bundles.get(component.bundleId);
    const unit = units.get(component.unitId);
    const kind =
      component.kind === "worker"
        ? "worker"
        : component.kind === "container"
          ? "container"
          : "module";
    fail(
      bundle?.kind === kind && unit?.componentIds.includes(component.id),
      "invalid_component_ownership",
      "Every package must reference its immutable bundle and owning Worker deployment unit.",
    );
    usedBundles.add(component.bundleId);
    if (component.kind === "container") {
      const host = components.get(component.hostComponentId!);
      fail(
        host?.kind === "durable-object" && host.unitId === component.unitId,
        "invalid_container_host",
        "A container must declare a Durable Object host in its Worker unit.",
      );
    }
  }
  fail(
    usedBundles.size === bundles.size,
    "unreferenced_bundle",
    "Every artifact bundle must belong to a declared package.",
  );
  for (const unit of manifest.units) {
    const worker = components.get(unit.workerComponentId);
    fail(worker?.kind === "worker" && worker.unitId === unit.id);
    fail(unit.componentIds.every((id) => components.get(id)?.unitId === unit.id));
    fail(unit.componentIds.filter((id) => components.get(id)?.kind === "worker").length === 1);
    fail(unit.dependsOn.every((id) => id !== unit.id && units.has(id)));
    unique(
      unit.componentIds.map((id) => components.get(id)!.exportName).filter((name) => name !== null),
    );
  }
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const visit = (id: string): void => {
    fail(
      !visiting.has(id),
      "manifest_dependency_cycle",
      "Worker deployment units must form an acyclic dependency graph.",
    );
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of units.get(id)!.dependsOn) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  };
  for (const unit of manifest.units) visit(unit.id);
  for (const binding of manifest.bindings) {
    fail(units.has(binding.unitId));
    if (["durable-object", "workflow", "container"].includes(binding.kind)) {
      const target = components.get(binding.target);
      fail(
        target?.kind === binding.kind && target.unitId === binding.unitId,
        "invalid_native_binding",
        "Native class bindings must resolve to a component owned by the same Worker unit in v1.",
      );
    }
  }
  for (const component of manifest.components) {
    if (component.kind !== "worker")
      fail(
        manifest.bindings.some(
          (binding) =>
            binding.target === component.id &&
            binding.kind === component.kind &&
            binding.unitId === component.unitId,
        ),
        "missing_component_binding",
        "Each DO, Workflow and container requires an explicit binding in its owning Worker unit.",
      );
  }
  manifest.bundles = sorted(manifest.bundles, (item) => item.id);
  manifest.components = sorted(manifest.components, (item) => item.id);
  manifest.units = sorted(
    manifest.units.map((unit) => ({
      ...unit,
      componentIds: unit.componentIds.sort(),
      dependsOn: unit.dependsOn.sort(),
      compatibilityFlags: unit.compatibilityFlags.sort(),
    })),
    (item) => item.id,
  );
  manifest.bindings = sorted(manifest.bindings, (item) => `${item.unitId}:${item.name}`);
  return manifest;
}

export async function sealFlightManifest(value: unknown): Promise<SealedFlightManifest> {
  const manifest = parseFlightManifest(value);
  return { manifest, digest: await digest(manifest) };
}
export async function verifyFlightManifest(value: unknown): Promise<SealedFlightManifest> {
  const input = record(value, ["manifest", "digest"]);
  fail(validDigest(input.digest));
  const sealed = await sealFlightManifest(input.manifest);
  fail(
    sealed.digest === input.digest,
    "manifest_digest_mismatch",
    "The manifest does not match its sealed composition digest.",
  );
  return sealed;
}
export async function manifestArtifact(value: unknown): Promise<Artifact> {
  const sealed = await verifyFlightManifest(value);
  return {
    digest: sealed.digest,
    buildRecipeDigest: sealed.manifest.build.recipeDigest,
    sourceTreeDigest: sealed.manifest.source.treeDigest,
    manifestRef: {
      workspaceId: sealed.manifest.workspaceId,
      authority: "runway",
      kind: "flight-manifest",
      id: sealed.manifest.systemId,
      revision: sealed.digest,
    },
  };
}

export function parseFlightEnvironment(value: unknown): FlightEnvironment {
  const input = record(value, [
    "workspaceId",
    "systemId",
    "id",
    "revision",
    "accountId",
    "ownershipEpoch",
    "configurationDigest",
    "alchemy",
    "unitNames",
    "resources",
    "secrets",
  ]);
  fail(
    validId(input.workspaceId) &&
      validId(input.systemId) &&
      validId(input.id) &&
      validDigest(input.revision) &&
      validDigest(input.configurationDigest),
  );
  string(input.accountId, account);
  fail(Number.isSafeInteger(input.ownershipEpoch) && Number(input.ownershipEpoch) >= 0);
  const alchemy = record(input.alchemy, ["stack", "stage", "providerVersion"]);
  string(alchemy.stack, resourceName);
  string(alchemy.stage, resourceName);
  fail(
    alchemy.providerVersion === ALCHEMY_PROVIDER_VERSION,
    "unqualified_alchemy_version",
    "The planner requires its exact pinned Alchemy provider version.",
  );
  array(input.unitNames, 64);
  array(input.resources, 512);
  array(input.secrets, 512);
  for (const value of input.unitNames) {
    const mapping = record(value, ["unitId", "workerName"]);
    fail(validId(mapping.unitId));
    string(mapping.workerName, workerName);
  }
  for (const value of input.resources) {
    const mapping = record(value, ["requirementId", "kind", "accountId", "resourceId"]);
    fail(validId(mapping.requirementId) && member(mapping.kind, resourceKinds));
    fail(
      mapping.accountId === input.accountId,
      "environment_account_mismatch",
      "Every native binding must belong to the destination Cloudflare account.",
    );
    if (mapping.kind === "container") {
      string(
        mapping.resourceId,
        /^registry\.cloudflare\.com\/[a-f0-9]{32}\/[a-z0-9][a-z0-9._/-]{0,200}@sha256:[a-f0-9]{64}$/,
      );
      fail(
        mapping.resourceId.startsWith(`registry.cloudflare.com/${input.accountId}/`) &&
          !mapping.resourceId.split("/").includes(".."),
      );
    } else string(mapping.resourceId, resourceName);
  }
  for (const value of input.secrets) {
    const mapping = record(value, [
      "requirementId",
      "kind",
      "accountId",
      "storeId",
      "secretName",
      "rotationRevision",
      "semantics",
    ]);
    fail(validId(mapping.requirementId) && validId(mapping.rotationRevision));
    fail(mapping.kind === "secrets-store" && mapping.semantics === "mutable-slot");
    fail(
      mapping.accountId === input.accountId,
      "environment_account_mismatch",
      "Secret references must belong to the destination Cloudflare account.",
    );
    string(mapping.storeId, account);
    string(mapping.secretName, resourceName);
  }
  const environment = structuredClone(value) as FlightEnvironment;
  unique(environment.unitNames.map((item) => item.unitId));
  unique(environment.unitNames.map((item) => item.workerName));
  unique(environment.resources.map((item) => `${item.kind}:${item.requirementId}`));
  unique(environment.secrets.map((item) => item.requirementId));
  environment.unitNames = sorted(environment.unitNames, (item) => item.unitId);
  environment.resources = sorted(
    environment.resources,
    (item) => `${item.kind}:${item.requirementId}`,
  );
  environment.secrets = sorted(environment.secrets, (item) => item.requirementId);
  return environment;
}

/** Pure preview only. Static mappings never establish provider readiness or dispatch authority. */
export async function planManifestLeg(value: unknown, target: unknown, legId: string) {
  fail(validId(legId));
  const sealed = await verifyFlightManifest(value);
  const environment = parseFlightEnvironment(target);
  const manifest = sealed.manifest;
  fail(
    environment.workspaceId === manifest.workspaceId && environment.systemId === manifest.systemId,
    "manifest_workspace_mismatch",
    "The manifest and environment must belong to the same workspace and system.",
  );
  const blockers = new Set<string>([
    "artifact-bytes-unobserved",
    "verify-clearance-required",
    "environment-ownership-unobserved",
    "alchemy-state-unobserved",
    "deployment-executor-unqualified",
  ]);
  const units = manifest.units.map((unit) => {
    const worker = manifest.components.find((item) => item.id === unit.workerComponentId)!;
    const workerBundle = manifest.bundles.find((item) => item.id === worker.bundleId)!;
    const name = environment.unitNames.find((item) => item.unitId === unit.id)?.workerName ?? null;
    if (!name) blockers.add(`worker-mapping:${unit.id}`);
    const components = manifest.components.filter((item) => item.unitId === unit.id);
    const bindings = manifest.bindings
      .filter((item) => item.unitId === unit.id)
      .map((binding) => {
        let reference:
          | SecretMapping
          | ResourceMapping
          | { componentId: string; exportName: string | null }
          | null = null;
        if (binding.kind === "secret") {
          reference =
            environment.secrets.find((item) => item.requirementId === binding.target) ?? null;
          blockers.add("secret-metadata-unobserved");
          blockers.add("secret-runtime-probe-required");
        } else if (binding.kind === "durable-object") {
          const component = components.find((item) => item.id === binding.target)!;
          reference = { componentId: component.id, exportName: component.exportName };
        } else {
          reference =
            environment.resources.find(
              (item) => item.requirementId === binding.target && item.kind === binding.kind,
            ) ?? null;
        }
        if (!reference) blockers.add(`binding-mapping:${unit.id}:${binding.name}`);
        if (binding.kind === "container" && reference && "resourceId" in reference) {
          const component = components.find((item) => item.id === binding.target)!;
          const bundle = manifest.bundles.find((item) => item.id === component.bundleId)!;
          fail(
            reference.resourceId.endsWith(`@${bundle.digest}`),
            "container_digest_mismatch",
            "Container mappings must select the manifest's exact OCI image digest.",
          );
        }
        return { ...binding, reference };
      });
    if (components.some((item) => item.kind === "durable-object"))
      blockers.add("durable-object-lifecycle-review");
    if (components.some((item) => item.kind === "workflow"))
      blockers.add("workflow-instance-policy-required");
    if (components.some((item) => item.kind === "container"))
      blockers.add("container-rollout-required");
    return { ...unit, workerName: name, workerBundle, components, bindings };
  });
  const content = {
    schema: "runway.environment-leg-plan/v1" as const,
    workspaceId: manifest.workspaceId,
    legId,
    manifestDigest: sealed.digest,
    environmentId: environment.id,
    environmentRevision: environment.revision,
    ownershipEpoch: environment.ownershipEpoch,
    accountId: environment.accountId,
    configurationDigest: environment.configurationDigest,
    bindingSnapshotDigest: await digest(environment),
    alchemy: environment.alchemy,
    units,
    blockers: [...blockers].sort(),
    dispatchEnabled: false as const,
    operationCreated: false as const,
    observedProviderState: false as const,
  };
  return { ...content, digest: await digest(content) };
}
export type ManifestLegPlan = Awaited<ReturnType<typeof planManifestLeg>>;
