# Flightdeck remote Bazel build runtime

This directory implements a Cloudflare remote-build execution foundation: one `BuildDO` per logical build, a separate pool identity, isolated runner instances, bounded capacity, exact Source snapshots, pinned Bazel execution, retained artifacts, and a benchmark gate. Its authenticated HTTP API and trusted executor v1 bridge share the same durable state.

**The supplied deployment configurations remain closed.** Actual local Bazel execution and native workerd/SQLite/R2 checks are recorded separately from Cloudflare Container qualification. Live Worker deployment and the retained Source export require the destination authorization identified in [the qualification handoff](deploy/README.md). A report-ingestion receipt is not a build attestation or release clearance.

## Ownership and scope

| Authority                      | Responsibility                                                                                                                          |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Source                         | Authoritative immutable repository content and acquisition limits.                                                                      |
| Flightdeck / this runtime      | Build intent, immutable specification, execution attempts, fencing, evidence collection, actual provider result receipts.               |
| Runner adapter                 | Isolated Bazel processes, idempotent provider submission/readback, process watchdogs, leases, cleanup, optional reusable warm machines. |
| Artifact registry              | Persisted immutable output manifests and evidence; digest verification against stored bytes.                                            |
| Verify                         | Review, evidence applicability, admission verdicts, and their exact subject binding.                                                    |
| Flightdeck delivery controller | Clearance consumption, plan dependencies, environment ownership, and promotion decisions.                                               |

A successful build leaves `verification.status = "not_requested"` and `release.status = "not_evaluated"`. It does not imply a Verify pass or permission to release. This runtime implements build legs, including `bazel test`; it does not implement environment-mutating executor adapters.

The initial engine is checksum-pinned upstream Bazel 9.3.3. The runner and Containers bridge are implemented; qualification status is explicit. Bazel core changes, Remote Execution API v2, a shared action cache, dynamic third-party plugins, and reusable warm JVMs remain subsequent work. [The benchmark gate](benchmark/README.md) accepts candidate binaries but cannot turn a tiny fixture, identical engines, or missing cost data into a product-win claim.

## Files and validation

| File                             | Purpose                                                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/core.mjs`                   | Dependency-free state transitions, input validation, canonical hashing, attempt/fence rules, event journal, durable effects, and receipts. |
| `src/index.js`                   | Cloudflare Worker, authenticated HTTP API, service-binding entrypoint, BuildDO, workspace list projection, and RunnerDO.                   |
| `wrangler.jsonc`                 | SQLite Durable Object namespaces and closed deployment defaults.                                                                           |
| `test/core.test.mjs`             | Orchestration and executor integrity contracts.                                                                                            |
| `test/worker.test.mjs`           | HTTP/adapter boundary tests using a minimal Cloudflare class shim.                                                                         |
| `src/integrated.mjs`             | Trusted composition of the real Source, runner and private artifact adapters.                                                              |
| `src/admission.mjs`              | Durable capacity reservations and cancellation tombstones; unknown work retains its slot.                                                  |
| `adapters/source/`               | Full Source/Git byte verification, immutable recipes, native machine client and explicit expiring retained exports.                        |
| `adapters/artifact/registry.mjs` | Bounded private R2 manifests, output digests, exact binding and durable registration/readback.                                             |
| `runner/`                        | Node supervisor, materializer, BEP/evidence collection, Linux process containment and Cloudflare Container bridge.                         |
| `benchmark/`                     | Matched-run analysis and a real local Bazel fixture collector.                                                                             |
| `verify/`                        | Pinned Verify collector, measured one-pass CI capture and GitHub OIDC reporting.                                                           |
| `test/native.integration.mjs`    | Real workerd/SQLite/R2, alarms, restart, capacity and cancellation-before-reservation checks.                                              |
| `wrangler.qualification.jsonc`   | Separate bounded qualification deployment, closed by default.                                                                              |

Run from this directory with Node 24, or Node 22.15+ with `node:module.registerHooks` support:

```sh
npm test
npm run check
npm ci --ignore-scripts
npm run test:native
```

The canonical runtime, runner and gateway contracts cover exact subjects, immutable source and recipes, cancellation races, stale fencing, unknown results, process termination, artifact corruption, benchmark honesty, authentication, and read-only polling. The active CI workflow also runs native workerd checks separately. A separate job submits the actual canonical contract observation from the exact trusted GitHub run to Verify through OIDC; acceptance requires the server receipt. Pull-request test jobs have no OIDC permission.

Each test states its boundary. Node adapter tests use fixtures. Process tests launch actual subprocesses. Native tests use real workerd, SQLite, alarms and R2 with fixture Source/runner peers. Opt-in Bazel integration tests execute the pinned engine but do not qualify Cloudflare placement, guest network isolation, or production UID containment. The cloud lane requires its own deployed-image evidence.

## Lifecycle and durable behavior

One logical build has one durable identity. Each explicit retry appends an attempt under that same BuildDO. An attempt has its own lease ID, monotonic fencing token, provider reference, execution deadline, and final evidence. A warm pool has an independent lifetime and identity.

```mermaid
stateDiagram-v2
    [*] --> Preparing
    Preparing --> Running: Source and recipe verified
    Running --> Collecting: Process stopped, exit 0, complete BEP
    Collecting --> Succeeded: Immutable artifact registered
    Running --> Failed: Observed nonzero exit
    Preparing --> Cancelled: Explicit cancel
    Running --> Cancelled: Explicit cancel
    Running --> Uncertain: Lease lost or deadline
    Uncertain --> Collecting: Same-job successful readback
    Uncertain --> Failed: Same-job failed readback
