import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { verifySourceExport } from "../adapters/source/export-record.mjs";
import {
  bearerAuthorization,
  createNativeSourceClient,
  createR2SnapshotStore,
  createRecipeCatalog,
  createRetainedSourceProvider,
  createSourceAdapter,
} from "../adapters/source/index.mjs";
import {
  publicFile,
  SOURCE_LIMITS,
  snapshotHandle,
  sourcePath,
  validateManifest,
  verifyPlan,
  verifySnapshotRecord,
} from "../adapters/source/snapshot.mjs";
import { sha256 } from "../src/core.mjs";
import { subject as executorSubject } from "./fixtures.mjs";

// Generated with the native Source sourceFile/sourceCommit/sourceDigest code.
// It is a content-format oracle, not a hosted authorization/retention receipt.
const golden = JSON.parse(
  await readFile(new URL("./source-native-golden.json", import.meta.url), "utf8"),
);
const clone = (value) => structuredClone(value);
const digest = (digit) => `sha256:${digit.repeat(64)}`;
const code = (wanted) => (error) => error.code === wanted;
function plan(record = golden) {
  return {
    repositoryId: record.source.repositoryId,
    revision: record.source.revision,
    treeOid: record.source.treeOid,
    manifestDigest: record.source.manifestDigest,
    paths: [],
    files: record.files.map(publicFile),
    selectedCount: record.source.fileCount,
    totalFiles: record.source.fileCount,
    selectedBytes: record.source.totalBytes,
    totalBytes: record.source.totalBytes,
    completeSnapshot: true,
    missingPaths: [],
    mode: "full-snapshot",
    historyComplete: false,
  };
}
function recipe(overrides = {}) {
  return {
    schemaVersion: 1,
    id: "source-test",
    workspaceId: golden.workspaceId,
    repositoryId: golden.source.repositoryId,
    profileId: "balanced",
    command: "test",
    bazelVersion: "9.3.3",
    bazelBinaryDigest: digest("1"),
    toolchainImageDigest: digest("2"),
    allowedTargets: ["//...", "//:hello"],
    plugins: [
      { id: "bep", version: "1" },
      { id: "artifact-manifest", version: "1" },
    ],
    options: { compilationMode: "fastbuild", remoteDownloadOutputs: "toplevel", keepGoing: true },
    limits: { timeoutSeconds: 120, maxAttempts: 1 },
    configuration: {
      schemaVersion: 1,
      platform: "linux-x86_64",
      network: "disabled",
      environment: {},
    },
    ...overrides,
  };
}
function draft(overrides = {}) {
  return {
    source: { repositoryId: golden.source.repositoryId, revision: "HEAD" },
    profileId: "balanced",
    targets: ["//..."],
    plugins: ["bep", "artifact-manifest"],
    ...overrides,
  };
}
function memoryStore() {
  const records = new Map();
  return {
    records,
    async put(handle, record) {
      records.set(handle, clone(record));
    },
    async get(handle) {
      return clone(records.get(handle) ?? null);
    },
  };
}
function native(record = golden) {
  const state = { calls: [], allowed: true, active: 0, peak: 0, delay: false };
  return {
    state,
    async dispatch(operation, args) {
      state.calls.push({ operation, args: clone(args) });
      if (!state.allowed)
        throw Object.assign(new Error("Source owner access revoked"), {
          code: "SOURCE_AUTHORIZATION_REQUIRED",
          status: 403,
        });
      if (operation === "acquire_plan") return plan(record);
      if (operation === "git_object_read")
        return { repositoryId: record.source.repositoryId, ...clone(record.commit) };
      if (operation === "file_read") {
        state.active++;
        state.peak = Math.max(state.peak, state.active);
        if (state.delay) await new Promise((resolve) => setTimeout(resolve, 2));
        state.active--;
        const file = record.files.find((item) => item.path === args.path);
        return {
          repositoryId: record.source.repositoryId,
          revision: record.source.revision,
          ...clone(file),
        };
      }
      throw new Error("Unexpected operation");
    },
  };
}
async function setup(options = {}) {
  const source = options.source ?? native(),
    snapshots = options.snapshots ?? memoryStore();
  const recipes = options.recipes ?? (await createRecipeCatalog({ recipes: [recipe()] }));
  const adapter = createSourceAdapter({
    workspaceId: golden.workspaceId,
    sourceAuthority: golden.sourceAuthority,
    source,
    snapshots,
    recipes,
    ...options,
  });
  return { adapter, source, snapshots, recipes };
}

