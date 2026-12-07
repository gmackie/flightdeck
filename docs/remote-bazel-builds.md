# Remote Bazel builds in Flightdeck

Decision date: 2026-12-07.

The [full platform plan](plans/remote-build-platform/README.md) expands this increment into the north-star Source/Flightdeck/Verify operating loop, with detailed contracts, data-plane and MCP design, language qualification, rollout gates, and a dependency-linked backlog. The implementation status below remains the baseline; the full plan does not activate runtime capabilities.

> Repository layout: `build-runtime/` and `worker/` in this draft contain the native control plane and Site ingress code. The three new UI files are also retained under `apps/delivery/public/prototype/` as an explicit design reference; they are not wired into the native delivery application's API. The hosted Flightdeck Site has its own source checkout and build packaging. Sections below mentioning root `dist/`, Site packaging scripts, `npm test` with 49 checks, or asset-fidelity tests refer to that Site checkout. In this GitHub repository, run `node --test build-runtime/test/*.test.mjs worker/tests/*.test.mjs` for the 45 runtime and gateway checks. The added `builds` workflow runs those checks without changing existing delivery or repository CI.

Start with an upstream-compatible remote Bazel invocation service. Keep source, execution and acceptance under their existing authorities. Do not make the first increment depend on a fork of Bazel, a replacement action graph, or a new delivery clearance schema.

## Delivery status

| Surface | This increment | Activation boundary |
| --- | --- | --- |
| Flightdeck build cockpit | Responsive live connection/empty state, explicit sample mode, plan review, build details, attempts, events, evidence and configuration inspection | Live records require a configured native runtime; sample records never enter it |
| Site REST and MCP | Shared authenticated orchestration service, bounded validation, immutable plan review, runtime forwarding, explicit unavailable/unknown outcomes | Site runtime URL, workspace and credential are server configuration |
| Native BuildDO runtime | Independently deployable durable control-plane implementation and contract tests | Source resolution, actual runner execution and artifact registration require qualified adapters |
| Source | Exact source identity and the current bounded snapshot contract are preserved | A build adapter must authenticate to Source and resolve an immutable build recipe; no unattended grant is invented |
| Verify | Execution evidence and acceptance remain separate; no copied boolean authorizes delivery | Authoritative evidence ingestion, applicability and admission must be qualified with the native Verify service |
| Existing Flightdeck experience | Original cockpit, flight plans, release/preview fixtures, diagrams and downloads retained | Existing browser simulations stay labeled as simulations |
| Bazel execution performance | No production benchmark or connected Bazel run is claimed by these tests | Qualify a real Linux runner and a representative repository before making performance claims |

The Site and its MCP gateway can be published independently of the executor. Hosting the UI does not provision a fleet or turn a sample build into real evidence.

## Authority and integration

Source owns repositories, immutable Git objects, snapshots and guarded source mutations. Flightdeck owns physical execution, attempts, runner leases, artifacts and delivery. Verify owns required claims, evidence applicability and admission. A client can request an operation and inspect authorized projections; it cannot supply its own acceptance or a replacement provider receipt.

```mermaid
flowchart TD
  Clients["UI and MCP clients"] --> Gateway["Flightdeck orchestration"]
  Source["Source: pinned snapshot"] --> Gateway
  Gateway --> Build["BuildDO: one logical build"]
  Build --> Runner["Reusable runner lease"]
  Runner --> Artifact["Immutable outputs and evidence"]
  Artifact --> Verify["Verify: applicability and admission"]
  Verify --> Delivery["Flightdeck delivery clearance"]
  Artifact --> Delivery
```

Flightdeck's native delivery implementation is already proposed in [PR 69](https://github.com/gmackie/flightdeck/pull/69), inspected at `08e8c2d23377120e9fc04f940b1da3bf3d1c995a`. Its shared `DeliveryService`, persisted operation claims, exact `ClearanceSubject` and `EXECUTOR` binding remain the intended delivery path. The Site gateway is a build interface and a deployment option; it does not supersede that native identity, policy or clearance system.

The Bazel runtime implements an executor seam for a build leg. Native delivery submits one immutable operation and subsequently reads back the same operation. Build recipe documents must actually be stored and resolvable by their digest. Adding a hash to a subject without retaining the document it identifies is insufficient.

