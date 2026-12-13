# Remote-build execution foundation and qualification handoff

This increment turns the earlier ports into executable Source, runner and artifact implementations, adds a bounded Cloudflare deployment composition, and makes comparative performance claims depend on retained measurements. It is a qualification lane. The checked-in configurations do not enable production execution or the trusted delivery executor.

## What is implemented

```mermaid
flowchart TD
  Client["Authenticated UI and MCP"] --> Build["BuildDO: logical build and attempts"]
  Source["Exact Source acquisition or expiring export"] --> Build
  Build --> Capacity["Durable capacity reservation"]
  Capacity --> Runner["RunnerInstanceDO and Container"]
  Runner --> Objects["Private source, artifacts and evidence"]
  Objects --> Build
  Build --> Receipt["Immutable execution receipt"]
  Receipt --> Verify["Verify and delivery admission"]
```

The final arrow is an integration boundary, not a claim that a report receipt grants admission. `verification.status` and `release.status` remain separate from the build outcome.

| Component       | Implementation and present evidence                                                                                                                                | Qualification still required                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Source          | Full manifest, content SHA-256, Git blob/tree/commit checks; immutable recipes; fresh authorization; private snapshot storage; authenticated local export verified | Native machine authentication, large/binary snapshots, live deployed acquisition                              |
| BuildDO         | Durable effects, leases, idempotency, cancellation, immutable receipts and native workerd restart test                                                             | Real cloud fault/recovery observations with the deployed runner                                               |
| Runner          | Pinned upstream Bazel 9.3.3; real local supervisor execution; bounded argv/resources; uncached tests; complete BEP graph; output collection                        | Cloudflare Container lifecycle, root/nonroot isolation and network boundary                                   |
| Capacity        | One concurrent instance in the qualification configuration; eight total reservations; cancellation tombstones persist before admission                             | Deployed cancellation, lost acknowledgement and instance-stop evidence                                        |
| Artifacts       | Per-workspace private content addresses, byte hashing, exact build/source/recipe binding, durable registration/readback; actual workerd R2 tests                   | Live Cloudflare R2 integration and operational retention policy                                               |
| UI/MCP          | Shared existing gateway; explicit qualification setting and UI banner; production executor stays unavailable in qualification mode                                 | Live gateway wiring and real browser/MCP round trip                                                           |
| Verify          | Real repository/scope enrollment; pinned collector; one-pass observed CI inventory; separate trusted GitHub OIDC upload job                                        | Hosted receipt must be checked per run; build-specific applicability/admission remains a separate integration |
| Comparison gate | Predeclared paired schedule, retained failures/timeouts, comparable fingerprints, block intervals and practical/economic guardrails                                | Representative cloud baseline/candidate experiments with actual cost, bytes and operator effort               |

## Observations, not product claims

The local fixture collector retained four dependency-resolution failures before the environment's proxy/trust configuration was resolved. A later frozen-dependency run retained four successful real Bazel invocations, two matched pairs using the same upstream binary. The analysis correctly reports **no speedup claim**: the sample is small, the treatments are identical, and cloud economic observations are absent.

The actual Node supervisor also executed the pinned Bazel fixture with a declared image-provided dependency lock. It retained a real uncached passing test, complete BEP, the expected output, profile/JUnit/log evidence, and stopped-process observations. Its report explicitly leaves `nativeContainerQualified`, `uidIsolationQualified`, and `networkIsolationQualified` false. Fixture process tests remain distinguishable from those actual Bazel runs.

Native workerd testing runs the real alarm scheduler, SQLite-backed DO state and R2 implementation. It verifies one provider submission across runtime restart, immutable artifact registration, capacity occupancy across restart, and a cancellation-before-reservation tombstone. Its Source/runner peers are fixtures, so that test does not establish a cloud Bazel execution.

Native testing discovered and fixed the unsupported Workers `redirect:"error"` mode. Adapters now use `manual` and reject redirects explicitly. Review also separated build-process stop from paid-container stop, preserved pre-admission cancellation identities, bounded manifest UTF-8 bytes before writes, and kept failed process outcomes independent from diagnostic-upload success.