test("native Source golden verifies exact Unicode, modes, manifest, tree and commit identities", async () => {
  assert.equal(
    golden.source.manifestDigest,
    "sha256:dab1bb431944592d0501bb899c249440d3224ca3b5fe76032ec11a7547495b75",
  );
  assert.equal(golden.source.treeOid, "d5b39ea0d1c15f2d7d724a4dc65eb7fb2a86f672");
  assert.equal(golden.source.revision, "b4f1420bf1ef4e4a256f6a7c5695619f734e6651");
  await verifySnapshotRecord(golden, golden.source);
  const reordered = clone(golden);
  reordered.files.reverse();
  await verifySnapshotRecord(reordered, golden.source);
  assert.deepEqual(await verifyPlan(plan(), draft().source), golden.source);
  assert.equal(golden.files.find((file) => file.path === "tools/check.sh").mode, "100755");
});

test("recipe resolution pins HEAD once and computes deployment-owned configuration/recipe identities", async () => {
  const { adapter, source } = await setup();
  const resolved = await adapter.resolveBuildSpec({
    workspaceId: golden.workspaceId,
    requestedSpec: draft(),
  });
  assert.deepEqual(resolved.spec.source, golden.source);
  assert.equal(resolved.spec.recipeDigest, await sha256(recipe()));
  assert.equal(resolved.spec.configurationDigest, await sha256(recipe().configuration));
  assert.deepEqual(source.state.calls[0], {
    operation: "acquire_plan",
    args: { repositoryId: golden.source.repositoryId, revision: "HEAD", paths: [] },
  });
  await assert.rejects(
    adapter.resolveBuildSpec({
      workspaceId: golden.workspaceId,
      requestedSpec: { ...draft(), recipeDigest: digest("f") },
    }),
  );
  await assert.rejects(
    adapter.resolveBuildSpec({
      workspaceId: golden.workspaceId,
      requestedSpec: draft({ targets: ["//private:secret"] }),
    }),
    code("RECIPE_UNAVAILABLE"),
  );
  await assert.rejects(
    adapter.resolveBuildSpec({ workspaceId: "other", requestedSpec: draft() }),
    code("WORKSPACE_MISMATCH"),
  );
  const changed = draft();
  changed.source.treeOid = "f".repeat(40);
  await assert.rejects(
    adapter.resolveBuildSpec({ workspaceId: golden.workspaceId, requestedSpec: changed }),
    code("SOURCE_MISMATCH"),
  );
});

test("complete acquisition retains verified bytes, reauthorizes reads and bounds parallel fanout", async () => {
  const { adapter, source, snapshots } = await setup({ fileConcurrency: 2 });
  source.state.delay = true;
  const response = await adapter.validateSnapshot({
    workspaceId: golden.workspaceId,
    source: golden.source,
  });
  assert.equal(response.verified, true);
  assert.deepEqual(response.snapshot, golden.source);
  assert.match(response.snapshotHandle, /^source-snapshot:v1:[a-f0-9]{64}$/);
  assert.equal(source.state.peak, 2);
  assert.equal(snapshots.records.size, 1);
  const record = await adapter.readSnapshot({
    workspaceId: golden.workspaceId,
    snapshotHandle: response.snapshotHandle,
  });
  await verifySnapshotRecord(record, golden.source);
  assert.equal(
    record.files.find((file) => file.path === "hello.txt").content,
    "Hello from Source.\n",
  );
  assert.ok(
    source.state.calls
      .filter((call) => call.operation === "file_read")
      .every((call) => call.args.revision === golden.source.revision),
  );
  source.state.allowed = false;
  await assert.rejects(
    adapter.readSnapshot({
      workspaceId: golden.workspaceId,
      snapshotHandle: response.snapshotHandle,
    }),
    code("SOURCE_AUTHORIZATION_REQUIRED"),
  );
});

