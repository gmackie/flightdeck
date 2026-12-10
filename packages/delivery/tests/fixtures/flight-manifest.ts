import type { FlightEnvironment, FlightManifest } from "../../src/flight-manifest.ts";

export const h = (character: string) => `sha256:${character.repeat(64)}`;
/** Synthetic hashes for contract tests, never a deployable release. */
export function manifestFixture(): FlightManifest {
  return {
    schema: "runway.flight-manifest/v1",
    workspaceId: "acme",
    systemId: "payments",
    source: { repositoryId: "repo-payments", revision: "a".repeat(40), treeDigest: h("b") },
    build: { id: "build-1", recipeDigest: h("c"), toolchainDigest: h("d") },
    bundles: [
      {
        id: "api-bundle",
        kind: "worker",
        digest: h("1"),
        entrypoint: "worker.mjs",
        mediaType: "application/vnd.runway.artifact-index.v1+json",
      },
      {
        id: "state-module",
        kind: "module",
        digest: h("2"),
        entrypoint: "state.mjs",
        mediaType: "application/vnd.runway.artifact-index.v1+json",
      },
      {
        id: "flow-module",
        kind: "module",
        digest: h("3"),
        entrypoint: "flow.mjs",
        mediaType: "application/vnd.runway.artifact-index.v1+json",
      },
      {
        id: "task-image",
        kind: "container",
        digest: h("4"),
        entrypoint: null,
        mediaType: "application/vnd.oci.image.manifest.v1+json",
      },
      {
        id: "web-bundle",
        kind: "worker",
        digest: h("5"),
        entrypoint: "web.mjs",
        mediaType: "application/vnd.runway.artifact-index.v1+json",
      },
    ],
    components: [
      {
        id: "api",
        package: "@acme/api",
        kind: "worker",
        bundleId: "api-bundle",
        unitId: "api-unit",
        exportName: null,
        hostComponentId: null,
      },
      {
        id: "state",
        package: "@acme/state",
        kind: "durable-object",
        bundleId: "state-module",
        unitId: "api-unit",
        exportName: "PaymentState",
        hostComponentId: null,
      },
      {
        id: "flow",
        package: "@acme/flow",
        kind: "workflow",
        bundleId: "flow-module",
        unitId: "api-unit",
        exportName: "PaymentWorkflow",
        hostComponentId: null,
      },
      {
        id: "task",
        package: "@acme/task",
        kind: "container",
        bundleId: "task-image",
        unitId: "api-unit",
        exportName: null,
        hostComponentId: "state",
      },
      {
        id: "web",
        package: "@acme/web",
        kind: "worker",
        bundleId: "web-bundle",
        unitId: "web-unit",
        exportName: null,
        hostComponentId: null,
      },
    ],
    units: [
      {
        id: "api-unit",
        workerComponentId: "api",
        componentIds: ["api", "state", "flow", "task"],
        dependsOn: [],
        compatibilityDate: "2026-12-01",
        compatibilityFlags: ["nodejs_compat"],
      },
      {
        id: "web-unit",
        workerComponentId: "web",
        componentIds: ["web"],
        dependsOn: ["api-unit"],
        compatibilityDate: "2026-12-01",
        compatibilityFlags: [],
      },
    ],
    bindings: [
      {
        unitId: "web-unit",
        name: "API",
        kind: "service",
        target: "api-unit",
        access: "read-write",
      },
      {
        unitId: "api-unit",
        name: "STATE",
        kind: "durable-object",
        target: "state",
        access: "read-write",
      },
      { unitId: "api-unit", name: "FLOW", kind: "workflow", target: "flow", access: "read-write" },
      {
        unitId: "api-unit",
        name: "TASK_IMAGE",
        kind: "container",
        target: "task",
        access: "read-write",
      },
      {
        unitId: "api-unit",
        name: "PAYMENTS_TOKEN",
        kind: "secret",
        target: "payments-token",
        access: "read",
      },
      {
        unitId: "api-unit",
        name: "ARTIFACTS",
        kind: "r2",
        target: "artifacts",
        access: "read-write",
      },
    ],
  };
}
export function environmentFixture(): FlightEnvironment {
  return {
    workspaceId: "acme",
    systemId: "payments",
    id: "staging",
    revision: h("6"),
    accountId: "a".repeat(32),
    ownershipEpoch: 2,
    configurationDigest: h("7"),
    alchemy: { stack: "payments", stage: "staging", providerVersion: "2.0.0-beta.88" },
    unitNames: [
      { unitId: "api-unit", workerName: "payments-api-staging" },
      { unitId: "web-unit", workerName: "payments-web-staging" },
    ],
    resources: [
      {
        requirementId: "flow",
        kind: "workflow",
        accountId: "a".repeat(32),
        resourceId: "payments-workflow-staging",
      },
      {
        requirementId: "artifacts",
        kind: "r2",
        accountId: "a".repeat(32),
        resourceId: "payments-artifacts-staging",
      },
      {
        requirementId: "task",
        kind: "container",
        accountId: "a".repeat(32),
        resourceId: `registry.cloudflare.com/${"a".repeat(32)}/payments-task@${h("4")}`,
      },
      {
        requirementId: "api-unit",
        kind: "service",
        accountId: "a".repeat(32),
        resourceId: "payments-api-staging",
      },
    ],
    secrets: [
      {
        requirementId: "payments-token",
        kind: "secrets-store",
        accountId: "a".repeat(32),
        storeId: "b".repeat(32),
        secretName: "payments-staging-token-r004",
        rotationRevision: "r004",
        semantics: "mutable-slot",
      },
    ],
  };
}
