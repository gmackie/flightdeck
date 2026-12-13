# Bounded Bazel runner and Container bridge

This directory implements the initial real execution lane: a Linux supervisor runs a pinned Bazel binary against an exact verified Source snapshot; a `RunnerInstanceDO` owns the corresponding Cloudflare Container and stages evidence through the private artifact adapter. `BuildDO` retains logical build identity, while the existing `RunnerDO` remains the pool coordinator. This implementation uses a fresh Container and Bazel batch process for each admitted provider job. Warm reuse, shared actions and remote execution are later qualification steps.

## Present qualification

As of 2026-12-07, the Linux supervisor has run the real, checksum-verified upstream Bazel 9.3.3 fixture with download-disabled dependencies. It observed an uncached passing test, a complete BEP graph, the expected output digest, profile and JUnit evidence, and stopped processes. The actual-Bazel test is explicitly invoked; ordinary process fixtures are identified as `subprocess-fixture` in their evidence.

Local execution does **not** qualify Cloudflare Container lifecycle, reserved-UID isolation, the cloud network boundary or production operation. The Container tests exercise adapter contracts using a storage/class shim. Live platform qualification must demonstrate these properties on the exact final image and deployment. Admission is disabled unless the trusted deployment sets `RUNNER_ADAPTER_ENABLED=true`.

## Files and trust boundaries

| File              | Responsibility                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| `container.mjs`   | Durable provider identity, Container start/readback/stop, lease handling, trusted Source reads and artifact staging |
| `server.mjs`      | Private authenticated HTTP control on port 8080; no public execution endpoint                                       |
| `supervisor.mjs`  | Exact binary/version checks, durable local state, bounded process execution, watchdog and cleanup                   |
| `materialize.mjs` | Snapshot verification and exclusive publication of readonly source files                                            |
| `toolchain.mjs`   | Inventory verification and explicitly declared image-provided module lock                                           |
| `processes.mjs`   | Linux process-group and reserved-UID cleanup with observed stop                                                     |
| `evidence.mjs`    | BEP graph validation, bounded local output collection and execution metadata                                        |
| `protocol.mjs`    | Existing v1 port validation, fixed argv construction and output limits                                              |

The bridge reads Source and recipe data through trusted adapters. The Container receives bytes and a per-instance control token, but receives no Source, R2, artifact or cloud provider credentials. The child process environment is an allowlist; it does not inherit the supervisor's control token. Source content, commands in build files, BEP contents and produced files remain untrusted data.