```

`phase` is `queued`, `preparing`, `running`, `collecting`, or `finished`. Terminal `outcome` is `succeeded`, `failed`, `cancelled`, `timed_out`, or `infra_error`; public `status` is the outcome when present and otherwise the phase. The diagram's uncertain state corresponds to the `infra_error` or `timed_out` outcome whose provider state still needs reconciliation.

### Claims, I/O, and recovery

State, bounded events, pending effects, and the earliest alarm are persisted in the same SQLite-backed Durable Object storage transaction. A network operation is claimed durably before external I/O. The transaction never holds a storage lock across that I/O. On completion the reducer rechecks the claim, attempt, fencing generation, and execution deadline before applying the response.

There is one Cloudflare alarm per object. The runtime derives its next time from pending effects, abandoned claims, execution deadlines, runner leases, and list-projection work. An alarm performs bounded work, persists the result, and schedules the next deadline. Claims expire after 30 seconds; adapter HTTP calls have a 12-second timeout. Recovered effects retain their original recipient idempotency identity. Exactly-once execution across services is not claimed: downstream adapters must deduplicate before acknowledging.

Read, event, operation, and receipt endpoints are pure storage reads. Frequent UI polling cannot keep pushing an already-due alarm into the future.

The runner's process lease is normally 60 seconds. The runtime renews it while polling. Submission refreshes the initial lease after Source verification, so a slow Source lookup cannot hand the runner a lease that already expired. The runner must independently kill or stop work when its own lease expires; a control-plane timer cannot enforce termination of an isolated process by itself.

An execution timeout applies while process completion is unknown. Once the runner has authoritatively reported a stopped process, complete BEP, and exit zero, artifact registration may finish later. An unavailable artifact registry leaves the build collecting; it cannot fabricate a successful build.

### Cancellation and explicit retry

Cancellation revokes the control-plane generation and records a separate durable cleanup effect. It can win while submission is in flight. A late submission response then has no authority to change the build. The runner must retain a cancellation tombstone and reject a delayed submission for the same lease, including when cancel arrived before submit.

`outcome: "cancelled"` describes intent and the logical build. `cleanup.status` separately reports `pending`, `unconfirmed`, or `confirmed`. A failed cancel RPC cannot be presented as confirmation that the process stopped.

A convenience retry requires a known terminal attempt, confirmed or unnecessary cleanup, an affirmative runner `safeToRetry` result where relevant, and remaining `maxAttempts`. It appends an attempt with a new fence. Retries do not silently happen after an HTTP timeout. A succeeded build cannot be retried in place. A new source, recipe, configuration, target set, or toolchain requires a new build.

An operation admitted through Flightdeck v1 cannot be cancelled or retried through the convenience API. Its lifecycle remains owned by the Flightdeck controller; a new leg attempt requires a new operation identity. Unknown operations reconcile the same provider job using readback and never substitute a second build.

## Authentication and deployment

The public Worker requires `Authorization: Bearer <GATEWAY_TOKEN>` and a deployment-fixed `WORKSPACE_ID`. The token must be at least 32 random characters. Caller-provided actor, principal, tenant, and arbitrary URL headers are not authentication. Every request workspace must match the fixed workspace. The Sites gateway must authenticate its signed-in owner and enforce that policy before using its runtime token.

The named `FlightdeckExecutor` entrypoint supports a deployment-controlled Cloudflare service binding. Only a trusted caller should be bound to that entrypoint. It must not be exposed through an unauthenticated forwarding Worker. Its fixed workspace still applies.

Each downstream adapter is configured by a service binding or by a fixed HTTPS base URL plus an adapter-specific secret. HTTP redirects are rejected. Caller requests cannot choose adapter URLs or provider credentials. Secrets are neither source-tree files nor build environment variables.

| Setting                                                            | Required behavior                                                                                                             |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `WORKSPACE_ID`                                                     | One fixed authorized workspace. Replace the placeholder.                                                                      |
| `GATEWAY_TOKEN`                                                    | Secret used only between the authenticated gateway and public runtime endpoint.                                               |
| `SOURCE_ADAPTER`                                                   | Service binding implementing the compatibility port below.                                                                    |
| `RUNNER_ADAPTER`                                                   | Service binding implementing real isolated execution and readback.                                                            |
| `ARTIFACT_ADAPTER`                                                 | Service binding implementing immutable registration.                                                                          |
| `SOURCE_ADAPTER_URL`, `RUNNER_ADAPTER_URL`, `ARTIFACT_ADAPTER_URL` | Optional fixed HTTPS alternatives to service bindings.                                                                        |
| Corresponding `*_ADAPTER_TOKEN`                                    | Required secret when using an HTTPS adapter.                                                                                  |
| `ENABLE_EXECUTION`                                                 | Defaults to `false`; set only after actual adapters meet the contracts.                                                       |
| `ENABLE_PREWARM`                                                   | Defaults to `false`; requires actual runner pool support.                                                                     |
| `EXECUTOR_V1_QUALIFIED`                                            | Defaults to `false`; independent gate for the PR69 bridge.                                                                    |
| `EXECUTOR_ADAPTERS`                                                | JSON registry of immutable `{id, revision, kinds:["build"]}` deployments. No floating `main`, `master`, or `latest` revision. |

`GET /v1/capabilities` distinguishes `adaptersConfigured` from `executionQualified` and `available`. Configuration does not constitute a live health check. A ready plan requires actual Source resolution and verification. Execution performs that verification again at the submission boundary.

The baseline configuration uses `workers_dev: false`; the separate qualification configuration declares its own authenticated endpoint. Supply approved service bindings or an explicitly configured route when deploying. To inspect either bundle locally, use the pinned Wrangler's `deploy --dry-run`. One empty qualification bucket has been created. Worker deployment, image upload, and Source export remain subject to the exact destination authorization recorded in the handoff.

## Convenience HTTP API

All bodies are JSON, bounded to 128 KiB, and authenticated as above. Error responses use `{error:{code,message,details}}`. No adapter credentials or source file contents appear in public build state.

| Method and path                                               | Body or response                                                     |
| ------------------------------------------------------------- | -------------------------------------------------------------------- |
| `GET /v1/capabilities`                                        | Availability, configuration gates, supported operations.             |
| `GET /v1/defaults`                                            | Profile and plugin catalog, mandatory evidence, Source bounds.       |
| `POST /v1/plans`                                              | `{workspaceId,spec:<draft>}` → a resolved plan or explicit blockers. |
| `POST /v1/builds`                                             | `{workspaceId,idempotencyKey,spec:<BuildSpec>}` → `{build}`.         |
| `GET /v1/builds?workspaceId=...`                              | `{builds,cursor:null}`, at most the latest 100 projections.          |
| `GET /v1/builds/:id?workspaceId=...`                          | `{build}` from the authoritative BuildDO.                            |
| `GET /v1/builds/:id/events?workspaceId=...&after=0&limit=100` | Cursor-based durable metadata events.                                |
| `POST /v1/builds/:id/cancel`                                  | `{workspaceId,idempotencyKey,reason}` → `{build}`.                   |
| `POST /v1/builds/:id/retry`                                   | `{workspaceId,idempotencyKey}` → same build, new attempt.            |
| `POST /v1/prewarm`                                            | `{workspaceId,idempotencyKey,spec,ttlSeconds?}` → `{prewarm}`.       |
| `GET /v1/prewarm/:id?workspaceId=...`                         | Actual pool preparation status.                                      |

The bounded draft accepts `source:{repositoryId,revision,treeOid?,manifestDigest?}`, `targets`, `profileId`, and `plugins`. `repositoryId` is Source's opaque repository ID, not an owner/repository display slug. A draft revision may be a ref to resolve; a full immutable 40- or 64-character revision cannot silently resolve to another commit. The current runnable Source adapter profile accepts Git SHA-1 revisions only, so a requested SHA-256 Git revision is blocked rather than substituted.

Plan responses contain `ready`, `requestedSpec`, `spec`, `specDigest`, `blockers`, `warnings`, and capabilities. An unresolved plan has `spec:null` and `specDigest:null`. Supplying syntactically valid hashes in a browser request is insufficient: the entire submitted BuildSpec must equal the trusted immutable recipe resolution before runner I/O.

### Immutable BuildSpec

```ts
type BuildSpec = {
  schemaVersion: 1;
  source: {
    repositoryId: string;
    revision: string; // pinned 40-character Git commit OID
    treeOid: string; // pinned 40-character Git tree OID
    manifestDigest: string; // sha256:<64 lowercase hex>, distinct from treeOid
    complete: true;
    fileCount: number; // 1..512
    totalBytes: number; // 1..4 MiB
  };
  command: "build" | "test";
  targets: string[]; // 1..64 labels, no flags, traversal, or shell input
  profileId: "fast-feedback" | "balanced" | "release";
  bazelVersion: string; // exact version, never a floating channel
  toolchainImageDigest: string;
  recipeDigest: string;
  configurationDigest: string;
  plugins: { id: string; version: string }[];
  options: {
    compilationMode: "fastbuild" | "opt" | "dbg";
    remoteDownloadOutputs: "minimal" | "toplevel" | "all";
    keepGoing: boolean;
  };
  limits: { timeoutSeconds: number; maxAttempts: number };
};
```

All digest fields are canonical lowercase SHA-256 values. `specDigest` hashes recursively key-sorted JSON while preserving array order. Non-JSON values are rejected. A toolchain digest or recipe digest is useful only when an authority resolves it to actual immutable content; placeholder digests are not deployment configuration.

### Defaults and plugins

| Profile         | Command | Mode        | Download outputs | Execution timeout | Explicit attempt budget |
| --------------- | ------- | ----------- | ---------------- | ----------------- | ----------------------- |
| `fast-feedback` | `test`  | `fastbuild` | `minimal`        | 900 s             | 1                       |
| `balanced`      | `test`  | `fastbuild` | `toplevel`       | 1800 s            | 2                       |
| `release`       | `test`  | `opt`       | `toplevel`       | 3600 s            | 1                       |

The catalog proposes Bazel `9.3.3`; the real immutable recipe resolver must pin the installed binary and toolchain image. The catalog by itself does not resolve an image or make a build runnable. `keepGoing` is true for feedback/balanced and false for release.

Registered evidence collector IDs are `bep`, `profile`, `junit`, and `artifact-manifest`, each revision `1`. These are an allowlist for adapter behavior, not downloadable executable plugin URLs. Complete BEP and immutable artifact registration are mandatory base success evidence even if optional evidence selections are empty. Selecting a plugin does not remove either requirement.

## Source compatibility port — not a native Source API

**The `/v1/...` endpoints in this section are new compatibility interfaces. They do not already exist in Source.** Implement them as a trusted service that calls Source's existing runtime acquisition/file APIs and an immutable deployment-owned recipe catalog. Wiring the native Source origin directly into `SOURCE_ADAPTER_URL` will not satisfy this contract.

| Port                           | Request                                      | Required result                                                               |
| ------------------------------ | -------------------------------------------- | ----------------------------------------------------------------------------- |
| `POST /v1/build-specs/resolve` | `{workspaceId,requestedSpec}`                | `{spec:<complete immutable BuildSpec>}`.                                      |
| `POST /v1/snapshots/validate`  | `{workspaceId,source:<exact pinned source>}` | `{verified:true,snapshot:<exact same source metadata>,snapshotHandle}`.       |
| `POST /v1/operations/resolve`  | `{workspaceId,operation:<admitted Execute>}` | `{spec,binding}` binding every relevant subject field to an immutable recipe. |

The operation binding is:

```ts
{
  subjectDigest,
  specification,         // exact admitted ObjectRef
  buildRecipeDigest,     // equals spec.recipeDigest
  configurationDigest,   // equals both subject and spec
  sourceManifestDigest,  // equals candidate.treeDigest and spec.source.manifestDigest
  immutable: true
}
```

The adapter must verify workspace ownership, repository identity, the pinned commit and Git tree, and actual complete contents. Source's bounded snapshot presently covers at most **512 UTF-8 regular or executable files, 4 MiB total, 256 KiB per file**. A clipped manifest, an excluded path, a symlink/submodule that the adapter cannot represent, a binary file, unsupported mode, omitted dependency, cursor failure, or unresolved input is a blocker. Do not infer a complete Bazel dependency closure from a prefix-scoped snapshot.

`treeOid` is the Git SHA-1 tree identity. `manifestDigest` is the SHA-256 digest of the canonical complete file manifest. They are different identities. The Flightdeck `candidate.treeDigest` binding uses `manifestDigest`, never `treeOid`.

A compatibility service should use the existing Source `/api/runtime/run` command surface to acquire a full pinned plan, then read all planned files through the bounded acquisition file APIs; compare the actual file bytes, modes, and paths against the acquisition manifest and retain an immutable snapshot. It must resolve profile, plugin revisions, exact Bazel binary, toolchain image, recipe, and configuration from a trusted catalog. None of those build recipe/configuration mappings can be derived merely from a browser-provided digest.

`snapshotHandle` is an opaque immutable record identifier understood by the runner adapter, not a caller-provided URL or embedded credential. It is retained privately while needed and removed from public build views. The runner obtains snapshot bytes through configured credentials outside the build process.

The control plane cannot inspect source bytes through this abstract port. The compatibility service's implementation and conformance tests are therefore required before enabling execution.

## Runner adapter contract

All requests go to the configured runner adapter. Submission must durably deduplicate by `lease.id` before starting a real process. Repeated submission for the same lease must read back the same provider job. It must reject different immutable inputs under that identity. A newer expiry may renew the same lease; it cannot create a new job or resurrect a revoked lease.

| Port                           | Request                                                                                                                |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/leases`              | `{workspaceId,buildId,attemptId,specDigest,spec,snapshotHandle,lease:{id,fence,expiresAt}}`.                           |
| `POST /v1/leases/:id/poll`     | `{workspaceId,attemptId,fence,expiresAt}`. Renew the existing lease and return actual state.                           |
| `POST /v1/leases/:id/readback` | `{workspaceId,attemptId,fence}`. Read the same provider record; never submit or renew a process.                       |
| `POST /v1/leases/:id/cancel`   | `{workspaceId,attemptId,fence,revocationFence}`. Retain durable revocation, stop the process, and acknowledge cleanup. |