## One BuildDO per logical build

A BuildDO holds the admitted immutable spec, durable state, attempts, current generation/fence, event journal and pending side effects. It remains addressable after a runner exits. It does not run the JVM and it is not created per Bazel action.

Keep these identities separate:

| Identity | Meaning |
| --- | --- |
| Build ID | Stable identity of one logical build and its history |
| Spec digest | Canonical effective inputs, configuration, toolchain, plugin versions and policy bounds |
| Attempt ID | One observed execution attempt; retries append history |
| Fence/generation | Authority to report progress or commit results for the current attempt |
| Runner lease | Temporary right to use a compatible isolated runner slot |
| Native operation ID | Immutable idempotency identity for a claimed delivery leg |
| Verify subject/verdict | Applicability and acceptance of exact evidence for a consumer |

The convenience build API can append an attempt only when the previous attempt is known terminal and cleanup permits it. A native delivery operation cannot be replaced through that convenience retry route. Delivery retries must follow its own plan, attempt and fresh-clearance semantics. Timeouts and lost acknowledgements trigger readback; they do not prove a failed, effect-free build.

Cancellation revokes result authority and records a stop intent. A separate cleanup state records whether the runner actually stopped. A stale or partitioned runner may still consume CPU; its old fence must not publish a new authoritative result. Tests distinguish logical cancellation from confirmed process cleanup.

State changes, event sequence allocation and outbox intents are persisted together. External I/O happens outside that local transaction and completion rechecks the current generation. There is no cross-object or R2-plus-SQLite atomic transaction. Retrying an outbox delivery uses a stable event identity.