test("source and recipes fail closed before execution when configuration or repository policy is absent", async () => {
  const adapter = createSourceAdapter();
  await assert.rejects(
    adapter.resolveBuildSpec({ workspaceId: golden.workspaceId, requestedSpec: draft() }),
    code("SOURCE_UNCONFIGURED"),
  );
  const { adapter: noRecipes } = await setup({ recipes: await createRecipeCatalog() });
  await assert.rejects(
    noRecipes.resolveBuildSpec({ workspaceId: golden.workspaceId, requestedSpec: draft() }),
    code("RECIPE_UNAVAILABLE"),
  );
  await assert.rejects(
    noRecipes.validateSnapshot({ workspaceId: golden.workspaceId, source: golden.source }),
    code("SOURCE_REPOSITORY_NOT_AUTHORIZED"),
  );
  const { adapter: noStorage } = await setup({ snapshots: {} });
  await assert.rejects(
    noStorage.validateSnapshot({ workspaceId: golden.workspaceId, source: golden.source }),
    code("SNAPSHOT_STORAGE_UNCONFIGURED"),
  );
});

test("clipped, scoped, paginated and inconsistent manifests cannot claim completeness", async () => {
  for (const mutation of [
    (value) => value.paths.push("tools"),
    (value) => {
      value.mode = "scoped-snapshot";
    },
    (value) => {
      value.completeSnapshot = false;
    },
    (value) => value.missingPaths.push("missing"),
    (value) => {
      value.hasMore = true;
    },
    (value) => {
      value.nextCursor = "opaque";
    },
    (value) => {
      value.totalFiles++;
    },
    (value) => value.files.pop(),
  ]) {
    const changed = plan();
    mutation(changed);
    await assert.rejects(verifyPlan(changed, draft().source));
  }
  const changed = plan();
  changed.files[0].digest = digest("f");
  await assert.rejects(verifyPlan(changed, draft().source), code("SOURCE_MISMATCH"));
});

test("traversal, .git paths, unsupported modes, collisions and bounds reject before writing", () => {
  for (const path of [
    "../secret",
    "/absolute",
    "a/../b",
    "a\\b",
    ".git/config",
    "A/.Git/hooks",
    "a//b",
    "a\0b",
    "a/",
    "a/./b",
  ]) {
    assert.throws(() => sourcePath(path));
  }
  assert.throws(() => sourcePath("a/".repeat(64) + "b"), code("SOURCE_LIMIT"));
  assert.throws(() => sourcePath("é".repeat(513)), code("SOURCE_LIMIT"));
  const fields = publicFile(golden.files[0]);
  assert.throws(
    () => validateManifest([{ ...fields, mode: "120000" }]),
    code("UNSUPPORTED_SOURCE_MODE"),
  );
  assert.throws(
    () =>
      validateManifest([
        { ...fields, path: "a" },
        { ...fields, path: "a/b" },
      ]),
    code("INVALID_SOURCE_PATH"),
  );
  assert.throws(
    () => validateManifest(Array.from({ length: 513 }, (_, i) => ({ ...fields, path: `f${i}` }))),
    code("SOURCE_LIMIT"),
  );
  assert.throws(() => validateManifest([{ ...fields, size: SOURCE_LIMITS.maxFileBytes + 1 }]));
  assert.throws(
    () =>
      validateManifest(
        Array.from({ length: 17 }, (_, i) => ({
          ...fields,
          path: `f${i}`,
          size: SOURCE_LIMITS.maxFileBytes,
        })),
      ),
    code("SOURCE_LIMIT"),
  );
});