Submission, polling, and readback return:

```ts
{
  leaseId,
  attemptId,
  fence,
  providerReference, // actual durable runner/provider job ID, stable for this lease
  status: "preparing" | "running" | "succeeded" | "failed" | "unknown",
  exitCode?,
  bepComplete?,
  processStopped?,
  manifestHandle?
}
```

Terminal results must assert a stopped process and supply its actual exit code and BEP completeness. Success requires exit zero, complete BEP, and an output/evidence manifest handle. A missing provider record or a network timeout is `unknown`, not `failed`. A missing record must not invent a provider reference; the adapter can return an unavailable response until it establishes the provider identity, leaving reconciliation pending.

Cancellation returns exactly:

```ts
{
  leaseId,
  fence,                 // the revoked attempt's original fence
  revoked: true,
  processStopped: true,
  safeToRetry: boolean,   // authoritative assertion, not inferred from HTTP success
  providerReference: string | null
}
```

The cancellation tombstone must work when it arrives before a delayed submission. Runner credentials must provide sole authority over that lease/process; another coordinator cannot bypass the fence. Readback remains available after revocation and process exit, so a delayed result can resolve an unknown operation. Preserve provider identity and evidence long enough for this reconciliation.

### Runner implementation requirements

Run repository code in an appropriately isolated container or VM, use pinned source and toolchain bytes, and construct a Bazel argument array from the allowlisted spec. Do not execute a caller-supplied shell command. Ignore untrusted startup/configuration files unless the immutable recipe explicitly and safely accounts for them; a repository `.bazelrc` cannot acquire arbitrary flags or credentials merely because it is present. The recipe should pin resource limits, environment, network/dependency access, writable paths, and remote cache policy.