No customer-selected Engineering Codex policy was provided for this implementation. Code checks and review are local/advisory; they do not manufacture a governed policy receipt, Verify verdict, or merge/release authorization.

## Qualification deployment

`wrangler.qualification.jsonc` defines a separate customer-owned Worker, five SQLite DO classes, one private object bucket and a `durable_object` Container application. It does not modify the existing Flightdeck or Verify Workers. The production-oriented baseline configuration remains separate.

The qualification defaults are:

| Setting                          | Value                                                                     |
| -------------------------------- | ------------------------------------------------------------------------- |
| Engine                           | Upstream Bazel 9.3.3, exact published binary SHA-256                      |
| Base image                       | Node 24.22.3 Bookworm, exact Linux/amd64 image digest                     |
| Instance profile                 | `standard-2`                                                              |
| Concurrent paid instances        | 1                                                                         |
| Total lifetime reservations      | 8; includes failed/uncertain admissions, never silently resets            |
| Attempt timeout                  | Immutable recipe limit; initial fixture recipe uses 120 seconds           |
| Process lease                    | 60 seconds, renewed by durable orchestration                              |
| Container inactivity bound       | 75 seconds, renewed by the runner bridge                                  |
| Evidence publication window      | 300 seconds, separately bounded after process exit                        |
| Output bounds                    | 64 files; 4 MiB per file; 8 MiB total                                     |
| Guest internet                   | Disabled at Container startup                                             |
| Guest identity                   | Reserved nonroot UID/GID 65532; no new privileges; capability set cleared |
| Artifact/provider credentials    | Remain in the Worker/DO boundary; absent from the build environment       |
| Shared action cache and warm JVM | Disabled/unimplemented in this increment                                  |
| Delivery executor v1             | Disabled until its separate interoperability and admission qualification  |

An unknown runner continues to occupy its slot. Capacity is released only from a trusted observation with both `processStopped:true` and `instanceStopped:true`. The runner persists a release intent and retries its acknowledgement through alarms and reconstruction, independently of further BuildDO polling. Its private preflight checks the actual Container image before reservation. A matching existing provider job can be replayed without reacquiring its stopped reservation. Expiry alone does not release capacity, and a released lease identity cannot admit a new job. The journal bounds all identities at 256 and requires explicit operator compaction; it is not a production scheduler.

An empty private qualification bucket was created. Automated approval review blocked the Source-to-bucket transfer and then the Worker/code-and-generated-secret upload because the exact destination account and disclosures require explicit operator authorization. Neither rejected mutation is treated as successful. The retained Source payload is kept outside this repository and is not embedded in the image, public code, or CI artifacts.

## Source access and immutable toolchain inputs

The retained lane has its own authority, distinct from native Source. Its grant binds one exact repository/revision/manifest, the original verified snapshot, exporter provenance and expiry. Every acquisition/read checks the current grant. Removing or expiring it denies future reads. It does not observe native Source revocation or establish a permanent machine credential.

Native Source currently derives owner identity at its trusted Site boundary. The client does not invent that header or treat an arbitrary bearer token as sufficient. The `native-machine` lane stays unqualified until the real authorization provider recognizes its identity.

The original three-file fixture is unchanged. A separate immutable recipe field declares the image-provided lock and dependency bytes:

```json
{
  "runnerToolchain": {
    "schemaVersion": 1,
    "repositoryCacheDigest": "sha256:d0e1612b16385ebcf3e3b16cca82a11e47d5080d0bcba669246ee661d9b31b3f",
    "moduleDigest": "sha256:e1656124824bdd7d59c7bda1fb35681e1ed835a68e092218e21e5afbd0d92b96",
    "moduleLockDigest": "sha256:dda0020b3e780ad7acf5db8d6d88a151911b0ef61d7d5200a80029341bc2cbba"
  }
}
```

The cache manifest includes 230 payloads and 12 native canonical-ID sidecars: 242 entries and 32,371,581 payload bytes. Omitting the sidecars caused a real download-disabled lookup failure; their inclusion preserves Bazel's origin/cache policy. Every inventory entry and lockfile is checked against its digest before execution. The materializer adds the lock only for the exact qualified `MODULE.bazel`, refuses a conflicting source lock, and records the overlay separately from Source provenance.

