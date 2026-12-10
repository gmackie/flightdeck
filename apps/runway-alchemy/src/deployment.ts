import path from "node:path";
import {
  ALCHEMY_PROVIDER_VERSION,
  type ManifestLegPlan,
  parseFlightEnvironment,
  planManifestLeg,
  verifyFlightManifest,
} from "../../../packages/delivery/src/flight-manifest.ts";
import { digest } from "../../../packages/delivery/src/hash.ts";
import {
  type ArtifactMaterialization,
  disposeMaterialization,
  type LocalBundle,
  materializeArtifacts,
  verifyMaterialization,
} from "./artifacts.ts";
import { requireAdapter as check } from "./errors.ts";

export type DeployBinding =
  | {
      name: string;
      kind: "durable-object";
      logicalId: string;
      className: string;
      imageAliases: string[];
    }
  | { name: string; kind: "workflow"; logicalId: string; className: string; workflowName: string }
  | { name: string; kind: "secret"; storeId: string; secretName: string }
  | {
      name: string;
      kind: "r2" | "d1" | "kv" | "queue" | "service";
      resourceId: string;
      managedUnitId: string | null;
    };
export type WorkerSpec = {
  unitId: string;
  logicalId: string;
  workerName: string;
  bundleId: string;
  main: string;
  rules: { globs: string[]; type?: "Text" | "Data" | "CompiledWasm" }[];
  compatibilityDate: string;
  compatibilityFlags: string[];
  dependsOn: string[];
  images: { alias: string; componentId: string; image: string }[];
  bindings: DeployBinding[];
};
export type DeploymentSpec = {
  providerVersion: typeof ALCHEMY_PROVIDER_VERSION;
  manifestDigest: string;
  planDigest: string;
  accountId: string;
  stack: string;
  stage: string;
  workers: WorkerSpec[];
};
export type PrepareDeploymentInput = {
  manifest: unknown;
  environment: unknown;
  legId: string;
  expectedPlanDigest: string;
  artifactRoot: string;
  bundles: readonly LocalBundle[];
};
declare const preparedBrand: unique symbol;
export type PreparedDeployment = {
  readonly [preparedBrand]: true;
  readonly manifestDigest: string;
  readonly planDigest: string;
  readonly dispatchEnabled: false;
  readonly observedProviderState: false;
};
type PreparedState = {
  spec: DeploymentSpec;
  plan: ManifestLegPlan;
  artifacts: ArtifactMaterialization;
};
const prepared = new WeakMap<object, PreparedState>();
const physicalWorkflow = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
const workerName = /^[a-z0-9][a-z0-9-]{0,62}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const opaqueId = /^[a-f0-9]{32}$/;