Retain BEP, profile/JUnit evidence when selected, command metadata, output digests, and actual exit status outside ephemeral runner disk. Do not expose promotion credentials to repository code. A runner pool can retain a Bazel server and working caches when the platform supports that lifetime; restoring a filesystem snapshot does not restore the JVM heap. A per-build DO is the authority for logical build state and does not imply one new machine per build.

The implementation under `runner/` supplies this protocol and process supervision. The earliest cloud milestone remains one qualified isolated runner, one authorized bounded Source snapshot, one real Bazel target, and one retained immutable artifact manifest. Checked-in flags do not assert that this milestone has passed.

## Artifact adapter contract

`POST /v1/manifests/finalize` receives:

```ts
{
  workspaceId, buildId, attemptId, specDigest, sourceManifestDigest, recipeDigest, manifestHandle;
}
```

It must read and verify the actual retained manifest and output/evidence bytes, validate ownership and the exact source/recipe/spec binding, and durably register the immutable result before returning:

```ts
{
  registered: true,
  buildId,
  attemptId,
  specDigest,
  artifact: {
    digest,
    buildRecipeDigest,
    sourceTreeDigest,
    manifestRef: { workspaceId, authority, kind, id, revision }
  }
}
```

This is the native Flightdeck Artifact shape. `sourceTreeDigest` equals the Source manifest digest. `buildRecipeDigest` equals the admitted recipe. A receipt or boolean received from an untrusted browser is not artifact registration. Bulk logs and evidence belong in object storage or the artifact provider, not the BuildDO event journal.

