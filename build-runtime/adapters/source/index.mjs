import {
  canonical,
  identifier,
  validateDraft,
  validateExecute,
  validateResolvedOperation,
} from "../../src/core.mjs";
import {
  assertSource,
  exactSource,
  hashBytes,
  publicFile,
  readJsonBounded,
  SourceAdapterError,
  snapshotHandle,
  sourceText,
  validateSnapshotHandle,
  validateSourceIdentity,
  verifyCommit,
  verifyFile,
  verifyPlan,
  verifySnapshotRecord,
} from "./snapshot.mjs";

export { createNativeSourceClient } from "./native-client.mjs";
export { createRecipeCatalog } from "./recipes.mjs";
export { verifySnapshotRecord } from "./snapshot.mjs";
export { createR2SnapshotStore, createRetainedSourceProvider } from "./storage.mjs";

async function mapBounded(values, concurrency, fn) {
  const output = Array.from({ length: values.length });
  let next = 0,
    failure;
  const workers = Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (!failure && next < values.length) {
      const index = next++;
      try {
        output[index] = await fn(values[index], index);
      } catch (error) {
        failure ??= error;
      }
    }
  });
  await Promise.all(workers);
  if (failure) throw failure;
  return output;
}

// Public HTTP requires an explicit auth boundary. Trusted internal bindings may
// supply their separately enforced authorizeRequest callback. Direct methods are
// for trusted server composition only, never a replacement for ingress auth.
export function bearerAuthorization(token) {
  const valid =
    typeof token === "string" &&
    token.length >= 32 &&
    token.length <= 8192 &&
    [...token].every((character) => {
      const code = character.charCodeAt(0);
      return code > 0x20 && code !== 0x7f;
    });
  return async (request) => {
    assertSource(
      valid,
      "ADAPTER_AUTH_UNCONFIGURED",
      "Source adapter ingress authorization is not configured.",
      503,
    );
    const header = request.headers.get("Authorization") || "";
    assertSource(
      header.length <= 8200,
      "UNAUTHORIZED",
      "Source adapter credentials are invalid.",
      401,
    );
    const encoder = new TextEncoder();
    const [actual, expected] = await Promise.all([
      hashBytes(encoder.encode(header)),
      hashBytes(encoder.encode(`Bearer ${token}`)),
    ]);
    let difference = actual.length ^ expected.length;
    for (let i = 0; i < expected.length; i++)
      difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
    assertSource(difference === 0, "UNAUTHORIZED", "Source adapter credentials are invalid.", 401);
    return true;
  };
}

