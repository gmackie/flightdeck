# Source compatibility and immutable recipes

This adapter implements the existing BuildSpec v1 Source port with actual bounded acquisition, byte verification, retained snapshots, and deployment-owned recipes. It supports two explicit acquisition modes:

| Mode            | Source of bytes                                                         | Authorization checked on each operation                       |
| --------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------- |
| Native Source   | Existing `POST /api/runtime/run` acquisition and file/object operations | The native Source provider's authenticated ownership boundary |
| Retained export | A verified immutable native Source export in private storage            | An exact, expiring deployment-owned export grant              |

The retained lane preserves original Source identities and acquisition provenance. It reports `currentNativeAuthorizationObserved:false`; it cannot observe later native Source access changes. Revoking or removing the deployment grant stops new reads in this lane, including reads from the provider's bounded immutable cache. A grant is a separate operator-authorized retention decision. Importing a JSON file alone does not establish that decision or prove how the file was obtained.

Native Source currently derives caller identity from its trusted Site boundary. This implementation calls its documented runtime endpoint and never manufactures `oai-authenticated-user-id`. An arbitrary bearer token does not establish native machine authentication. The native lane stays unavailable until a configured identity is actually accepted by that boundary.

## Files and trusted composition

| File                | Responsibility                                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `snapshot.mjs`      | Portable, dependency-free Source manifest, file, Git tree and commit verification; shared with runner materialization |
| `native-client.mjs` | Fixed HTTPS origin, read-only native operations, bounded responses, no redirects, explicit machine credential         |
| `recipes.mjs`       | Immutable deployment catalog, derived recipe/configuration digests, exact specification bindings                      |
| `storage.mjs`       | Private R2 immutable snapshots and the separate retained-export provider                                              |
| `index.mjs`         | Existing compatibility ports, complete acquisition, current authorization checks, explicit ingress authorization      |
| `export-record.mjs` | Validate a complete authenticated acquisition export and construct its separate deployment grant                      |
| `export-cli.mjs`    | Operator export helper; bounded input and immutable local output files                                                |

`createSourceAdapter` receives trusted server dependencies:

```js
const snapshots = createR2SnapshotStore({ bucket: env.SOURCE_SNAPSHOTS });
const recipes = await createRecipeCatalog({
  recipes: deploymentRecipes,
  operationBindings: deploymentSpecificationBindings,
  executorAdapters: deploymentExecutorRegistry,
});
const adapter = createSourceAdapter({
  workspaceId: configuredWorkspace,
  sourceAuthority: configuredSourceAuthority,
  source: authenticatedSourceProvider,
  recipes,
  snapshots,
  authorizeRequest: bearerAuthorization(env.SOURCE_ADAPTER_TOKEN),
  fileConcurrency: 8,
});
```

`source.dispatch(operation, arguments)` is an authenticated, server-owned provider interface. It is suitable for the real native client, trusted local Source composition during qualification, or `createRetainedSourceProvider`. Request bodies cannot provide the provider, credentials, storage bucket, authority, or recipe catalog.

The snapshot storage interface is `put(snapshotHandle, record)` and `get(snapshotHandle)`. The R2 implementation verifies the content-derived address, validates records before writing, and obtains matching readback before acknowledging. There is no mutable source alias. Scope and permissions on the bucket remain part of deployment qualification; this module does not create a bucket or public route.

Direct adapter methods are for trusted server composition. The HTTP `fetch` interface requires an explicit `authorizeRequest(request)` callback that returns exactly `true`; absence, `false`, and `undefined` deny access. `bearerAuthorization(token)` supplies that contract for a deployment-fixed secret of at least 32 characters. A trusted service-binding composition can use its own independently enforced authorization callback. All responses use `private, no-store`.

## Compatibility endpoints

All endpoints are authenticated `POST` requests with bounded JSON bodies. The original three ports retain their v1 response shapes.