test("same-size byte corruption, mode tampering, missing files and mismatched commit cannot be retained", async () => {
  for (const mutate of [
    (record) => {
      record.files[1].content = record.files[1].content.replace("Hello", "Jello");
    },
    (record) => {
      record.files[2].mode = "100644";
    },
    (record) => {
      record.files.pop();
    },
    (record) => {
      record.commit.bodyBase64 = btoa(
        atob(record.commit.bodyBase64).replace("Source fixture", "Source fixture2"),
      );
    },
  ]) {
    const changed = clone(golden);
    mutate(changed);
    await assert.rejects(verifySnapshotRecord(changed, golden.source));
  }
  const broken = native();
  const dispatch = broken.dispatch;
  broken.dispatch = async (operation, args) => {
    const result = await dispatch(operation, args);
    if (operation === "file_read" && args.path === "hello.txt")
      result.content = "Jello from Source.\n";
    return result;
  };
  const { adapter, snapshots } = await setup({ source: broken });
  await assert.rejects(
    adapter.validateSnapshot({ workspaceId: golden.workspaceId, source: golden.source }),
    code("SOURCE_CORRUPT"),
  );
  assert.equal(snapshots.records.size, 0);
});

test("native HTTP calls the real acquisition API without manufactured identity headers", async () => {
  const requests = [];
  const client = createNativeSourceClient({
    origin: "https://source.example.invalid",
    accessToken: "machine-credential-example",
    fetch: async (request) => {
      requests.push(request);
      return Response.json({ schemaVersion: 1, synthetic: false, result: plan() });
    },
  });
  assert.deepEqual(
    await client.dispatch("acquire_plan", {
      repositoryId: golden.source.repositoryId,
      revision: "HEAD",
      paths: [],
    }),
    plan(),
  );
  const request = requests[0];
  assert.equal(request.url, "https://source.example.invalid/api/runtime/run");
  assert.equal(request.redirect, "manual");
  assert.equal(request.headers.get("oai-authenticated-user-id"), null);
  assert.equal(request.headers.get("Authorization"), "Bearer machine-credential-example");
  assert.deepEqual(await request.json(), {
    operation: "acquire_plan",
    arguments: { repositoryId: golden.source.repositoryId, revision: "HEAD", paths: [] },
  });
  await assert.rejects(
    client.dispatch("repository_import", {}),
    code("SOURCE_OPERATION_UNSUPPORTED"),
  );
  await assert.rejects(
    createNativeSourceClient().dispatch("acquire_plan", {}),
    code("SOURCE_UNCONFIGURED"),
  );
  assert.throws(
    () => createNativeSourceClient({ origin: "http://source.example.invalid" }),
    code("SOURCE_CONFIGURATION"),
  );
  assert.throws(
    () => createNativeSourceClient({ origin: "https://source.example.invalid/other" }),
    code("SOURCE_CONFIGURATION"),
  );
});

test("native transport rejects auth walls, redirects, synthetic bodies and oversized responses", async () => {
  const make = (response) =>
    createNativeSourceClient({
      origin: "https://source.example.invalid",
      accessToken: "machine-credential-example",
      fetch: async () => response,
    });
  await assert.rejects(
    make(Response.json({ error: { code: "AUTHENTICATION_REQUIRED" } }, { status: 401 })).dispatch(
      "acquire_plan",
      {},
    ),
    code("SOURCE_AUTHORIZATION_REQUIRED"),
  );
  await assert.rejects(
    make(
      new Response(null, {
        status: 302,
        headers: { Location: "https://elsewhere.example.invalid" },
      }),
    ).dispatch("acquire_plan", {}),
    code("SOURCE_REDIRECT_REJECTED"),
  );
  await assert.rejects(
    make(Response.json({ schemaVersion: 1, synthetic: true, result: plan() })).dispatch(
      "acquire_plan",
      {},
    ),
    code("SOURCE_PROTOCOL_MISMATCH"),
  );
  await assert.rejects(
    make(new Response("x".repeat(2 * 1024 * 1024 + 1))).dispatch("acquire_plan", {}),
    code("SOURCE_LIMIT"),
  );
});