This is a bounded fixture toolchain, not a general repository dependency service. Broader repositories need their own admitted closure, resources, inputs and qualification evidence.

## Reproducible image preparation

The image can be built with the pinned Dockerfile and qualified dependency directory. On a host without Docker, `prepare-image.mjs` creates a deterministic application layer and an exact input inventory. It never authenticates, uploads, or deploys anything.

```sh
node build-runtime/deploy/prepare-image.mjs \
  --bazel-binary /absolute/path/bazel-9.3.3-linux-x86_64 \
  --dependencies /absolute/path/qualified-dependencies \
  --output /absolute/path/new-image-inputs
```

The dependency directory must contain `cache-manifest.json`, `MODULE.bazel.lock`, and the exact listed files below `cache/`. It is produced from a real upstream fetch of the fixture, then independently verified; an arbitrary empty cache cannot pass. The layer contains public runtime code, the published Bazel binary and public upstream dependencies. It contains no Source export, gateway credential or customer source bytes.

An operator can use the checksum-verified `crane` CLI to assemble that layer with the pinned base into a local archive. Registry push is a separate authorized action. After push, use the resulting immutable Cloudflare managed-registry digest, prepare the image for the Containers runtime, and configure it as the named `bazel` image. The recipe image digest must equal that actual image, never a tag or example digest.

## Completing cloud qualification

The reviewable next deployment consists of the exact reviewed Worker bundle, the immutable runner image, a generated gateway secret, the private qualification bucket, the scoped Source export grant, and a recipe limited to the fixture targets. No existing production Worker is replaced.

Once destination authorization is recorded, perform the qualified image push/preparation, upload verified Source bytes to their private content address, configure exact recipes/grants, and deploy the Worker. Read back the image mapping, bindings and deployment identity. Run authenticated capability/planning checks before enabling only the qualification lane.

Then retain actual evidence for normal completion, duplicate submission, cancellation, lease expiry, ambiguous acknowledgement, container stop, and private artifact readback. Confirm the container has stopped after each case. Keep the production executor flag closed. A successful cloud fixture establishes the narrow lane; it does not satisfy the larger plan's cache, fleet, swarm, binary-source, enterprise auth, or economic gates.

The cockpit additionally requires `BUILD_RUNTIME_ALLOW_QUALIFICATION=true` to admit this lane. It exposes `qualificationMode:true` and `executionQualified:false`, and labels results as qualification outcomes without release authority. Missing/unqualified capabilities remain unavailable.

## Winning gate and next implementation order

The benchmark policy is frozen before collecting a comparison. It retains every scheduled arm, checks exact workload/source/toolchain/resources/cache/test semantics, and includes negative outcomes. Required unknown cost/transfer metrics block a win; they are never replaced with zero. Tail claims require enough matched pairs and independent blocks. The proposed practical p95 improvement threshold from the plan is a decision criterion, not a measured result.

After cloud qualification, implement private trusted AC/CAS storage and compare it with an optimized upstream baseline. Then qualify dependency/image locality, warm capacity/JVM behavior, affected-target defaults, prewarming during agent work, and bounded swarm sharing. Support representative language/toolchain cohorts before broad defaults. REAPI and Bazel core patches remain independent decisions driven by a measured bottleneck and maintenance economics. Engine forks must keep upstream compatibility/conformance and upgrade cost visible in the same decision.

The full work remains tracked in [the north-star plan](../../docs/plans/remote-build-platform/README.md) and its backlog. This execution foundation does not mark all planned work complete.

## Primary contracts

- [Cloudflare Container scheduling policies](https://developers.cloudflare.com/containers/configuration/scheduling-policy/)
- [Cloudflare Container API](https://developers.cloudflare.com/containers/api/durable-object-container/)
- [Cloudflare immutable image management](https://developers.cloudflare.com/containers/guides/image-management/)
- [Bazel 9.3.3 release](https://github.com/bazelbuild/bazel/releases/tag/9.3.3)
- [Bazel build event protocol](https://bazel.build/remote/bep)
- [Crane image mutation and archive output](https://github.com/google/go-containerregistry/blob/v0.22.1/cmd/crane/doc/crane_mutate.md)
- [Verify report scope and pinned collector](../verify/README.md)