export function createSourceAdapter({
  workspaceId,
  sourceAuthority,
  source,
  recipes,
  snapshots,
  authorizeRequest,
  fileConcurrency = 8,
} = {}) {
  assertSource(
    Number.isSafeInteger(fileConcurrency) && fileConcurrency >= 1 && fileConcurrency <= 16,
    "SOURCE_CONFIGURATION",
    "Source file concurrency must be 1–16.",
    503,
  );
  function workspace(value) {
    assertSource(
      workspaceId && sourceAuthority,
      "SOURCE_UNCONFIGURED",
      "Source adapter workspace and authority are unconfigured.",
      503,
    );
    identifier(workspaceId, "configured workspaceId");
    sourceText(sourceAuthority, "source authority", 512);
    assertSource(
      value === workspaceId,
      "WORKSPACE_MISMATCH",
      "Source adapter workspace does not match its trusted configuration.",
      403,
    );
  }
  function provider() {
    assertSource(
      source && typeof source.dispatch === "function",
      "SOURCE_UNCONFIGURED",
      "Native Source acquisition is not configured.",
      503,
    );
    return source;
  }
  function storage() {
    assertSource(
      snapshots && typeof snapshots.get === "function" && typeof snapshots.put === "function",
      "SNAPSHOT_STORAGE_UNCONFIGURED",
      "Retained snapshot storage is unconfigured.",
      503,
    );
    return snapshots;
  }
  async function catalog() {
    const value = await recipes;
    assertSource(
      value && typeof value.resolve === "function" && typeof value.assertRepository === "function",
      "RECIPE_UNAVAILABLE",
      "Deployment-owned immutable recipes are unconfigured.",
      503,
    );
    return value;
  }
  async function acquisition(requested) {
    const revision = /^[a-fA-F0-9]{40}$/.test(requested.revision)
      ? requested.revision.toLowerCase()
      : requested.revision;
    const request = { ...requested, revision };
    const plan = await provider().dispatch("acquire_plan", {
      repositoryId: request.repositoryId,
      revision,
      paths: [],
    });
    return { plan, identity: await verifyPlan(plan, request) };
  }
  async function currentSource(expected) {
    const { identity } = await acquisition(expected);
    assertSource(
      canonical(identity) === canonical(expected),
      "SOURCE_MISMATCH",
      "Source no longer serves the exact admitted snapshot.",
      409,
    );
  }
  async function resolveBuildSpec(input) {
    exactSource(input, ["workspaceId", "requestedSpec"], "build recipe request");
    workspace(input.workspaceId);
    const requestedSpec = validateDraft(input.requestedSpec),
      registry = await catalog();
    registry.assertAllowed({ workspaceId, requestedSpec });
    const { identity } = await acquisition(requestedSpec.source);
    return { spec: registry.resolve({ workspaceId, requestedSpec, source: identity }) };
  }
  async function validateSnapshot(input) {
    exactSource(input, ["workspaceId", "source"], "snapshot validation request");
    workspace(input.workspaceId);
    const expected = validateSourceIdentity(input.source),
      registry = await catalog();
    registry.assertRepository({ workspaceId, repositoryId: expected.repositoryId });
    storage();
    const { plan, identity } = await acquisition(expected);
    assertSource(
      canonical(identity) === canonical(expected),
      "SOURCE_MISMATCH",
      "Source metadata does not match the admitted snapshot.",
      409,
    );
    const files = await mapBounded(plan.files, fileConcurrency, async (expectedFile) => {
      const read = await provider().dispatch("file_read", {
        repositoryId: identity.repositoryId,
        revision: identity.revision,
        path: expectedFile.path,
      });
      assertSource(
        read.repositoryId === identity.repositoryId && read.revision === identity.revision,
        "SOURCE_MISMATCH",
        "File read belongs to another repository or revision.",
        409,
      );
      const file = { ...publicFile(read), content: read.content };
      return verifyFile(file, expectedFile);
    });
    const readCommit = await provider().dispatch("git_object_read", {
      repositoryId: identity.repositoryId,
      oid: identity.revision,
    });
    assertSource(
      readCommit.repositoryId === identity.repositoryId,
      "SOURCE_MISMATCH",
      "Commit belongs to another repository.",
      409,
    );
    const commit = {
      oid: readCommit.oid,
      type: readCommit.type,
      digest: readCommit.digest,
      size: readCommit.size,
      bodyBase64: readCommit.bodyBase64,
    };
    await verifyCommit(commit, identity);
    const provenance =
      typeof source.provenance === "function"
        ? await source.provenance(identity)
        : {
            kind: "native-source-acquisition",
            authorizationMode: "source-provider",
            sourceAuthority,
          };
    const record = {
      schemaVersion: 1,
      workspaceId,
      sourceAuthority,
      source: identity,
      files: files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
      commit,
      provenance,
    };
    await verifySnapshotRecord(record, expected);
    const handle = await snapshotHandle(record);
    await storage().put(handle, record);
    const retained = await storage().get(handle);
    assertSource(
      retained && (await snapshotHandle(retained)) === handle,
      "SNAPSHOT_STORAGE_UNAVAILABLE",
      "Verified source has no matching retained snapshot readback.",
      503,
    );
    await verifySnapshotRecord(retained, expected);
    // Reauthorize after concurrent file reads and retained-byte I/O. No request
    // cache or immutable handle substitutes for current provider authorization.
    await currentSource(expected);
    return { verified: true, snapshot: JSON.parse(canonical(expected)), snapshotHandle: handle };
  }
  async function readSnapshot(input) {
    exactSource(input, ["workspaceId", "snapshotHandle"], "snapshot read request");
    workspace(input.workspaceId);
    validateSnapshotHandle(input.snapshotHandle);
    const record = await storage().get(input.snapshotHandle);
    assertSource(record, "SNAPSHOT_NOT_FOUND", "Retained snapshot is unavailable.", 404);
    assertSource(
      record.workspaceId === workspaceId && record.sourceAuthority === sourceAuthority,
      "WORKSPACE_MISMATCH",
      "Retained snapshot belongs to another workspace or Source authority.",
      403,
    );
    (await catalog()).assertRepository({ workspaceId, repositoryId: record.source?.repositoryId });
    await verifySnapshotRecord(record);
    assertSource(
      (await snapshotHandle(record)) === input.snapshotHandle,
      "SOURCE_CORRUPT",
      "Snapshot handle does not bind the retained bytes.",
      409,
    );
    await currentSource(record.source);
    return JSON.parse(canonical(record));
  }
  async function readRecipe(input) {
    exactSource(input, ["workspaceId", "recipeDigest"], "recipe read request");
    workspace(input.workspaceId);
    return (await catalog()).read(input);
  }
  async function resolveOperation(input) {
    exactSource(input, ["workspaceId", "operation"], "operation recipe request");
    workspace(input.workspaceId);
    const registry = await catalog(),
      adapters = registry.executorAdapters();
    assertSource(
      adapters.length > 0,
      "OPERATION_RECIPE_UNCONFIGURED",
      "A qualified immutable executor registry is required.",
      503,
    );
    await validateExecute(input.operation, workspaceId, adapters);
    const { subject } = input.operation;
    const selected = registry.operation({
      workspaceId,
      specification: subject.specification,
      repositoryId: subject.candidate.repositoryId,
    });
    assertSource(
      selected.configurationDigest === subject.configurationDigest,
      "BINDING_MISMATCH",
      "The admitted configuration differs from the immutable specification recipe.",
      409,
    );
    const { spec } = await resolveBuildSpec({
      workspaceId,
      requestedSpec: {
        source: {
          repositoryId: subject.candidate.repositoryId,
          revision: subject.candidate.headRevision,
          manifestDigest: subject.candidate.treeDigest,
        },
        targets: selected.targets,
        profileId: selected.profileId,
        plugins: selected.plugins,
      },
    });
    const result = {
      spec,
      binding: {
        subjectDigest: input.operation.subjectDigest,
        specification: subject.specification,
        buildRecipeDigest: spec.recipeDigest,
        configurationDigest: spec.configurationDigest,
        sourceManifestDigest: spec.source.manifestDigest,
        immutable: true,
      },
    };
    validateResolvedOperation(result, input.operation);
    return result;
  }
  const routes = new Map([
    ["/v1/build-specs/resolve", resolveBuildSpec],
    ["/v1/snapshots/validate", validateSnapshot],
    ["/v1/snapshots/read", readSnapshot],
    ["/v1/operations/resolve", resolveOperation],
    ["/v1/recipes/read", readRecipe],
  ]);
  return Object.freeze({
    resolveBuildSpec,
    validateSnapshot,
    readSnapshot,
    resolveOperation,
    readRecipe,
    async fetch(request) {
      const headers = { "Content-Type": "application/json", "Cache-Control": "private, no-store" };
      try {
        assertSource(
          typeof authorizeRequest === "function",
          "ADAPTER_AUTH_UNCONFIGURED",
          "Source adapter ingress authorization is unconfigured.",
          503,
        );
        assertSource(
          (await authorizeRequest(request)) === true,
          "UNAUTHORIZED",
          "Source adapter request was not authorized.",
          401,
        );
        const url = new URL(request.url),
          route = routes.get(url.pathname);
        assertSource(
          route && !url.search,
          "NOT_FOUND",
          "Source compatibility endpoint is unavailable.",
          404,
        );
        assertSource(request.method === "POST", "METHOD_NOT_ALLOWED", "Use POST.", 405);
        assertSource(
          request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() ===
            "application/json",
          "UNSUPPORTED_MEDIA_TYPE",
          "Use application/json.",
          415,
        );
        const body = await readJsonBounded(request.body, 128 * 1024, "adapter request");
        return new Response(JSON.stringify(await route(body)), { status: 200, headers });
      } catch (error) {
        const known = error instanceof SourceAdapterError || error?.name === "DomainError";
        return new Response(
          JSON.stringify({
            error: {
              code: known ? error.code : "SOURCE_UNAVAILABLE",
              message: known ? error.message : "Source compatibility operation did not complete.",
            },
          }),
          { status: known ? error.status : 503, headers },
        );
      }
    },
  });
}
