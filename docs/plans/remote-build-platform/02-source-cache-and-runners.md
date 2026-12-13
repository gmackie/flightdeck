# Source, cache, and runner data plane

Date: 2026-12-07

Status: proposed implementation plan; capability observations are identified separately

Scope: the Cloudflare-native data plane supporting Source, Flightdeck, Verify, and ADLC development cohorts

## 1. Outcome and observed starting point

The target is an execution service that moves exact input bytes once where practical, starts compatible capacity before it is needed, runs an immutable build specification, and retains independently inspectable evidence. BuildDO remains the identity of one logical build. Shared bytes and physical capacity have their own ownership and lifetime.

This document proposes future work. It does not declare the current prototype production-qualified.

| Surface | Observed baseline on 2026-12-07 | Required next capability |
|---|---|---|
| Flightdeck | Published UI and authenticated MCP read path; runtime connection reports missing configuration; PR76 contains the gated control plane | Connect and qualify the Source, runner, artifact, and Verify adapters |
| Source | D1/R2 runtime; productionQualified false; snapshot acquisition limited to 512 files, 4 MiB total, 256 KiB per file; individual object, manifest, and metadata bounds are 1 MiB | Binary-safe content transport, paged manifests, complete large snapshots, leases, and streaming materialization |
| Source cohorts | Metadata planner supports at most 128 members, 8,192 assignments, 4,096 unique objects, 128 paths per member, and 2 MiB metadata | Actual transfer, shared fetches, consumer leases, cancellation, and fleet scheduling |
| Integrations | Source reports Verify, OpenApproval, Flightdeck, and Bob providers unconfigured | Authenticated, versioned provider contracts and end-to-end qualification |
| RunnerDO | Prototype warm-pool coordination | Pool inventory plus separately identified physical runner instances |