function lower(plan: ManifestLegPlan, artifacts: ArtifactMaterialization): DeploymentSpec {
  const workflowNames = new Map<string, string>();
  const workers = plan.units.map((unit): WorkerSpec => {
    check(
      unit.workerName !== null,
      "missing_worker_mapping",
      "Every Worker unit needs an explicit approved target name.",
    );
    const bundle = artifacts.bundles.find((item) => item.bundleId === unit.workerBundle.id)!;
    const requiredExports = unit.components.flatMap((component) =>
      component.exportName === null ? [] : [component.exportName],
    );
    check(
      requiredExports.every((name) => bundle.exports.includes(name)),
      "missing_class_export",
      "The prebuilt entry must explicitly export every declared DO and Workflow class.",
    );
    const images = unit.bindings
      .filter((binding) => binding.kind === "container")
      .map((binding) => {
        const reference = binding.reference;
        check(
          reference !== null && "resourceId" in reference,
          "missing_container_mapping",
          "Every container needs a digest-pinned Cloudflare registry mapping.",
        );
        check(
          binding.access === "read-write",
          "unsupported_binding_access",
          "The container lifecycle binding requires read-write intent.",
        );
        return { alias: binding.name, componentId: binding.target, image: reference.resourceId };
      });
    check(
      new Set(images.map((image) => image.componentId)).size === images.length,
      "duplicate_container_alias",
      "This adapter requires one image alias per container component.",
    );
    const bindings: DeployBinding[] = [];
    for (const binding of unit.bindings) {
      const reference = binding.reference;
      check(
        reference !== null,
        "missing_binding_mapping",
        "Every binding must resolve in the approved environment snapshot.",
      );
      if (binding.kind === "container") continue; // Image aliases belong to the hosting DO, not env.
      if (binding.kind === "durable-object" || binding.kind === "workflow") {
        check(
          binding.access === "read-write",
          "unsupported_binding_access",
          "Native class bindings do not enforce read-only/write-only RPC capabilities.",
        );
        const component = unit.components.find((item) => item.id === binding.target)!;
        const className = component.exportName!;
        if (binding.kind === "durable-object") {
          const imageAliases = images
            .filter(
              (image) =>
                unit.components.find((item) => item.id === image.componentId)!.hostComponentId ===
                component.id,
            )
            .map((image) => image.alias);
          bindings.push({
            name: binding.name,
            kind: binding.kind,
            logicalId: component.id,
            className,
            imageAliases,
          });
        } else {
          check(
            "resourceId" in reference && physicalWorkflow.test(reference.resourceId),
            "invalid_workflow_mapping",
            "A native Workflow needs a valid environment-specific physical name.",
          );
          const owner = workflowNames.get(reference.resourceId);
          check(
            owner === undefined || owner === component.id,
            "duplicate_workflow_mapping",
            "Independent Workflow components cannot share one account-global name.",
          );
          workflowNames.set(reference.resourceId, component.id);
          bindings.push({
            name: binding.name,
            kind: binding.kind,
            logicalId: component.id,
            className,
            workflowName: reference.resourceId,
          });
        }
        continue;
      }
      if (binding.kind === "secret") {
        check(
          "storeId" in reference && "secretName" in reference && binding.access === "read",
          "invalid_secret_mapping",
          "Secrets must be existing read-only native references.",
        );
        bindings.push({
          name: binding.name,
          kind: "secret",
          storeId: reference.storeId,
          secretName: reference.secretName,
        });
        continue;
      }
      check(
        ["r2", "d1", "kv", "queue", "service"].includes(binding.kind) && "resourceId" in reference,
        "unsupported_binding",
        "The provider adapter cannot lower this binding kind.",
      );
      const kind = binding.kind as "r2" | "d1" | "kv" | "queue" | "service";
      check(
        kind === "queue" ? binding.access === "write" : binding.access === "read-write",
        "unsupported_binding_access",
        "Native resource bindings cannot enforce this narrower requested access mode; use a qualified capability broker.",
      );
      const id = reference.resourceId;
      const valid =
        kind === "r2"
          ? /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(id)
          : kind === "d1"
            ? uuid.test(id)
            : kind === "service"
              ? workerName.test(id)
              : opaqueId.test(id);
      check(
        valid,
        "invalid_resource_mapping",
        "Use a bucket/Worker name or an exact database/namespace/queue ID for this lookup.",
      );
      const managed =
        kind === "service"
          ? plan.units.find((candidate) => candidate.workerName === id)
          : undefined;
      check(
        managed?.id !== unit.id,
        "unsupported_self_binding",
        "Self-service bindings require a separately qualified adapter shape.",
      );
      check(
        managed === undefined || unit.dependsOn.includes(managed.id),
        "missing_unit_dependency",
        "A managed service binding must name its Worker dependency.",
      );
      bindings.push({
        name: binding.name,
        kind,
        resourceId: id,
        managedUnitId: managed?.id ?? null,
      });
    }
    for (const dependency of unit.dependsOn) {
      check(
        bindings.some(
          (binding) => binding.kind === "service" && binding.managedUnitId === dependency,
        ),
        "unsupported_unit_dependency",
        "In v1, cross-unit ordering must be represented by an explicit managed service binding.",
      );
    }
    const entryDirectory = path.posix.dirname(bundle.index.entrypoint);
    const rules = bundle.index.files
      .filter((file) => file.path !== bundle.index.entrypoint)
      .map((file) => {
        const globs = [path.posix.relative(entryDirectory, file.path)];
        if (file.kind === "esm") return { globs };
        return {
          globs,
          type: ({ text: "Text", data: "Data", wasm: "CompiledWasm" } as const)[file.kind],
        };
      });
    return {
      unitId: unit.id,
      logicalId: unit.workerComponentId,
      workerName: unit.workerName,
      bundleId: bundle.bundleId,
      main: bundle.main,
      rules,
      compatibilityDate: unit.compatibilityDate,
      compatibilityFlags: [...unit.compatibilityFlags],
      dependsOn: [...unit.dependsOn],
      images,
      bindings,
    };
  });
  const ordered: WorkerSpec[] = [];
  const add = (worker: WorkerSpec): void => {
    if (ordered.includes(worker)) return;
    for (const dependency of worker.dependsOn)
      add(workers.find((item) => item.unitId === dependency)!);
    ordered.push(worker);
  };
  for (const worker of workers) add(worker);
  return {
    providerVersion: ALCHEMY_PROVIDER_VERSION,
    manifestDigest: plan.manifestDigest,
    planDigest: plan.digest,
    accountId: plan.accountId,
    stack: plan.alchemy.stack,
    stage: plan.alchemy.stage,
    workers: ordered,
  };
}

