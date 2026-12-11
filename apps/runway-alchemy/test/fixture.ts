import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import {
  type FlightEnvironment,
  type FlightManifest,
  planManifestLeg,
  sealFlightManifest,
} from "../../../packages/delivery/src/flight-manifest.ts";
import {
  type ArtifactFileKind,
  type ArtifactIndex,
  bytesDigest,
  type LocalBundle,
  sealArtifactIndex,
} from "../src/artifacts.ts";
import {
  disposePreparedDeployment,
  type PreparedDeployment,
  prepareDeployment,
} from "../src/deployment.ts";

export const accountId = "a".repeat(32);
export const indexMediaType = "application/vnd.runway.artifact-index.v1+json";
export const workerSource = `
import { DurableObject, WorkflowEntrypoint } from "cloudflare:workers";
import message from "./message.txt";
import wasm from "./code.wasm";
import { answer } from "./lib/answer.js";
export class BuildDO extends DurableObject {}
export class ReleaseFlow extends WorkflowEntrypoint {}
export default { fetch() { return new Response(message + answer + String(wasm)); } };
`;

export async function fixture(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), "runway-artifact-test-"));
  const handles = new Set<PreparedDeployment>();
  t.after(async () => {
    for (const handle of handles) await disposePreparedDeployment(handle);
    await rm(root, { force: true, recursive: true });
  });
  const locals: LocalBundle[] = [];
  const manifest: FlightManifest = {
    schema: "runway.flight-manifest/v1",
    workspaceId: "workspace",
    systemId: "runway",
    source: {
      repositoryId: "source",
      revision: "b".repeat(40),
      treeDigest: bytesDigest("source tree fixture"),
    },
    build: {
      id: "build",
      recipeDigest: bytesDigest("recipe fixture"),
      toolchainDigest: bytesDigest("toolchain fixture"),
    },
    bundles: [],
    components: [
      {
        id: "api",
        package: "@runway/api",
        kind: "worker",
        bundleId: "api-bundle",
        unitId: "api-unit",
        exportName: null,
        hostComponentId: null,
      },
      {
        id: "build-do",
        package: "@runway/build-do",
        kind: "durable-object",
        bundleId: "do-bundle",
        unitId: "api-unit",
        exportName: "BuildDO",
        hostComponentId: null,
      },
      {
        id: "release-flow",
        package: "@runway/release-flow",
        kind: "workflow",
        bundleId: "flow-bundle",
        unitId: "api-unit",
        exportName: "ReleaseFlow",
        hostComponentId: null,
      },
      {
        id: "build-container",
        package: "@runway/build-container",
        kind: "container",
        bundleId: "container-bundle",
        unitId: "api-unit",
        exportName: null,
        hostComponentId: "build-do",
      },
    ],
    units: [
      {
        id: "api-unit",
        workerComponentId: "api",
        componentIds: ["api", "build-do", "release-flow", "build-container"],
        dependsOn: [],
        compatibilityDate: "2026-12-01",
        compatibilityFlags: [],
      },
    ],
    bindings: [
      {
        unitId: "api-unit",
        name: "BUILD",
        kind: "durable-object",
        target: "build-do",
        access: "read-write",
      },
      {
        unitId: "api-unit",
        name: "RELEASE",
        kind: "workflow",
        target: "release-flow",
        access: "read-write",
      },
      {
        unitId: "api-unit",
        name: "BUILD_IMAGE",
        kind: "container",
        target: "build-container",
        access: "read-write",
      },
      {
        unitId: "api-unit",
        name: "DEPLOY_KEY",
        kind: "secret",
        target: "deploy-key",
        access: "read",
      },
      { unitId: "api-unit", name: "BUNDLES", kind: "r2", target: "bundles", access: "read-write" },
      { unitId: "api-unit", name: "RECORDS", kind: "d1", target: "records", access: "read-write" },
      { unitId: "api-unit", name: "CACHE", kind: "kv", target: "cache", access: "read-write" },
      { unitId: "api-unit", name: "EVENTS", kind: "queue", target: "events", access: "write" },
      {
        unitId: "api-unit",
        name: "VERIFY",
        kind: "service",
        target: "verify",
        access: "read-write",
      },
    ],
  };
  const imageDigest = bytesDigest(
    "Synthetic OCI digest fixture; registry bytes are not observed by offline preparation.",
  );
  manifest.bundles.push({
    id: "container-bundle",
    kind: "container",
    entrypoint: null,
    digest: imageDigest,
    mediaType: "application/vnd.oci.image.manifest.v1+json",
  });
  const environment: FlightEnvironment = {
    workspaceId: "workspace",
    systemId: "runway",
    id: "preview",
    revision: bytesDigest("environment revision"),
    accountId,
    ownershipEpoch: 7,
    configurationDigest: bytesDigest("trusted configuration"),
    alchemy: { stack: "runway", stage: "preview", providerVersion: "2.0.0-beta.88" },
    unitNames: [{ unitId: "api-unit", workerName: "runway-preview-api" }],
    resources: [
      {
        requirementId: "release-flow",
        kind: "workflow",
        accountId,
        resourceId: "runway-preview-release",
      },
      {
        requirementId: "build-container",
        kind: "container",
        accountId,
        resourceId: `registry.cloudflare.com/${accountId}/runway-build@${imageDigest}`,
      },
      { requirementId: "bundles", kind: "r2", accountId, resourceId: "runway-preview-bundles" },
      {
        requirementId: "records",
        kind: "d1",
        accountId,
        resourceId: "12345678-1234-1234-1234-123456789abc",
      },
      { requirementId: "cache", kind: "kv", accountId, resourceId: "c".repeat(32) },
      { requirementId: "events", kind: "queue", accountId, resourceId: "d".repeat(32) },
      { requirementId: "verify", kind: "service", accountId, resourceId: "verify-preview" },
    ],
    secrets: [
      {
        requirementId: "deploy-key",
        kind: "secrets-store",
        accountId,
        storeId: "e".repeat(32),
        secretName: "preview-deploy-key",
        rotationRevision: "rotation-1",
        semantics: "mutable-slot",
      },
    ],
  };

  async function bundle(
    id: string,
    kind: "worker" | "module",
    files: Record<string, { kind: ArtifactFileKind; content: string | Uint8Array }>,
    entrypoint = "entry.js",
  ) {
    const directory = id;
    const index: ArtifactIndex = {
      schema: "runway.artifact-index/v1",
      kind,
      entrypoint,
      files: Object.entries(files).map(([filename, file]) => ({
        path: filename,
        digest: bytesDigest(file.content),
        kind: file.kind,
      })),
    };
    for (const [filename, file] of Object.entries(files)) {
      const target = path.join(root, directory, filename);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.content);
    }
    const sealedIndex = await sealArtifactIndex(index);
    const previous = manifest.bundles.findIndex((item) => item.id === id);
    const value = { id, kind, digest: sealedIndex.digest, entrypoint, mediaType: indexMediaType };
    if (previous >= 0) manifest.bundles[previous] = value;
    else manifest.bundles.push(value);
    const localPrevious = locals.findIndex((item) => item.bundleId === id);
    const local = { bundleId: id, directory, index: sealedIndex.index };
    if (localPrevious >= 0) locals[localPrevious] = local;
    else locals.push(local);
  }
  await bundle("api-bundle", "worker", {
    "entry.js": { kind: "esm", content: workerSource },
    "lib/answer.js": { kind: "esm", content: "export const answer = 42;" },
    "message.txt": { kind: "text", content: "Runway " },
    "code.wasm": { kind: "wasm", content: new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]) },
    "opaque.bin": { kind: "data", content: new Uint8Array([1, 2, 3]) },
  });
  await bundle("do-bundle", "module", {
    "entry.js": {
      kind: "esm",
      content:
        'import { DurableObject } from "cloudflare:workers"; export class BuildDO extends DurableObject {}',
    },
  });
  await bundle("flow-bundle", "module", {
    "entry.js": {
      kind: "esm",
      content:
        'import { WorkflowEntrypoint } from "cloudflare:workers"; export class ReleaseFlow extends WorkflowEntrypoint {}',
    },
  });

  async function input(target: FlightEnvironment = environment) {
    const sealed = await sealFlightManifest(manifest);
    const plan = await planManifestLeg(sealed, target, "leg-preview");
    return {
      manifest: sealed,
      environment: target,
      legId: "leg-preview",
      expectedPlanDigest: plan.digest,
      artifactRoot: root,
      bundles: locals,
    };
  }
  async function prepare(target: FlightEnvironment = environment) {
    const handle = await prepareDeployment(await input(target));
    handles.add(handle);
    return handle;
  }
  async function dispose(handle: PreparedDeployment) {
    handles.delete(handle);
    await disposePreparedDeployment(handle);
  }
  return { root, manifest, environment, locals, bundle, input, prepare, dispose };
}