| Endpoint                  | Request                         | Result                                                                           |
| ------------------------- | ------------------------------- | -------------------------------------------------------------------------------- |
| `/v1/build-specs/resolve` | `{workspaceId, requestedSpec}`  | `{spec}`                                                                         |
| `/v1/snapshots/validate`  | `{workspaceId, source}`         | `{verified:true, snapshot:source, snapshotHandle}`                               |
| `/v1/operations/resolve`  | `{workspaceId, operation}`      | `{spec, binding}` with the exact v1 subject/specification/configuration bindings |
| `/v1/snapshots/read`      | `{workspaceId, snapshotHandle}` | Verified complete snapshot record for the trusted runner supervisor              |
| `/v1/recipes/read`        | `{workspaceId, recipeDigest}`   | `{recipe, recipeDigest, configurationDigest}`                                    |

Planning authorizes the exact repository/profile/plugin/target combination in the catalog before acquiring source metadata. Admission re-resolution still belongs to the existing build runtime. Snapshot validation reads all planned files and the exact commit, verifies bytes, retains the immutable record, reads it back, and rechecks the pinned source after those awaits. Reads reverify the retained record and reauthorize the exact Source acquisition before returning source content. An opaque handle never grants access.

Source compatibility does not issue Verify decisions, OpenApproval permits, or release clearance. Operation resolution requires an explicitly configured immutable specification-to-recipe binding and validates the existing executor-v1 subject. No binding means unavailable; a browser-supplied specification reference cannot install one.

## Exact content and identity contract

The current BuildSpec v1 lane supports 1–512 regular/executable UTF-8 files, 1 byte–4 MiB in aggregate, and at most 256 KiB per file. It rejects unsupported modes, scoped/clipped/paginated acquisition, missing files, ambiguous totals, invalid UTF-8, path traversal, `.git` path components, duplicate paths and file/directory collisions. Paths are at most 1,024 UTF-8 bytes and 64 segments; the complete hierarchy has at most 512 Git tree objects. Empty individual files are supported. Entirely empty snapshots are outside BuildSpec v1.

`manifestDigest` matches native Source exactly: project every file to `{path,mode,oid,digest,size}`, sort files using JavaScript lexicographic path comparison, recursively sort JSON object keys, preserve array order, encode canonical JSON as UTF-8, then compute SHA-256. There is no Unicode normalization. `treeOid` is the separate Git SHA-1 tree identity, using Git's byte ordering and directory suffix ordering. Each file binds both SHA-256 over its raw UTF-8 bytes and SHA-1 over `blob <byteLength>\0<bytes>`. The original commit is verified as a Git commit object and must name the acquired tree.

Snapshot records contain exactly:

```ts
{
  schemaVersion: 1,
  workspaceId: string,
  sourceAuthority: string,
  source: BuildSpecV1["source"],
  files: Array<{
    path: string,
    mode: "100644" | "100755",
    oid: string,
    digest: string,
    size: number,
    content: string
  }>,
  commit: {
    oid: string,
    type: "commit",
    digest: string,
    size: number,
    bodyBase64: string
  },
  provenance: object
}
```

The opaque handle is `source-snapshot:v1:<SHA256(canonical record)>`, including workspace, authority, and provenance. A retained acquisition may therefore have a different handle from its original native export while preserving the exact source manifest/tree/commit and original provenance.

`verifySnapshotRecord(record, expectedSource)` can be imported into Workers or Node without platform dependencies. It verifies paths, metadata, bytes, counts, complete manifest, Git tree, and commit; the runner separately validates workspace/authority and its execution grant. The snapshot endpoint serves up to 26 MiB of encoded JSON because control characters can expand sixfold during JSON escaping. That bound does not expand the 4 MiB source-content allowance.

## Immutable recipes

Each deployment record contains exactly these fields:

```ts
{
  schemaVersion: 1,
    id,
    workspaceId,
    repositoryId,
    profileId,
    command,
    bazelVersion,
    bazelBinaryDigest,
    toolchainImageDigest,
    allowedTargets,
    plugins,
    options,
    limits,
    configuration;
}
```

