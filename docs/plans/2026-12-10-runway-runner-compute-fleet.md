# Runway native compute fleet: admission, scheduling and observability

**Status: implemented domain + private SQLite Durable Object + authorized read-only REST/MCP, not deployed/production qualified.** December 10, 2026. Part of [Runway/Preflight consolidation PR #82](https://github.com/gmackie/flightdeck/pull/82). The external native runner enrollment/attestation transport, provider autoscaling adapters, Verify/flight dispatch coupling, and real Mac/Hetzner fleet cutover still require qualification.

## Decision

Runway owns the worker fleet and its resource budgets. Every native `build`, `maestro` and `sign` Flight Plan v2 leg declares an explicit compute requirement with:

- Operating system: **macOS, Linux or Windows**, architecture `arm64`/`x64`/`any`, pool, expected capabilities and isolated workload type.
- **CPU in millicores, memory in MiB, temporary/scratch disk in MiB**. All three participate in hard reservation admission; no arbitrary overcommit on a host.
- Optional exact host affinity (the actual SimLock owner for device tests); no placement on a different host when the claimed device belongs to another machine.
- Exact build/test/signing toolchain capability IDs (Xcode version, Android SDK, Maestro, simulator provider, isolated signer).

Provider categories include self-hosted Mac minis, Hetzner workers, Cloudflare eligible compute, and other enrolled self-hosted nodes. A Cloudflare Workers/Containers host is never represented as a macOS/Xcode machine. Cloudflare and third-party platform-specific quotas/limits must be resolved from their actual provider authority rather than inferring host-level resources from API success.

**Resource isolation policy:** compiling customer code is untrusted; signing is a separately qualified trusted capability, never an untrusted build step with an injected key. Agents must not be given an arbitrary remote shell on a signing host.

## Implemented source and storage

| Location | Contract / capability |
| --- | --- |
| `packages/delivery/src/runner-fleet.ts` | Deterministic resource validation, runner registration projection, heartbeat/pressure diagnosis, conservative capacity, OS/capability selection, guarded claim/renew/reconcile/release/drain/activate |
| `packages/delivery/src/mobile-flight-plan-v2.ts` | Required compute declarations on build, Maestro, sign legs; iOS must target macOS; toolchain and device capability checks; resource budgets bind plan revision |
| `apps/delivery/src/runner-fleet-do.ts` | One workspace-scoped SQLite Durable Object for fleet state, atomic claim serialization, immutable event persistence, metrics retention and alarms |
| `apps/delivery/src/objects.ts` | Reuses existing Nathan/Gatekeeper-authorized delivery read path to expose fleet snapshot, paginated events and bounded metrics |
| `apps/delivery/src/http-api.ts` | `GET /api/v1/workspaces/:workspaceId/fleet`; `/fleet/events?after=N`; `/fleet/runners/:runnerId/samples?limit=N` |
| `apps/delivery/src/mcp.ts` | Read-only `runway_runner_fleet`, `runway_runner_events`, `runway_runner_samples` tools over the same coordinator |
| `apps/delivery/test/worker.integration.ts` | Miniflare/workerd SQLite DO persistence and authorization tests, including synthetic registered agent metrics and post-restart readback |

The fleet write RPC is **private**, not exposed on the public REST/MCP endpoints. Its `enroll`, `heartbeat`, `reserve`, `begin`, `renew`, `cleanup`, `admission` and `activate` operations require the trusted ingress/runner gateway to authenticate each principal, verify registration/generation and bind an immutable cleanup receipt. The implementation checks registered identity references, generation, sequences and resource bounds, but does **not** independently attest an external host. **Do not enable a public direct-to-DO mutation proxy** or treat a caller-supplied `identityRef`/cleanup ID as proof.

## Safety and resource ledger

Runway's admission calculates allocatable resources conservatively:

- CPU allocatable at most **85% of total logical CPU millicores minus active claims**.
- RAM at most **85% of physical RAM minus reservations**, additionally bounded by the latest host-reported *available* memory after 10%/1 GiB headroom and reservations.
- Scratch disk at most **85% of declared scratch disk minus reservations**, also bounded by the latest *free* scratch volume reading after 10%/2 GiB headroom and active reservations. Disk space is not magically credited on job completion; a fresh host observation is required.
- A runner is schedulable only with an enrollment record, new-generation authenticated monotonic heartbeat, active admission state, *fresh* telemetry, compatible OS/architecture/toolchains/pool, enough headroom and no hard pressure.

These are initial conservative guardrails, not assertions about optimal thresholds for every class. Add per-pool empirical admission curves after measuring real workloads. Consider memory PSI/swap and disk I/O queue latency, not just CPU percentage. Keep build cache footprint, downloaded images, Xcode DerivedData, simulator images and temporary test videos visible as disk consumers.

### Suggested defaults (implemented where noted)

| Check | Value | Runtime interpretation |
| --- | --- | --- |
| Heartbeat freshness | Stale after 30 seconds, offline after 90 seconds | Admission denied when not fresh |
| Heartbeat cadence | 10 seconds **target** | Future enrolled runner agent implementation |
| Reservation duration | 10–300 seconds, renew while active | Never silently free on expiry |
| Fleet alarm | Every 15 seconds while live | Reconcile expired leases and aged metrics |
| CPU pressure | At or above 93% utilization | Stop new admission |
| Memory pressure | At or above 0.70 on reported pressure scale | Stop new admission |
| Swap pressure | At least 2 GiB or one-quarter physical RAM | Stop new admission |
| Disk I/O pressure | At or above 95% busy | Stop new admission |
| Scratch low | Below 2 GiB or 8% total | Stop new admission |
| Recent metrics retention | 48 hours in per-workspace SQLite | Larger history belongs in Dataflare |

The `system.*` metric namespace follows OpenTelemetry's system metrics conventions: CPU utilization, system memory used/available, filesystem usage and I/O, plus `host.*` identity attributes. OpenTelemetry still marks parts of these system metric conventions **Development**; keep the data translation layer versioned rather than assuming frozen instrument names. Reference: https://opentelemetry.io/docs/specs/semconv/system/system-metrics/

## Fault and cleanup semantics

1. A native agent must be enrolled as a **current, authenticated machine identity**, not a user-provided hostname or unauthenticated heartbeat.
2. Runway reserves the chosen host's CPU/RAM/scratch atomically under one operation identity and a monotonically increasing host fence. Only then can the executor dispatch.
3. For Maestro, a separate **SimLock device lease** must resolve to that same runner host; bind host generation, simulator UDID, artifact digest, test suite/shard and the Runway operation fence. If the device does not match, release the attempted reservation after verified cleanup.
4. Renew host and operation leases independently. Heartbeat alone does not prove that a particular process/device is still healthy.
5. An expired or lost native attempt is **reconciling**, never automatically released. Runway quarantines the host if it has an expired or unreconciled job and denies new work.
6. A trusted executor cleanup receipt can release a reservation but a **new observed resource sample** is required before re-admission. Quarantined hosts require a separate deliberate operator policy decision and current healthy telemetry.
7. Never retry a store upload or signing operation simply because the host disconnected. Read back the exact operation/provider ID; unknown external effects remain blocked.
8. Retain immutable state transition events; ephemeral CPU/memory/disk samples may age out after Dataflare export. Protect event retention and implement alert deduplication and escalation.

## Diligent monitoring and remediation roadmap

Implement a small cross-platform runner daemon (Go or Rust; existing Go runner work can be retained) with **separate authenticated control and telemetry loops**. It must report:

- System identity: validated OS/version/kernel, architecture, boot ID, uptime, physical/logical cores, CPU quotas/cgroups when applicable, installed Xcode/Android SDK, Maestro tool versions, runner build digest and enrollment certificate status.
- Utilization: per-CPU time counters/percent, load normalized by CPUs, memory available/used, swap pressure, per-mount filesystem total/free/inode exhaustion, disk I/O latency/utilization, disk write endurance where available, thermal throttling, CPU frequency, and network throughput/packet loss.
- Workload: parent/child process tree, per-job CPU/RAM/disk usage and peak, sandbox/VM/container identity, stale process/child detection, download/cache size, artifact upload latency, and eviction/recovery outcomes.
- Apple/Android devices: SimLock worker/UDID, simulator state, iOS/Android OS images, connected physical devices, boot/install/test availability and quarantine.
- Security: agent identity rotation, capability drift, unauthorized config changes, disk encryption, system patch level, cert expiry, failure to wipe secrets, operator decisions.
- Cost: on-demand vs owned worker cost, per-flight CPU/memory/disk time and fleet idle share, selected worker billing unit. Runners should be ranked by cost, availability, artifact cache warmth and required locality **after** hard safety gates.

Ship short-range metrics into the runner fleet DO (for UI trends), durable events into the Runway outbox, and long-range **Dataflare** views for p50/p95/p99 queue wait, CPU/memory/disk utilization, build time, cache hit ratio, retries, capacity saturation, failure rates, toolchain drift, cost per artifact, and utilization by OS/pool.

A host showing memory pressure, disk pressure, stale heartbeat or incompatible toolchains must be shown as **degraded/not schedulable** rather than silently ignored. Alert/reconcile tasks should route to Mailroom and Kanbanger/agent-SDLC, with OpenApproval controlling disruptive remediation, two-person changes and break glass. Automated cleanup may run only with exact ownership and idempotency, not an unconstrained remote shell.

## Governed unattended runner operations

The v2 [runner automation guard](../../packages/delivery/src/runner-automation.ts) models **enroll, activate, reserve, drain, reboot, patch, resize, cleanup and retire** as action-bound subjects. Each subject pins runner identity, generation, fleet revision, CPU/RAM/disk budget, toolchain/capability digest, current evidence snapshot and target revision. An authenticated Verify adapter must return current passing required checks. Only the matching OpenApproval one-use `ensure → claim` may permit a trusted executor mutation; the result must be independently observed and recorded, or remain uncertain. [Focused tests](../../packages/delivery/tests/runner-automation.test.ts) cover automatic success, pending human reviews, stale/mismatched evidence, claim replay, failed readback and exact budget generation binding.

The safety interlock that **blocks or quarantines a host** for stale telemetry, suspected duplicate dispatch or unconfirmed cleanup remains fail-closed even if Verify or OpenApproval is offline. That protective deny does not reauthorize reboot/repair/reactivation. Reactivation is a new governed operation. A routine reservation policy can auto-approve within a prepublished capacity and cost envelope; high-impact resizing, signer changes, security exceptions and break-glass must use the applicable human/quorum policy. Never make normal heartbeat delivery wait on an approval service.

These are transport-independent domain guards, **not** integrated with the production runner admission gateway. The native executor, trusted attestation source and deployed OpenApproval authority must be wired before physical host effects are enabled.

## Scale and remote execution next steps

- **Connector integration:** create a scoped runner enrollment/attestation gateway (Nathan machine grant/Cloudflare Access service token or a stronger mTLS/TPM-bound mechanism) and signed operation/cleanup receipt validation. The `identityRef` on its own is not proof.
- **Executor integration:** wire `reserve → begin → renew → readback → cleanup` into actual Flight Plan v2 dispatch, align Runway operation clearance and the separate SimLock lease. Reject double scheduling across workspace boundaries sharing the same physical host.
- **Runner management:** safely enroll, rotate, pause, drain, resume, retire, patch and reboot hosts, and enforce per-pool OS/toolchain compatibility with audit and approval. Require an explicit healthy, credentialed heartbeat to reactivate.
- **Provider capacity:** prefer Cloudflare remote build capacity for supported platforms, Hetzner/cloudflared for Linux CI, and existing Mac minis for Apple toolchains; provider APIs manage scaling of *actual* resources (never invent CPU/RAM/disk availability or OS support).
- **Sharding:** the current DO is a bounded per-workspace coordinator. Before thousands of hosts or high-frequency telemetry, shard by `workspaceId:poolId` plus a registry, with a single physical host ownership boundary across pools and tenants.
- **Operational evidence:** running native jobs, reboot/lease-loss and disk exhaustion tests, device/test cleanup, alarms across DO evictions, authentic host telemetry, and production-adapter readback must all pass before Preflight fleet cutover.

### Release criteria

No runner can be considered *eligible* without authenticated live identity and fresh actual OS metrics. Every admitted job has a unique operation/host fence, pinned resource specification and cleanup state. Losing a worker never double-dispatches a native job or automatically frees capacity, and failures/pressure appear in the same Runway flight view, API and MCP tools. The current PR's pure tests and local SQLite worker integration are **not** physical-fleet qualification.