The production supervisor runs as UID 0. Builds run as reserved UID/GID 65532 with supplementary groups cleared, capabilities removed and `no_new_privs`. Source directories are readonly and root-owned. Writable home, temporary, output and generated-evidence directories belong to the build UID; captured stdout/stderr and the supervisor state remain root-owned. These controls require cloud qualification before treating the Container as an accepted isolation boundary for hostile workloads. See [Cloudflare's Container API](https://developers.cloudflare.com/containers/api/durable-object-container/) for the platform lifecycle and [Sandbox security guidance](https://developers.cloudflare.com/sandbox/concepts/security/) for the broader isolation model.

## Existing v1 runner port

| Operation                      | Request                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------- |
| `POST /v1/leases`              | `{workspaceId,buildId,attemptId,specDigest,spec,snapshotHandle,lease:{id,fence,expiresAt}}` |
| `POST /v1/leases/:id/poll`     | `{workspaceId,attemptId,fence,expiresAt}`                                                   |
| `POST /v1/leases/:id/readback` | `{workspaceId,attemptId,fence}`                                                             |
| `POST /v1/leases/:id/cancel`   | `{workspaceId,attemptId,fence,revocationFence}`                                             |

The bridge registers a durable `runner-job:<uuid>` before dispatch. Reusing the same lease with different immutable inputs fails. Retrying an admitted request reads the original provider job and never creates a second execution. A cancellation tombstone prevents a later submit, including cancellation that arrives before the first submit. The bridge waits for its in-flight driver before it confirms cancellation, preventing an outstanding start from overtaking cleanup.

`readback` is a fresh observation of the same operation; it does not renew an execution lease or submit absent work. A result can be reconciled after lease expiry only when its trusted finish time is between admission and the admitted lease/deadline. A lost Container or changed supervisor boot identity is never silently restarted under the old provider identity.

`processStopped:true` means the build processes are stopped. `instanceStopped:true` additionally means the bridge observed the Container stopped, awaited its destruction, or confirmed a never-started tombstone. Capacity remains occupied during artifact export and uncertain cleanup. A retention record or expired lease alone does not establish physical termination.

The runner durably records a pending capacity-release intent together with confirmed physical stop and an alarm. It calls the private `RUNNER_CAPACITY` binding and persists acknowledgement only after `{released:true}`. Failed or lost acknowledgements retry with bounded backoff through DO reconstruction; only acknowledged cleanup removes the alarm. This remains active when `BuildDO` has already finalized a failed execution and no longer polls the runner. Repeated release is idempotent for the immutable lease identity.

Before reserving capacity, trusted composition calls `createRunnerAdapter(env).preflight(input)`. The exact instance's internal RPC checks its current Container image mapping and returns `{ready:true,leaseId,workspaceId,admittedProviderReference}` without admitting or starting work. The reference is null for new work. For a matching, non-revoked prior admission, preflight validates the immutable inputs and returns its exact durable provider reference; trusted composition can replay that operation without reserving capacity again, including after completion and release. This recovers a lost submit acknowledgement without permitting new work under a released identity. Submit checks again. A configuration/expiry race that occurs with no prior provider operation creates a durable rejection tombstone and releases the reservation; an unexpected running Container cannot receive this no-effect treatment. The tombstone prevents later configuration repair from starting the rejected lease after release.

## Outcome and evidence rules

Success requires observed exit zero, confirmed process cleanup, complete BEP, an allowed test-cache result and a retained artifact manifest. The BEP checker validates unique/announced event identities, graph closure, the final marker and agreement with the actual process exit. See [Bazel's Build Event Protocol](https://bazel.build/remote/bep).

A trusted nonzero exit within execution authority is a failure even if optional diagnostics or mandatory BEP cannot subsequently be published. Such failures carry incomplete diagnostics explicitly. A late or unbound failure remains unknown. Exit zero with missing/incomplete BEP also remains unknown. Diagnostic transport failure does not rewrite an already authoritative failed execution as unknown.

The supervisor records exact argv, binary/image/recipe identity, Source manifest identity, toolchain overlay provenance, exit/signal, times, cleanup state and collector statuses. Profile and JUnit are optional diagnostics: missing profile is recorded as incomplete, and JUnit reports complete, missing or not applicable. BEP and artifact registration are required evidence. Outputs must be bounded regular files under the job output base; symlink traversal, hard links, remote output URIs and unsupported inline output fail closed.

Every `test` invocation uses `--cache_test_results=no`. Remote result acceptance and upload are disabled in this lane. A new invocation timestamp is not evidence that cached tests reran. The collector rejects an unexpected cached-test observation as incomplete evidence. Repository RC files are ignored and caller-supplied shell command strings are not accepted; the command builder constructs only the qualified arguments. Flag semantics are documented in the [Bazel command-line reference](https://bazel.build/reference/command-line-reference).

## Resource and time bounds

| Resource                   | Initial bound                                                                    |
| -------------------------- | -------------------------------------------------------------------------------- |
| Source                     | Complete UTF-8 regular/executable snapshot; 512 files, 4 MiB total, 256 KiB/file |
| Serialized source response | 26 MiB, accounting for JSON escaping                                             |
| Private supervisor request | 28 MiB                                                                           |
| Execution lease            | At most 90 seconds ahead; current orchestration renews a shorter lease           |
| Overall execution          | Immutable specification timeout; fixture uses 120 seconds                        |
| Container inactivity       | 75 seconds, reset after DO reconstruction and during operation                   |
| Post-exit publication      | 300 seconds, checked again after artifact I/O                                    |
| Child resources            | Two jobs, 2 GiB JVM heap, 256 processes, 512 open files by default               |
| Internal file size         | 256 MiB per file through `prlimit`; independent from exported-file limit         |
| Job disk                   | 2 GiB monitored soft threshold; platform disk capacity remains the hard bound    |
| Captured stdout/stderr     | 512 KiB each; truncation and original byte counts recorded                       |
| Export                     | 64 files, 4 MiB/file, 8 MiB total; 12 MiB serialized envelope                    |

The independent supervisor watchdog revokes expired work even without another client poll. Termination covers the process group and, in production, all processes using the reserved build UID, including descendants that create new sessions. Startup reconciles persisted nonconfirmed processes before becoming ready. Disk monitoring is periodic and can overshoot; these settings are a bounded initial profile, not a general resource scheduler.

Internal process files need a larger allowance than exported artifacts: the pinned Bazel distribution expands a server JAR exceeding 120 MB. Keeping a 4 MiB `RLIMIT_FSIZE` for internal writes would prevent Bazel startup. Output publication retains its separate 4 MiB/file limit.

## Immutable offline dependency input

The fixture's original three Source files remain unchanged. Its immutable recipe declares:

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

Place `cache/`, `cache-manifest.json` and `MODULE.bazel.lock` under `/opt/flightdeck/dependencies`. Startup verifies the canonical inventory digest and each file's bytes, then verifies the lock. The qualified inventory contains 230 payloads plus 12 native zero-byte canonical-ID sidecars, totaling 242 entries and 32,371,581 payload bytes. The sidecars preserve Bazel's [canonical-ID cache matching](https://bazel.build/rules/lib/repo/http#http_archive-canonical_id). Exclude unrelated locks and the repository contents cache.

The overlay is accepted only for the exact pinned Source `MODULE.bazel`. It adds a missing lock without overwriting Source content; an existing lock must match exactly. Evidence labels an added lock `declared-toolchain-overlay` and retains the original Source manifest identity. The command uses download-disabled repository caching and `--lockfile_mode=error`. This exact fixture closure does not qualify arbitrary repositories.

## Image and deployment wiring

`Dockerfile` uses the pinned Linux/amd64 Node 24.22.3 Bookworm base and a required BuildKit named context, `runner-inputs`, containing the output of `deploy/prepare-image.mjs`. That verified layer includes the exact runtime code, checksum-verified Bazel 9.3.3 binary, qualified dependency inventory/lock and Bazel/Flightdeck licenses. It installs no npm or apt packages. The final OCI digest binds code and dependencies; the Source snapshot itself does not belong in the image. See [the deployment handoff](../deploy/README.md) for deterministic input preparation, exact account/resource configuration and the separate approval boundary for external writes.

After preparing those inputs, a Docker-equipped host can build locally with:

```sh
docker buildx build --platform linux/amd64 --load \
  --build-context runner-inputs=/absolute/path/new-image-inputs \
  --file build-runtime/runner/Dockerfile --tag flightdeck-runner:qualification build-runtime
```

The named context is the prepared output directory containing `layer/`, not an arbitrary repository/cache directory. The daemonless OCI assembly path consumes the same prepared layer. No private Source export or deployment credential is part of either build path.

The bridge requires `WORKSPACE_ID`, `RUNNER_INSTANCES`, `RUNNER_CAPACITY`, `RUNNER_BAZEL_VERSION`, `RUNNER_BAZEL_SHA256`, `RUNNER_IMAGE_DIGEST`, the selected `RUNNER_IMAGE_KEY` (default `bazel`) and `RUNNER_INSTANCE_TYPE` (default `standard-2`). Trusted Source and Artifact adapters are injected as bindings; fixed HTTPS adapters with separate credentials are a supported deployment alternative. Redirects are rejected. The Container image mapping must resolve to the exact admitted image digest. `durable_object` scheduling and its direct Container lifecycle follow the [current scheduling-policy documentation](https://developers.cloudflare.com/containers/configuration/scheduling-policy/); concurrency and spend limits belong to the durable capacity controller.

## Verification commands

Run the deterministic adapter and real Linux process tests from the repository root:

```sh
node --test build-runtime/runner/test/container.test.mjs build-runtime/runner/test/process.test.mjs
```

Run actual Bazel qualification explicitly with the verified binary and dependency closure available:

```sh
FLIGHTDECK_BAZEL_BINARY=/path/to/verified/bazel-9.3.3-linux-x86_64 \
FLIGHTDECK_BAZEL_FIXTURE=/path/to/resolved-fixture \
FLIGHTDECK_BAZEL_TOOLCHAIN=/path/to/verified-dependencies \
FLIGHTDECK_RUNNER_REPORT=/path/to/qualification-report \
node --test build-runtime/runner/test/bazel.integration.mjs
```

The integration report preserves actual exit, BEP, test and output observations, and explicitly leaves native Container, UID and network isolation qualification false. Cloud qualification must additionally cover real startup identity, reserved-UID source protection and process cleanup, disabled egress, lease expiry without client traffic, cancellation during startup/publication, DO/Container restart, lost acknowledgements, artifact failure, and paid-capacity release only after observed instance stop. No performance claim follows from this correctness fixture.