function r2() {
  const objects = new Map();
  let writes = 0;
  return {
    objects,
    get writes() {
      return writes;
    },
    async put(key, value) {
      writes++;
      objects.set(key, value);
    },
    async get(key) {
      const value = objects.get(key);
      return value === undefined
        ? null
        : { size: new TextEncoder().encode(value).length, body: new Response(value).body };
    },
  };
}
test("private R2 snapshot storage verifies addresses, readback and corrupt existing objects", async () => {
  const bucket = r2(),
    store = createR2SnapshotStore({ bucket }),
    handle = await snapshotHandle(golden);
  await store.put(handle, golden);
  await store.put(handle, golden);
  assert.equal(bucket.writes, 1);
  assert.deepEqual(await store.get(handle), golden);
  const key = [...bucket.objects.keys()][0],
    corrupted = clone(golden);
  corrupted.files[1].content = "corrupt";
  bucket.objects.set(key, JSON.stringify(corrupted));
  await assert.rejects(store.get(handle), code("SOURCE_CORRUPT"));
  await assert.rejects(store.put(handle, golden), code("SOURCE_CORRUPT"));
  await assert.rejects(createR2SnapshotStore().get(handle), code("SNAPSHOT_STORAGE_UNCONFIGURED"));
});

async function retainedSetup() {
  const store = memoryStore(),
    handle = await snapshotHandle(golden);
  await store.put(handle, golden);
  let now = 1807142400000,
    allowed = true;
  const grant = {
    schemaVersion: 1,
    id: "export-test",
    workspaceId: golden.workspaceId,
    sourceAuthority: golden.sourceAuthority,
    snapshotHandle: handle,
    source: clone(golden.source),
    expiresAt: now + 60000,
    exportedAt: new Date(now - 1000).toISOString(),
    exportedBy: "trusted-test-exporter",
    exportMethod: "authenticated-native-source-acquisition",
  };
  const provider = createRetainedSourceProvider({
    workspaceId: golden.workspaceId,
    authority: "retained-source/test",
    snapshots: store,
    getGrants: async () => (allowed ? [grant] : []),
    clock: () => now,
  });
  return {
    provider,
    grant,
    store,
    expire: () => {
      now += 60001;
    },
    revoke: () => {
      allowed = false;
    },
  };
}
test("retained exports preserve provenance and require a current exact expiring deployment grant", async () => {
  const { provider, expire } = await retainedSetup();
  assert.equal(provider.describe().nativeSourceConnected, false);
  const { adapter } = await setup({ source: provider, sourceAuthority: "retained-source/test" });
  const response = await adapter.validateSnapshot({
    workspaceId: golden.workspaceId,
    source: golden.source,
  });
  const record = await adapter.readSnapshot({
    workspaceId: golden.workspaceId,
    snapshotHandle: response.snapshotHandle,
  });
  assert.equal(record.provenance.authorizationMode, "retained-export-grant");
  assert.equal(record.provenance.sourceAuthority, golden.sourceAuthority);
  assert.equal(record.provenance.original.authorizationMode, "source-provider");
  await assert.rejects(
    adapter.resolveBuildSpec({ workspaceId: golden.workspaceId, requestedSpec: draft() }),
    code("PINNED_SOURCE_REQUIRED"),
  );
  expire();
  await assert.rejects(
    adapter.readSnapshot({
      workspaceId: golden.workspaceId,
      snapshotHandle: response.snapshotHandle,
    }),
    code("SOURCE_EXPORT_EXPIRED"),
  );
});

test("retained export revocation rechecks the registry even when immutable content is cached", async () => {
  const { provider, revoke } = await retainedSetup();
  const args = {
    repositoryId: golden.source.repositoryId,
    revision: golden.source.revision,
    paths: [],
  };
  await provider.dispatch("acquire_plan", args);
  revoke();
  await assert.rejects(
    provider.dispatch("acquire_plan", args),
    code("SOURCE_EXPORT_NOT_AUTHORIZED"),
  );
});