/** A matching plan digest establishes integrity only. It is never a clearance or deployment authorization. */
export async function prepareDeployment(
  input: PrepareDeploymentInput,
): Promise<PreparedDeployment> {
  const sealed = await verifyFlightManifest(input.manifest);
  const environment = parseFlightEnvironment(input.environment);
  const plan = await planManifestLeg(sealed, environment, input.legId);
  check(
    plan.digest === input.expectedPlanDigest,
    "leg_plan_digest_mismatch",
    "The environment leg plan differs from the expected sealed plan.",
  );
  const nodeCompatible = new Set<string>();
  for (const unit of sealed.manifest.units) {
    if (unit.compatibilityFlags.includes("nodejs_compat")) {
      for (const component of sealed.manifest.components.filter((item) => item.unitId === unit.id))
        nodeCompatible.add(component.bundleId);
    }
  }
  const artifacts = await materializeArtifacts(
    input.artifactRoot,
    sealed.manifest.bundles,
    input.bundles,
    nodeCompatible,
  );
  try {
    const spec = lower(plan, artifacts);
    const handle = Object.freeze({
      manifestDigest: sealed.digest,
      planDigest: plan.digest,
      dispatchEnabled: false as const,
      observedProviderState: false as const,
    }) as PreparedDeployment;
    prepared.set(handle, { spec, plan, artifacts });
    return handle;
  } catch (error) {
    await disposeMaterialization(artifacts.directory);
    throw error;
  }
}

function state(handle: PreparedDeployment): PreparedState {
  const value = prepared.get(handle);
  check(
    value !== undefined,
    "unverified_deployment",
    "Use an active handle returned by prepareDeployment; fabricated or disposed plans are not accepted.",
  );
  return value;
}

export function describeDeployment(handle: PreparedDeployment): {
  spec: DeploymentSpec;
  plan: ManifestLegPlan;
} {
  const value = state(handle);
  return structuredClone({ spec: value.spec, plan: value.plan });
}

export async function verifyPreparedDeployment(handle: PreparedDeployment): Promise<void> {
  const value = state(handle);
  check(
    value.plan.digest === handle.planDigest && value.spec.manifestDigest === handle.manifestDigest,
    "leg_plan_digest_mismatch",
    "The prepared deployment identity changed.",
  );
  const { digest: sealedDigest, ...content } = value.plan;
  check(
    (await digest(content)) === sealedDigest,
    "leg_plan_digest_mismatch",
    "The prepared plan changed.",
  );
  await verifyMaterialization(value.artifacts);
}

export async function disposePreparedDeployment(handle: PreparedDeployment): Promise<void> {
  const value = state(handle);
  prepared.delete(handle);
  await disposeMaterialization(value.artifacts.directory);
}