`configurationDigest` is derived from the exact canonical configuration. `recipeDigest` is derived from the entire canonical recipe, including the binary/image pins, repository, target allowlist, plugin revisions, options and limits. A request supplies neither record nor digest. The runner reads the retained recipe and verifies the actual binary/image/configuration semantics it supports; resolution alone does not qualify those execution semantics.

Targets must match an explicit allowed label. An allowed literal `//...` does not authorize arbitrary different labels through prefix matching. Plugin identity and ordering match the catalog exactly; BEP and artifact-manifest collectors are mandatory. Ambiguous matches are configuration errors. Existing v1 profile and plugin validation remains in force.

An operation binding contains `{specification, repositoryId, recipeDigest, targets}`. `specification` is the exact immutable native ObjectRef. This registry is deployment-owned and separate from the source candidate. The executor registry pins build-only deployments and rejects floating `HEAD`, `main`, `master`, and `latest` revisions.

## Retained qualification exports

The export helper accepts the raw results of authenticated `acquire_plan(paths:[])`, `file_read` for every planned path at the resolved revision, and `git_object_read` for that commit. Its envelope is `{workspaceId,sourceAuthority,acquiredAt,plan,commit,files}`. File reads must retain their repository/revision metadata. The helper verifies all bytes and identities before writing a snapshot or grant.

```sh
node adapters/source/export-cli.mjs \
  --input /absolute/path/source-acquisition.json \
  --output /absolute/path/qualification-export \
  --expires-at 2026-12-08T07:30:00Z \
  --exported-by authenticated-source-connector \
  --grant-id operator-selected-grant
```

Choose an actual authorized expiry for a new export. The command above illustrates the interface; it is not a recurring grant or a default policy. The tool writes `source-qualification-snapshot.json`, `source-qualification-grant.json`, and `source-qualification-manifest.json`, refuses conflicting existing output, and prints only bounded identity metadata. It does not publish, upload, create Source records, or install a grant.

Store the verified original record through `snapshotStore.put(handle, record)`. Then construct `createRetainedSourceProvider({workspaceId,authority,snapshots,grants})`, or supply `getGrants()` to read a current deployment-owned registry. Configure the adapter with this provider and its distinct retained authority. Grants contain exact source and snapshot identities, original Source authority, acquisition time/exporter, grant ID, and an expiry in Unix milliseconds. They authorize only exact commit reads; mutable refs and partial acquisition are unavailable. Original authentication provenance is recorded by the trusted exporter, not cryptographically attested by native Source.

Pin cleanup and retention outside this module to the actual build lifecycle. R2 snapshot deletion/GC, long-lived native service credentials, cross-tenant account qualification, large/binary source transport, live Source revocation of retained grants, and production Verify admission remain separate work.

## Evidence and qualification

Run `node --test test/source-adapter.test.mjs` from `build-runtime`. These checks exercise a native-generated content oracle; independent byte/tree/manifest corruption; scoped/partial plans; unsupported paths/modes/bounds; real request encoding; auth failures and redirects; concurrent acquisition limits; immutable storage/readback; export expiry/revocation; and exact executor bindings. The R2 test is a contract harness. It does not establish native R2 deployment behavior or ongoing hosted machine authentication.

An actual authenticated Source export can be independently verified through `export-cli.mjs`; that evidence covers the supplied export's bytes and identities. A production lane still needs its deployed auth/storage/runner and failure-recovery qualification. No customer Engineering Codex policy or accepted gate receipt is bundled with this adapter.

Native reference contracts: [source-core.mjs](https://github.com/gmackie/source/blob/main/src/source-core.mjs), [source-store.mjs](https://github.com/gmackie/source/blob/main/src/source-store.mjs), and [runtime API](https://github.com/gmackie/source/blob/main/docs/implementation/source-runtime.md).