## Prewarming

Prewarming requires its own feature gate and verified immutable spec. `RunnerDO` is keyed by workspace, repository, toolchain image, recipe, and configuration. It is separate from BuildDO and never produces a build result or Verify verdict.

The runner implements `POST /v1/pools/prewarm` and `POST /v1/pools/:id/poll`, receiving `{workspaceId,poolId,generation,spec,ttlSeconds}` and returning `{poolId,generation,status:"preparing"|"ready"|"failed",providerReference}`. It must enforce the expiry itself. The runtime accepts `ready` only from actual provider state. Warm TTL is 60–900 seconds, with a 300-second default.

One immutable pool has one active warmup intent. A different spec cannot replace it during its active TTL. Idempotency keys bind to their generation; an older key cannot accidentally report a later generation as its own result. The current coordinator retains up to 100 command identities per pool and then requires operator compaction. This is a small optional pool coordinator, not a fleet scheduler or capacity allocator.

## Flightdeck trusted executor v1

The [Runway controller](../apps/delivery/docs/executor-contract.md#private-bazel-build-service) owns OpenApproval verification and selects the private `BAZEL_EXECUTOR` binding from the published plan. Only the named `FlightdeckExecutor` entrypoint accepts the operation routes below. The Sites gateway cannot dispatch delivery operations. New submissions require a registered `bazel-build` revision, a numeric specification revision, a qualified runtime outside qualification mode, and an operation ID derived from the run, leg and attempt. It does not add build fields to ClearanceSubject or change the clearance digest.

| Method and path                                             | Behavior                                                                                                          |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `POST /v1/operations`                                       | Exact `{schemaVersion:1,operationId,workspaceId,subjectDigest,subject}`. Validate and persist before adapter I/O. |
| `GET /v1/workspaces/:ws/operations/:op`                     | `{operationId,status:"running"}` or `{operationId,status,receipt}`.                                               |
| `GET /v1/workspaces/:ws/operations/:op/receipts/:receiptId` | That immutable native OperationReceipt.                                                                           |
| `GET /v1/workspaces/:ws/environments/:id`                   | Explicitly unsupported: this build-only executor owns no mutable target environment.                              |

Full exact-field subject validation includes canonical digest recomputation, workspace identity, pinned native plan revision, exact adapter ID/revision and build-kind registry membership, native policy bounds, specification ownership, source and configuration binding, and predecessor digest shape. This adapter requires `environment:null`, current bounded Source SHA-1 revisions, and no input artifact requiring unimplemented build semantics. Native IDs permit `/` and `@` and up to 256 characters; receipt IDs are hashed to stay bounded.

The operation ID is a durable idempotency identity. A repeated POST with different input is rejected. The bridge resolves a pinned build recipe using the admitted subject after recording the request, rather than inventing recipe fields in ClearanceSubject. A lease-loss or timeout observation uses actual provider readback. It never creates a new operation as a retry.

Receipts contain the actual provider reference. If no provider reference has been observed, the bridge remains unresolved; it does not manufacture an external reference from a BuildDO ID. Unknown receipts can be followed by a more certain receipt with a new ID and digest; all earlier receipts remain readable. Receipt hashing excludes only the receipt's own `digest` field. A succeeded build receipt requires the actual registered artifact.

The private build binding remains disabled until the deployed Source compatibility service, runner, and artifact registry pass these exact interoperability and failure-recovery contracts. Configuration alone is not a qualification result.

## Retention and operational limits

The BuildDO keeps the latest 300 metadata events. Event pages contain `earliestSequence`, `latestSequence`, `nextSequence`, `cursorExpired`, and `resyncRequired`; clients refresh authoritative build state when their cursor predates retention. This is not a complete long-term audit archive. Bulk evidence retention and any compliance-grade archive are separate integrations.

The workspace list is an eventually consistent projection with monotonically increasing revisions. A crash between build commit and projection acknowledgement leaves durable retry work. Direct build reads are authoritative; the list can briefly lag. It currently returns the latest 100 builds without pagination and retains its rows until an explicit retention policy is implemented.

HTTP cursor polling, source-byte verification, artifact retention, and a bounded qualification capacity journal are implemented. The capacity journal is not a general quota/billing engine: it admits at most the configured 1–16 containers, holds unknown reservations, retains cancellation tombstones, and requires operator compaction after 256 identities. There is no WebSocket stream, external event sink, shared remote-cache authorization, or autoscaler. Native cloud qualification remains separate from local workerd and subprocess results.

## Cloudflare references

The implementation uses the documented single-alarm scheduler, at-least-once alarm recovery, SQLite-backed storage transactions, and revalidation after external awaits:

- [Durable Object alarms](https://developers.cloudflare.com/durable-objects/api/alarms/)
- [SQLite-backed Durable Object storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
- [Durable Object rules and concurrency](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/)
- [Containers architecture and storage lifetime](https://developers.cloudflare.com/containers/concepts/architecture/)
- [Durable Object Container API](https://developers.cloudflare.com/containers/api/durable-object-container/)

Containers are a potential runner implementation behind the runner adapter; they are not required by or configured in this first control plane.