The baseline builds on [Source runtime documentation](https://github.com/gmackie/source/blob/main/docs/implementation/source-runtime.md), its [execution architecture](https://github.com/gmackie/source/blob/main/docs/architecture/verify-flightdeck-execution.md), and [Flightdeck PR76](https://github.com/gmackie/flightdeck/pull/76). A cohort plan is currently a description of shared work, not evidence that any content was transferred or any swarm executed.

## 2. Resource identity and authority

Use resources with independently meaningful lifecycles. A reference from one Durable Object to another does not create automatic ownership, garbage collection, transactions, or cancellation propagation.

| Resource | Owns | Does not own |
|---|---|---|
| BuildDO | Immutable build specification, attempts, deadlines, receipts, consumer-visible state | Reusable fleet capacity or shared blob retention |
| RunnerDO | Existing pool identity, warmup requests, compatibility class, capacity accounting | One permanent container for every logical build |
| RunnerInstanceDO, new | A specific physical runner resource, container generation, lease, readiness, cleanup and observed termination | Whether evidence satisfies Verify policy |
| Source transfer coordinator, new | One bounded transfer cohort, manifest pins, missing-object work, consumer membership and progress | Source revision authority or permanent ownership of all referenced bytes |
| Shared execution coordinator, later | A qualified physical execution with multiple logical consumers | Collapsing those consumers into one business identity |
| Artifact catalog | Registered immutable output identities, retention roots, provenance references | Build scheduling or approval policy |

A pool key includes tenant/account, trust domain, residency requirements, runner image digest, architecture, toolchain/configuration compatibility, and resource profile. Do not use repository display name or a caller-selected identifier as an authorization boundary.

Each runner lease binds the build or shared-execution ID, attempt, generation, expiry, resource ceiling, permitted input snapshot, output namespace, and network policy. Every callback and output-registration request carries that lease identity. Lease expiry revokes permission to publish results even when the provider has not yet confirmed process termination.

A separate fresh control-plane reconciliation claim may read back the same retained provider operation after lease expiry and append an immutable observation. Preserve its original attempt, execution generation, provider identity, timestamps, and receipt history. This does not renew runner publication authority or make a late result automatically eligible; unmatched or missing provider identity remains unresolved.

BuildDO, RunnerInstanceDO, and the runner service must tolerate repeated commands. Commit durable intent before external I/O, persist provider identity, and reconcile the same provider operation after a lost acknowledgement. Never infer “nothing happened” from a transport timeout.

Cloudflare alarms provide one scheduled alarm per object, with at-least-once execution and bounded automatic retries. Store all pending deadlines and outbox work durably, schedule the earliest relevant time, and provide a reconciler for exhausted retries. [Durable Object alarms](https://developers.cloudflare.com/durable-objects/api/alarms/)

## 3. Source materialization: bounded prototype to large repositories

### 3.1 Preserve distinct identities

A runnable source reference is explicitly either committed or overlay-based. Both carry repository identity, Git object format, canonical complete snapshot-manifest digest, and manifest schema version. The committed form carries the exact commit and tree OIDs. The overlay form carries an immutable base commit/tree, retained overlay identity, and complete resulting manifest; it does not invent a resulting commit OID or confuse the base tree with the resulting snapshot. Git OIDs, hashes of raw file bytes, and manifest digests remain separate fields.

Each entry records path, object kind, file mode, logical byte length, content digest, and storage representation. Binary blobs remain bytes; neither JSON text conversion nor base64 inside a single large metadata response is the primary transfer mechanism.

The next Source contract must explicitly represent regular files, executable files, symlinks, and submodule references. Unsupported kinds fail planning. A symlink policy must define allowed targets and prevent materialization outside the workspace. Submodule revisions must be pinned and independently materialized; a gitlink is not a complete checkout.

### 3.2 Manifest and content flow

Implement paged, immutable manifests rooted in a canonical digest. Pages have their own digests and continuation references. The root records entry count, aggregate bytes, supported object kinds, and completeness. A complete snapshot may span many pages; a truncated page never silently changes the completeness claim.

The materializer resolves the full manifest, checks local verified blobs, requests missing objects, reconstructs files into an isolated staging directory, validates modes and lengths, and atomically makes that directory eligible for execution. Paths must be normalized without case-folding or Unicode rewriting that changes repository meaning. Reject absolute paths, traversal, duplicate conflicting entries, and symlink races.

Keep the first build path complete-snapshot based. Later dependency-aware partial materialization requires a separately qualified closure proof tied to the exact Bazel version, rules, flags, and external dependency resolution. A caller's list of interesting paths is not such a proof.

Delta transfer is safe before partial snapshots: compare two complete manifests and transfer only missing bytes while still proving the new complete tree. This is the initial route to agent worktree reuse.

### 3.3 Streaming and uploads

Separate logical blob identity from transport chunking. A SHA-256 blob can be uploaded using resumable parts or a chunk manifest, but its protocol-visible digest and total size still identify the entire logical byte sequence.

Start with bounded upload sessions, resumable parts, per-session byte ceilings, digest verification, explicit completion, and abandoned-upload cleanup. Use a proposed 16–32 MiB transport-part range for qualification, then tune from measurements. This is a design starting point, not a platform requirement.

R2 supports multipart uploads; the documented part minimum is 5 MiB except the final part. Durable Objects have a default 100 MiB limit on each outbound HTTP request body, so streaming a giant single request does not evade that limit. [R2 uploads](https://developers.cloudflare.com/r2/objects/upload-objects/) · [DO limits](https://developers.cloudflare.com/durable-objects/platform/limits/)

Hash while streaming or use supported object-integrity checks; do not buffer whole repositories in Worker memory. Workers provides DigestStream and R2 put supports supplied checksums. Multipart finalization still needs a defined whole-object verification step; a multipart ETag is not the application's SHA-256 content identity. [Workers Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/) · [R2 API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)

Finalize a snapshot or artifact only after all required bytes are durable and verified. A failed or uncertain finalization remains resumable staging state, never a successful artifact receipt.

## 4. Storage layout and retention

Use R2 for large immutable bytes. Keep operational state, short event tails, cursors, indexes, and references in DO/D1 storage according to their authority. Do not send every log line or object byte through a single workspace DO.

Proposed storage families:

| Family | Identity and purpose | Retention behavior |
|---|---|---|
| Source blobs | Tenant/trust domain plus digest algorithm, digest, and size | Pinned by active snapshots and policy-retained revisions |
| Snapshot manifests | Canonical root and page digests | Pinned by builds, cohorts, reproducibility records, and source policy |
| Dependency blobs | Verified upstream origin and integrity metadata | Shared only within an explicitly approved visibility domain |
| Bazel CAS | Native protocol blob digest and size within an instance/trust namespace | Evictable unless also retained as registered evidence |
| Bazel action cache | Native action digest to an ActionResult in a qualified namespace | Evictable; publication requires accepted writer policy |
| Build-event and log chunks | Build ID, attempt, generation, sequence range, content digest | Sealed chunks plus an append-only index |
| Artifact manifests | Registered outputs with paths, digests, sizes, source/spec identity | Policy retention, legal holds where configured, explicit deletion state |
| Warm snapshots | Image digest, compatibility key, trust domain, creation generation | Short budgeted TTL; disposable optimization |

The CAS and action cache have different trust properties. A digest proves blob identity, not permission to read it and not correctness of an action-to-output mapping. Untrusted candidate builds must not populate a trusted shared action cache merely because they exited zero. Start with isolated or read-only cache access for those builds and trusted writers for shared results. Bazel itself distinguishes action results from CAS bytes and describes non-hermetic inputs and concurrent source changes as cache correctness hazards. [Bazel remote caching](https://bazel.build/remote/caching)

Preserving original per-action provenance requires an additional trusted publication index linking cache namespace, action identity, result identity, qualified writer, and original execution receipt; native AC/CAS alone does not provide that Flightdeck record. Alternatively, a selected policy can trust a qualified cache authority while explicitly recording that original per-action provenance is unavailable. Cached observations remain labeled, and a new invocation cannot claim that reused actions executed again. Original test execution age must remain available when freshness matters, or the required tests must rerun under a qualified cache-bypass policy.

Publish content-addressed bytes immutably using create-if-absent semantics where available and validate collisions against expected identity. Publish mutable catalogs only after content registration. R2 is strongly consistent for direct object operations, but cached HTTP responses can remain stale; metadata correctness must not depend on a CDN TTL expiring. [R2 consistency](https://developers.cloudflare.com/r2/reference/consistency/)

Garbage collection uses retained manifests, active leases, upload sessions, and policy holds as roots. Reference counts may accelerate decisions but are not the only deletion proof across asynchronous services. Use epoch-based marking, a grace period, rechecks before sweep, and deletion receipts. A source lease pins bytes while a build is materializing; a failed executor cannot immediately release all forensic evidence.

## 5. Private tiered caching

### 5.1 Three mechanisms, three roles

The current platform offers distinct cache paths:

| Mechanism | Appropriate role | Constraint |
|---|---|---|
| Runner filesystem and Bazel disk cache | Fast repeated access inside a compatible runner | Ephemeral; polluted or incompatible state must be discarded |
| Workers Cache on an internal fetch entrypoint | Authenticated immutable blob/manifest reads with automatic tiering | Cache sits before that entrypoint's code |
| Cache API, caches.default | Explicit local opportunistic cache where required | Contents do not replicate between data centers; put does not participate in Tiered Cache |

Workers Cache now supports service-binding fetch calls and automatic tiering. The older Cache API remains independent. Treat cache availability as an optimization: verified R2 bytes remain the durable source. [Workers Cache](https://developers.cloudflare.com/workers/cache/) · [Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/)

### 5.2 Authorization before cache access

Use a cache-disabled external gateway that authenticates and authorizes every request. After authorization, it invokes a private named entrypoint over a trusted binding. That internal entrypoint can return cacheable immutable content.

The gateway derives tenant, trust domain, namespace, and relevant policy-version properties from trusted identity and configuration. These properties participate in the internal cache key. Strip inbound authorization credentials only after the external check and before the trusted internal invocation. Never expose the cached entrypoint as an alternate public path.

Cloudflare documents this gateway/entrypoint pattern. Its cache key includes entrypoint, path/query, version by default, and ctx.props; hostname is not an automatic tenant partition. [Authenticated cache examples](https://developers.cloudflare.com/workers/cache/examples/) · [Cache keys](https://developers.cloudflare.com/workers/cache/cache-keys/)

The gateway returns appropriate private/no-store external headers where browser or intermediary caching would weaken access control. A possession-only digest URL is not authorization. Short-lived download capabilities, if introduced, must be scoped to namespace, object, method, expiry, and the documented revocation model.

Do not make private source buckets public to obtain caching. R2 custom domains expose a separate public-access surface unless independently restricted. The internal Worker path avoids making bucket exposure a prerequisite. [R2 and cache](https://developers.cloudflare.com/cache/interaction-cloudflare-products/r2/)

### 5.3 Qualification and fallback

Workers Cache currently caches GET/HEAD, not custom RPC methods or DO calls. Its launch size and purge limits have special restrictions; local Vitest does not exercise it. There is no direct API to prepopulate it with build-time responses. Test deployed HIT/MISS behavior, range handling, partitioning, revocation, and fallback before enabling it. [Workers Cache limitations](https://developers.cloudflare.com/workers/cache/limitations/)

Prefetch means making bounded authorized reads into a selected path and observing their effects. It does not prove every edge location is warm. Avoid negative caching for newly registering objects until the publication protocol is qualified. Cache keys use immutable identities, so correctness does not depend on broad purge succeeding.

## 6. Runner implementation and warm states

### 6.1 Containers as the initial Linux execution environment

Keep the control plane in Workers/DOs; run Bazel in a Linux Container. Use the durable_object scheduling policy for new physical runners when its qualification succeeds: it permits runtime selection from configured immutable images and supports filesystem snapshots. Existing application policy cannot be changed in place; migration requires a replacement application and DO namespace. [Scheduling policy](https://developers.cloudflare.com/containers/configuration/scheduling-policy/) · [Migration](https://developers.cloudflare.com/containers/guides/migrate-to-durable-object-scheduling-policy/)

Add RunnerInstanceDO rather than changing the prototype RunnerDO pool identity into a hidden container singleton. A pool can own many runner references, with explicit create, drain, replace, and delete operations. Persist those relationships and reconcile orphans; no automatic parent/child lifecycle is assumed.

The initial runner image contains pinned Bazel, the selected toolchains, a narrow supervisor, and artifact/event upload support. Qualification checks actual kernel/sandbox behavior, architecture, clocks, filesystem semantics, resource observations, and process-group termination. Do not assume Bazel's Linux sandbox works identically on every provider image.

### 6.2 Distinguish warmth

| State | Retained capability | Evidence required |
|---|---|---|
| Image available | Immutable image can be started | Image reference and platform admission |
| Starting | Instance creation requested | Observed provider/instance generation |
| Ready | Supervisor accepts work | Explicit health/readiness handshake |
| Dependencies warm | Verified dependency blobs available | Compatibility key and content inventory |
| Filesystem warm | Compatible snapshot or worktree restored | Manifest/image checks after restore |
| Bazel server warm | Live compatible JVM and analysis state | Same live process identity and qualified reuse policy |
| Leased | One admitted attempt controls the runner | Unexpired generation-bound lease |
| Draining/quarantined | Reuse prohibited | Cleanup or investigation outcome |

A container filesystem snapshot does not preserve RAM, running processes, or separately mounted filesystems, and is tied to the originating image version. Rebuild warm snapshots after image changes. Therefore, snapshot restore must never be displayed as a preserved Bazel analysis server. [Container snapshots](https://developers.cloudflare.com/containers/guides/snapshots/)

The sandbox is the smallest trust boundary: processes share files, process visibility, and root-equivalent capabilities. Clean dependency/image snapshots may be reusable; snapshots containing source, credentials, or mutable outputs must remain confined to their approved trust domain. Untrusted attempts receive isolated instances and cannot donate a live JVM or writable workspace to trusted release builds. [Sandbox security](https://developers.cloudflare.com/sandbox/concepts/security/)

### 6.3 Keep admitted work alive deliberately

Internal build activity alone does not keep a Container alive. RunnerInstanceDO must maintain a bounded inactivity timeout and durable heartbeat while a valid attempt lease exists, restore that timeout after its constructor restarts, and stop extending it after completion or revocation. Platform stops remain possible. [Sandbox lifetime](https://developers.cloudflare.com/sandbox/concepts/lifetime/)

A late heartbeat cannot revive a revoked generation. Cancellation records revocation first, requests process-group termination, then observes cleanup. If cleanup cannot be established, quarantine the instance and preserve an unknown outcome. Do not reuse capacity because an RPC returned before termination was confirmed.

## 7. Capacity, placement, budgets, and fairness

Current published default Container maximums are 4 vCPU, 12 GiB memory, and 20 GB disk per instance; increased limits require qualification and account approval. These are meaningful constraints for Bazel analysis and output trees. Resource admission must account for image, source, dependencies, outputs, and scratch headroom. [Container limits](https://developers.cloudflare.com/containers/platform/limits/)

Placement is a measured property. DO and Container co-location is not guaranteed, and a restarted instance may move. DO location hints are best-effort; jurisdiction restrictions serve a different purpose. Pin residency requirements across source storage, runner, evidence, telemetry, and backups instead of treating a placement hint as a compliance claim. [Container architecture](https://developers.cloudflare.com/containers/concepts/architecture/) · [DO data location](https://developers.cloudflare.com/durable-objects/reference/data-location/)

Use hierarchical admission budgets: account, tenant, team/project, repository, cohort, and build. Enforce concurrent vCPU/memory, warm-idle capacity, transfer bytes, artifact bytes, and bounded queue depth. Reserve headroom for recovery and interactive work. Apply weighted fairness with aging, then record why a request waited; a swarm cannot bypass quotas by creating many BuildDOs.

Prewarm proceeds in stages. An accepted ADLC task can request a cheap dependency/image warmup. A stable recipe and likely target set can reserve limited capacity. Exact source materialization waits for an immutable candidate. Each stage has TTL, confidence, cancellation, and a maximum speculative spend. Measure useful-hit rate and wasted warm-seconds per triggering signal.

For planning, published excess compute rates imply approximately $0.11304/hour in memory-plus-disk charges for an idle standard-4 instance, before CPU and other services; ten idle minutes are about $0.01884. At four fully used vCPUs the same resource allocation is about $0.40104/hour. These arithmetic estimates exclude included allowances, network, Workers/DOs, storage, and telemetry. Snapshot beta pricing is not a long-term cost guarantee. [Container pricing](https://developers.cloudflare.com/containers/platform/pricing/)

R2 Standard pricing currently lists $0.015/GB-month, $4.50/million Class A operations, and $0.36/million Class B operations, with direct R2 egress uncharged. Tiny-object request volume can dominate storage cost; consider packs only with measured benefit and preserved per-blob verification. Other services can still charge for traffic. [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

## 8. Cohorts, swarms, and shared physical work

Extend Source's bounded cohort planner rather than inventing an unrelated scheduler. Its plan should become an immutable input to a transfer coordinator, which assigns verified objects, coalesces missing fetches, and issues renewable consumer leases. A common dependency transfer can serve several candidates while their source manifests remain distinct.

In P4, qualify shared physical execution separately. Coalescing requires equality of the complete execution contract and compatible trust/access context. BuildDO IDs remain distinct. Cancelling one consumer removes its interest without changing the shared execution fence. The execution owner may terminate when no authorized consumer or active, explicitly budgeted publication, diagnostic, or cleanup operation still requires the process; those operations have their own deadlines. Retain artifacts, receipts, and manifests through storage pins independently of process lifetime. Verify evaluates applicability for each consumer independently.

Sharding is necessary before increasing cohort bounds. Partition transfer work, fleet pools, event feeds, and workspace history; do not turn BuildIndexDO into an unlimited central queue. Bounded pages and admission tokens prevent one cohort from filling every pending request, event buffer, or provider slot.

Record resource reuse as observed relationships: which bytes, snapshot, runner, or physical execution were shared; why compatibility matched; and which costs were attributed. “Exponential scale” is a product ambition, not a property established by adding more DOs.

## 9. Account installation and federation

The default customer deployment places the cooperating Workers, DO namespaces, runner applications, and data resources in a customer-owned Cloudflare account. Use same-account service bindings for internal calls, with explicit capability and authorization contracts between services.

Current ordinary Service Binding documentation requires the target Worker to belong to the caller's account; Workers and DO RPC documentation likewise describes same-account access. No general cross-account binding mechanism was verified in the inspected official sources. Federated Source, Flightdeck, or Verify deployments therefore require an explicitly configured and separately qualified channel, initially authenticated HTTPS, rather than an assumed cross-account binding. [Service Bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/) · [Workers RPC](https://developers.cloudflare.com/workers/runtime-apis/rpc/)

Federation credentials bind issuer, audience, tenant, environment, allowed operation, and expiry. Verify them at the receiving service; constrain callbacks and artifact access similarly. Recheck this transport decision when qualifying a deployment against newer provider capabilities. Even inside one account, Cloudflare Access context does not automatically propagate through a binding; the caller must convey a validated, narrowly scoped application identity. [Service Binding Access context](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)

Preview isolation needs a binding audit. Current Previews provision separate DO namespaces and Container applications, but service bindings call deployed Workers, and D1, R2, and queues share resources when given the same IDs or names. Bind previews to dedicated non-production services and data resources; prove that preview builds cannot write production artifacts, caches, or release state. [Preview resource isolation](https://developers.cloudflare.com/workers/previews/resources/)

## 10. Recovery, upgrades, and evidence durability

Recovery starts by reconstructing authority from committed state, not from replaying all side effects. On restart, inspect durable claims and known provider operations, reconcile generation and deadline, rearm the earliest alarm, and publish new observations. Unknown results remain unknown until readback resolves them.

Retain immutable images and schema-compatible readers through the maximum live-build horizon. Roll out a new runner image to canary pools, stop new leases on draining pools, let safe active work finish, and replace old instances explicitly. Snapshot/image compatibility failures cause cold reconstruction rather than forced reuse.

Archive full event/log chunks in R2 and keep a bounded DO tail for interactive replay. Verify and Flightdeck receipts reference registered content digests. Telemetry analytics are projections; losing an analytics pipeline must not erase execution evidence.

Disaster-recovery drills cover catalog restoration, absent blobs, corrupted manifests, lost runner instances, expired credentials, delayed callbacks, and replay from the last committed event. Establish measured RPO/RTO for each storage authority before making contractual claims. Cache loss should affect speed; loss of authoritative metadata or bytes must become an explicit integrity failure.

Self-hosted workerd clustering is a research/portability branch, not the initial production dependency. Cloudflare's December 3 release is experimental and targets a trusted application; workerd alone is not a hardened sandbox for untrusted builds. Keep real compilation inside an independently isolated Linux runtime. [workerd clustering release](https://developers.cloudflare.com/changelog/post/2026-12-03-workerd-self-hosted-durable-objects/)

## 11. Qualification matrix and phase gates

| Phase | Data-plane delivery | Required evidence before promotion |
|---|---|---|
| P0: baseline contracts | Versioned source/runner/artifact capabilities; truthful unavailable states; immutable identifiers | Contract mismatch, forged identity, incomplete snapshot, and expired lease rejected without execution |
| P1: real small-repository run | One actual Source snapshot, one Container runner, registered BEP/logs/artifacts, Verify handoff | Reproducible fixture bytes; lost-ack reconciliation; cancellation during submission; process death; restart and artifact-upload interruption |
| P2: binary source and trusted cache | Paged manifests, binary bytes, resumable transfer, trusted cache writer policy, private cache gateway | Files above old limits; symlinks/submodules according to policy; interrupted multipart resume; bad digest rejection; cross-tenant cache/read/write denial; deployed HIT/MISS and revocation tests |
| P3: warm fleet and languages | Qualified runner images, pool/instance separation, dependency/snapshot warmup, per-profile budgets | Cold/warm measurements by stage; memory/disk limits; image update and restore; constructor restart heartbeat; no secret or workspace leakage; idle-cost accounting |
| P4: cohorts and shared execution | Content transfer behind existing cohort plans, consumer leases, fair scheduling and qualified deduplication | Cancellation of one/all consumers; leader loss; slow consumer; overload; namespace changes; independent Verify applicability; scale curves with confidence intervals |
| P5: customer deployment | Account-scoped provisioning, residency profiles, operational dashboards, retention and recovery | Clean install, same-account bindings, federated identity/audience rejection, preview isolation, upgrade, rollback, export, deletion, support diagnostics, budget exhaustion, restore drill, full authenticated MCP/UI parity |
| P6: optional REAPI | Qualified native CAS/action/execution protocol and transport | Protocol conformance, retry/stream semantics, transport interruption, real Bazel interoperability, cost/performance improvement over whole-invocation service |
| P7: conditional core fork | Only a measured engine limitation with an approved narrow scope | Compatibility suite, invalidation/cache correctness, upgrade workload, upstream alternatives, and an owned exit/maintenance plan |

For P6, public bidirectional gRPC through Workers currently has a documented Spectrum-to-Worker-to-Container TCP path in public beta. This is a transport option to qualify, not proof that an ordinary Worker HTTP handler is already a complete REAPI server. [Bidirectional gRPC example](https://developers.cloudflare.com/containers/examples/bidirectional-grpc/)

Every performance report separates queue time, startup, hydration, source materialization, Bazel loading/analysis, execution, evidence transfer, Verify evaluation, and artifact registration. Report p50/p95, sample size, failures, resource profile, cache state, input identity, and cost. Compare equivalent workloads and include discarded speculation. Release a scale claim only with the associated workload definition and reproducible measurements.