test("HTTP adapter requires explicit authorization, bounds bodies and returns only verified snapshots", async () => {
  const { adapter: closed } = await setup();
  const make = (path, body, token = "s".repeat(32)) =>
    new Request(`https://adapter.internal${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.equal((await closed.fetch(make("/v1/build-specs/resolve", {}))).status, 503);
  for (const authorizationResult of [false, undefined]) {
    const { adapter: denied } = await setup({ authorizeRequest: async () => authorizationResult });
    assert.equal((await denied.fetch(make("/v1/build-specs/resolve", {}))).status, 401);
  }
  const { adapter } = await setup({ authorizeRequest: bearerAuthorization("s".repeat(32)) });
  assert.equal((await adapter.fetch(make("/v1/build-specs/resolve", {}, "wrong"))).status, 401);
  const result = await adapter.fetch(
    make("/v1/build-specs/resolve", { workspaceId: golden.workspaceId, requestedSpec: draft() }),
  );
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual((await result.json()).spec.source, golden.source);
  assert.equal(
    (await adapter.fetch(make("/v1/build-specs/resolve", { excessive: "x".repeat(128 * 1024) })))
      .status,
    413,
  );
});

test("native executor recipes bind exact immutable specifications and configurations without minting admission", async () => {
  const selectedRecipe = recipe(),
    recipeDigest = await sha256(selectedRecipe),
    specification = executorSubject().specification;
  specification.workspaceId = golden.workspaceId;
  const recipes = await createRecipeCatalog({
    recipes: [selectedRecipe],
    operationBindings: [
      { specification, repositoryId: golden.source.repositoryId, recipeDigest, targets: ["//..."] },
    ],
    executorAdapters: [{ id: "bazel-build", revision: "deploy:sha256:1234", kinds: ["build"] }],
  });
  const { adapter } = await setup({ recipes });
  const subject = executorSubject();
  subject.workspaceId = golden.workspaceId;
  subject.specification = specification;
  subject.configurationDigest = await sha256(selectedRecipe.configuration);
  subject.candidate.repositoryId = golden.source.repositoryId;
  subject.candidate.headRevision = golden.source.revision;
  subject.candidate.treeDigest = golden.source.manifestDigest;
  const operation = {
    schemaVersion: 1,
    operationId: "build-source:1",
    workspaceId: golden.workspaceId,
    subjectDigest: await sha256(subject),
    subject,
  };
  const result = await adapter.resolveOperation({ workspaceId: golden.workspaceId, operation });
  assert.equal(result.binding.subjectDigest, operation.subjectDigest);
  assert.equal(result.binding.buildRecipeDigest, recipeDigest);
  assert.equal(result.binding.immutable, true);
  assert.equal(Object.hasOwn(result, "admission"), false);
  const changed = clone(operation);
  changed.subject.specification.revision = digest("9");
  changed.subjectDigest = await sha256(changed.subject);
  await assert.rejects(
    adapter.resolveOperation({ workspaceId: golden.workspaceId, operation: changed }),
    code("OPERATION_RECIPE_UNCONFIGURED"),
  );
  const configChanged = clone(operation);
  configChanged.subject.configurationDigest = digest("8");
  configChanged.subjectDigest = await sha256(configChanged.subject);
  await assert.rejects(
    adapter.resolveOperation({ workspaceId: golden.workspaceId, operation: configChanged }),
    code("BINDING_MISMATCH"),
  );
});

test("authenticated acquisition export verifies all reads and records a separate bounded deployment grant", async () => {
  const exported = {
    workspaceId: golden.workspaceId,
    sourceAuthority: golden.sourceAuthority,
    acquiredAt: "2026-12-07T07:00:00Z",
    plan: plan(),
    commit: { repositoryId: golden.source.repositoryId, ...golden.commit },
    files: golden.files.map((file) => ({
      repositoryId: golden.source.repositoryId,
      revision: golden.source.revision,
      ...file,
    })),
  };
  const options = {
    exportedBy: "authenticated-test-connector",
    expiresAt: Date.parse("2026-12-08T07:00:00Z"),
    grantId: "test-export",
  };
  const result = await verifySourceExport(exported, options);
  await verifySnapshotRecord(result.record, golden.source);
  assert.equal(result.snapshotHandle, await snapshotHandle(result.record));
  assert.equal(result.grant.exportedAt, exported.acquiredAt);
  assert.equal(result.grant.expiresAt, options.expiresAt);
  const wrong = clone(exported);
  wrong.files[0].revision = "f".repeat(40);
  await assert.rejects(verifySourceExport(wrong, options), code("SOURCE_MISMATCH"));
  const duplicated = clone(exported);
  duplicated.files[0] = duplicated.files[1];
  await assert.rejects(verifySourceExport(duplicated, options), code("SOURCE_MISMATCH"));
  const missing = clone(exported);
  missing.files.pop();
  await assert.rejects(verifySourceExport(missing, options), code("INCOMPLETE_SOURCE"));
});