Cloudflare gives each Durable Object one alarm with at-least-once execution. The implementation must persist pending deadlines and explicitly schedule the earliest required reconciliation; automatic retry limits cannot be treated as a permanent background loop. [Cloudflare alarm contract](https://developers.cloudflare.com/durable-objects/api/alarms/).

## Remote invocation before remote action execution

The first physical unit is one `bazel build` or `bazel test` invocation in an isolated Linux runner. Bazel retains loading, analysis, local scheduling and correctness semantics. Remote cache and Remote Execution API integrations can be added behind qualified configuration later; an HTTP runner service is not itself a Bazel Remote Execution API server.

Bazel's own [Build Event Protocol](https://bazel.build/remote/bep) supplies execution and test evidence. The runner should retain BEP, test reports, logs and a profile, then upload actual output bytes and an immutable manifest. An exit code of zero before artifact registration is not a reusable artifact receipt. Test failures are observations, not missing infrastructure evidence; retries must not erase them.

This split provides an early useful product without inheriting Bazel core maintenance. A later fork proposal should be driven by measured repeated analysis, package loading or sharing costs in real workloads. Keep any core experiment behind the same runner and evidence contract so the product can compare it against upstream Bazel.

## Defaults and plugins

The inspected presets are explicit and bounded. The connected runtime supplies authoritative defaults; bundled Site presets are labeled provisional until observed from it. The pinned build spec records the effective values, so changing a future default does not mutate an admitted build. Runtime execution, prewarming and the native delivery bridge each default to disabled until their adapter conformance requirements are satisfied.

| Preset | Command | Compilation | Output download | Time budget | Attempt budget |
| --- | --- | --- | --- | --- | --- |
| Balanced | `test` | `fastbuild` | `toplevel` | 30 minutes | 2 |
| Fast feedback | `test` | `fastbuild` | `minimal` | 15 minutes | 1 |
| Release | `test` | `opt` | `toplevel` | 60 minutes | 1 |

These are product starting points, not benchmark-derived optimal settings. They do not choose a floating Bazel version or an unpinned container image. The trusted recipe resolver must supply a Bazel version, toolchain image digest, complete source identity, recipe/configuration digests, network/trust policy and supported plugin versions before execution.

The initial plugin catalog covers BEP, execution profiles, test reports and artifact manifests. Plugins describe qualified evidence collectors. Complete BEP and immutable artifact registration remain baseline success requirements even if a client omits those collector IDs; optional plugin selection cannot weaken them. A plugin ID is not permission to execute arbitrary uploaded JavaScript, arbitrary shell commands or a caller-selected callback URL. The first control-plane package exposes the plugin contract; physical collection is a runner responsibility and is not fabricated when a runner is absent.

For a broader configuration system, use this precedence: organization policy constraints, repository profile, then permitted invocation overrides. First resolve a complete immutable effective spec; then apply policy validation. Policy floors cannot be lowered by repository files or CLI flags. Changes to result-affecting plugin versions/configuration belong in the spec identity. Merely adding a new consumer's acceptance policy should trigger fresh applicability evaluation rather than automatically rebuilding unchanged outputs.

## Prewarming and the runner pool

Prewarming is a bounded lease on capacity and prepared state. Triggering it while an agent reads source or prepares a patch can overlap image startup, toolchain preparation, immutable source downloads and dependency cache preparation with useful work.

BuildDO and runner ownership must remain separate. A pool can reuse compatible warm runners across builds while each logical build keeps independent state. Compatibility needs at least tenant/trust scope, image/toolchain identity, architecture, Bazel startup options and relevant execution policy. It must not share secret-bearing workspaces across trust boundaries.

Warm state has different levels: an available VM, an available image/filesystem snapshot, downloaded dependencies and a live Bazel server are separate observations. A filesystem snapshot alone does not demonstrate a retained JVM analysis graph. Cloudflare's [Container API](https://developers.cloudflare.com/containers/api/durable-object-container/) starts a Linux VM under a Durable Object; `running` does not establish application readiness. The runner must report an explicit ready observation before receiving build work.

Prewarm budget controls should include TTL, per-tenant slot limits, cancellation, idle eviction and observed reuse. The first gateway exposes prewarm admission/readback and rejects unavailable adapters. A configured adapter must actually provide the lease and readiness semantics before the UI reports a warm runner.

## Source identity and current limits

The inspected [Source reference runtime](https://github.com/gmackie/source/blob/main/docs/implementation/source-runtime.md) exposes `acquire_plan` through `POST /api/runtime/run`. Its plan includes repository, exact revision, Git `treeOid`, canonical `manifestDigest`, file entries, byte counts, missing paths and `completeSnapshot`.

Git commit/tree OIDs are SHA-1 in the current Source implementation. The sorted file manifest has a separate `sha256:` identity. They are preserved as different fields; a Git tree OID is never relabeled a SHA-256 digest. Native Flightdeck's `candidate.treeDigest` maps to the canonical manifest digest under the documented adapter, while the original Git identities remain in provenance.

Initial build acquisition requires `completeSnapshot: true`, no missing paths and verified bytes. Caller-selected paths are not a proved Bazel input closure. A requested target or `aquery` output by itself is insufficient justification for omitting arbitrary repository files from an unqualified build.

The current Source runtime supports at most 512 regular/executable UTF-8 files, 4 MiB total and 256 KiB per file. Symlinks, submodules and arbitrary binary files are outside that implemented envelope. These bounds admit useful small integration repositories; they do not qualify an enterprise monorepo. A larger native Git/object acquisition adapter and retention pins are separate work.

The Source implementation currently does not expose the build-specific immutable recipe resolver required by the executor seam. The runtime's Source adapter port must bridge its actual acquisition API and a trusted recipe registry; configuring the Source UI URL alone does not satisfy this requirement.

## Shared REST and MCP service

Both interfaces dispatch the same bounded operations from `worker/index.mjs`.

| MCP tool | REST surface | Outcome |
| --- | --- | --- |
| `build_defaults_get` | `GET /api/builds/defaults` | Profiles, plugins, observed capabilities and connection state |
| `build_plan_create` | `POST /api/builds/plan` | Reviewable input plan; unresolved drafts carry blockers |
| `build_submit` | `POST /api/builds` | Durable build handle after admission, never completion implied |
| `builds_list` | `GET /api/builds` | Native workspace projection; no sample substitution |
| `build_get` | `GET /api/builds/:id` | Current state and retained attempts |
| `build_events_read` | `GET /api/builds/:id/events` | Bounded durable journal after a sequence |
| `build_cancel` | `POST /api/builds/:id/cancel` | Cancellation request with independent cleanup |
| `build_retry` | `POST /api/builds/:id/retry` | Explicit safe new attempt, subject to runtime constraints |
| `build_prewarm` | `POST /api/prewarm` | Bounded native prewarm lease |
| `build_prewarm_get` | `GET /api/prewarm/:id` | Observed lease state |

The endpoint implements MCP 2026-07-28 core discovery, tools and resources. Each request carries its protocol and client capabilities; HTTP routing headers must match the body. Long builds use durable domain handles and status/event reads. Optional MCP Tasks, Events, Apps and subscriptions are deliberately not advertised until their actual semantics are implemented. The domain journal is not misrepresented as the optional Events extension. [MCP specification](https://modelcontextprotocol.io/specification/2026-07-28/).

Site ingress uses the authenticated user identity supplied by the hosting platform, with optional configured identity restriction. The native service URL, token and workspace are server-controlled. The gateway does not accept a runtime URL or provider credentials from a plan. Redirects are rejected; requests, responses, targets and event pages are bounded. A mutation timeout is reported as uncertain so a client can reuse the same idempotency identity or inspect state.

The standalone executor has its own deployment trust boundary. Do not expose an unauthenticated executor merely because the Site is private. Native delivery should use its fixed `EXECUTOR` service binding and existing identity/clearance path. The convenience build API is not a bypass around release admission.

## Evidence and Verify

Build status answers whether execution completed under its admitted inputs. An artifact manifest identifies persisted output bytes. Verify decides whether that evidence supports the exact required claims under current policy and trust. Flightdeck's delivery clearance decides whether an exact next leg can start. These remain separate records even if a user interface places them beside each other.

Reused compile output may be applicable to a new consumer, but evidence must retain its original producer and source provenance. New policy, required checks, test environment or expiry may require new assessment or tests without making every compilation physically necessary. No cache hit, passing process, reviewer badge or copied `accepted: true` substitutes for an authoritative current verdict.

## Next qualification gates

Connect one small complete Source repository and a pinned trusted toolchain image. Qualify source materialization against the manifest, run a real Bazel test, persist artifacts/evidence, and reconcile the same operation after an intentionally lost acknowledgement. Then prove cancellation cleanup, stale-fence rejection, runner loss and restart behavior on actual Cloudflare SQLite Durable Objects and the chosen runner host.

Next, qualify Verify ingestion/applicability and a native Flightdeck build leg against the registered adapter revision. Only that integrated observation supports claiming an end-to-end build-to-clearance path. Keep large-repository support, action-level remote execution, shared Skyframe experiments and a Bazel fork as separate measured increments.

## Local validation and packaging

The Site build embeds every retained asset in a standalone Worker so existing pages, diagrams and downloads survive the static-to-server migration. `tests/site-artifact.test.mjs` checks byte fidelity, compressed/HEAD/conditional responses and MCP discovery. Gateway and runtime tests exercise their actual command handlers with explicit test adapters; fixture success is not a real Bazel run. The build workspace was visually exercised on desktop and in actual 390 px and 834 px browser frame viewports, including mobile build drilldown, the planner, defaults and prewarm panels. Both narrow documents had equal scroll and client widths; no horizontal page overflow was observed.

The checked-in `dist/` files remain the Site's editable static sources. Generated `dist/server/` and `dist/.openai/` output is ignored. Run `npm run build`, then `npm run validate`, and the focused gateway/runtime test commands documented alongside each implementation. Managed visual preview uses the Sites preview launcher and `npm run dev`.

### Recorded checks for this increment

`npm test` passes 49 checks: 30 runtime domain/HTTP contract checks, 15 gateway/MCP checks and four complete Site artifact checks. The runtime HTTP checks execute the actual adapter class with explicit Node test shims for Cloudflare base classes and storage. They are not a native workerd or live SQLite Durable Object test.

The existing operations-routing, cockpit-integration and Flightdeck-integration suites pass another 29 checks. Syntax checks and `git diff --check` pass. Desktop, phone and tablet browser review covered explicit sample mode, source-hash validation, blocked sample execution, artifacts, plan inspection and responsive navigation.

A local Wrangler dependency installation was terminated before completing; no successful Wrangler bundle or native workerd execution is claimed. Real Source, runner and artifact adapter conformance, a full remote Bazel run, durable restarts on Cloudflare and Verify admission remain deployment qualification work. All execution activation flags in the checked-in runtime configuration remain false.
