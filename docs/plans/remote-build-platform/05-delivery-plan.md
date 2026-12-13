# Delivery plan and operating model

**Decision date:** December 7, 2026. **Status:** proposed work; no production phase is complete merely because this plan is committed. This chapter turns the architecture into owned work, demonstrable milestones, and an operating contract. The [backlog](backlog.json) records dependencies and acceptance criteria; the [observed baseline](observations.json) records existing evidence separately.

## 1. Delivery strategy

Deliver the smallest complete accepted-result path before optimizing its throughput. The first vertical slice uses one immutable Source fixture, one pinned Bazel recipe, one real Linux runner, registered artifacts, Verify applicability, and the native Flightdeck delivery build leg. It must survive an uncertain response and cancellation. A successful shell command without those boundaries does not complete P1.

Keep two adoption lanes. Native Source provides immutable candidates, overlays, and future cohort acquisition. A provider adapter lets an existing GitHub repository or CI controller use Flightdeck without migrating source hosting. Both produce the same canonical source and execution contracts. Source's broader Git replacement and large-monorepo investment remain independently justified product decisions; the build service should not depend on completing every Source feature first.

Use pinned upstream Bazel until a measured limitation justifies another engine. Start with whole invocations and qualified shared caches. Add warm compatible runners, then coalesced source transfer and shared executions. Evaluate REAPI only after measuring the optimized invocation baseline. This order makes each investment explain its incremental benefit.

Workstreams can run concurrently, but capability advertisement follows evidence. A Tasks adapter can be developed before the runner is qualified; the product must still report that execution is unavailable. A language pack can be prepared before P3; it becomes a supported distribution only when its exact version combination passes its corpus.

## 2. Ownership and repository boundaries

Assign a named maintainer during P0 for each accountable product below. These are ownership boundaries, not claims that a new package or repository already exists.

| Workstream | Accountable product/repository | Deliverable and handoff |
| --- | --- | --- |
| Domain contracts and build authority | Flightdeck, `gmackie/flightdeck` | Build specifications, command services, BuildDO/runner state, evidence registration, versioned adapter ports |
| Source acquisition and protected landing | Source, `gmackie/source` | Complete manifests, byte transport, pins, cohorts, exact candidate checks, guarded ref updates |
| Evidence and scoped admission | Verify, `gmackie/verify` | Requirements, result ingestion, producer provenance, per-consumer applicability, final admission |
| Agent work and approved specifications | ADLC/Bob and selected canonical task provider | Work revisions, delegated attempts, early warmup hints, amendments, completion observations |
| Identity and action policy | Nathan/People and Gatekeeper | Service and actor identity, audience-bound grants, scope checks, revocation, operation-time policy |
| Required independent decisions | OpenApproval | Purpose-specific policy acts, explicit human decisions where applicable, permits referencing final admission |
| Delivery | Flightdeck delivery, existing `apps/delivery` and `packages/delivery` | Native build-leg adapter, exact artifact references, Clearance, rollout and recovery |
| Catalog and analytics | Atlas and Dataflare | Registered provider capabilities and owners; non-authoritative operational/cost projections |
| Context and bounded optimization | Commons and configured research/model-routing services | Versioned context, experiments, diagnostic provenance, objective ordering, inference limits |
| Installation and operations | Flightdeck with each adapter owner | Customer-owned topology, capability checks, upgrades, export/restore, resource and incident runbooks |

Integration work is not complete when only the caller exists. Each port has a producer owner, consumer owner, versioned schema, authorization model, timeout/retry behavior, conformance fixture, and actual integration receipt. Provider stubs remain visibly unqualified.

### Evolve the current repository deliberately

The first increment's `build-runtime` and `worker` directories provide a reviewable prototype boundary. The native delivery application already has typed shared domain services. P0 chooses a single production package location and migration sequence; the proposal is a shared build domain package plus a native runtime application and thin protocol adapters. Exact directory names are decided against repository conventions before moving code.

Preserve one implementation of identities, planning, admission, state transitions, and authorization. Native HTTP, MCP, CLI/CI adapters, and UI call those services. Avoid copying the Site gateway into a second independently evolving build engine. The published Site remains a hosted presentation/ingress consumer while native integration is qualified.

Migrate one boundary at a time with existing fixtures: extract contract types, move the domain logic, adapt the runtime, then switch consumers. Preserve version-1 digests and handles; introduce version 2 through explicit negotiation. Keep the old schema readable for its retention period. A packaging refactor cannot silently reinterpret existing source or build identities.

The initial implementation remains stacked on delivery PR69. Keep build-platform work reviewable independently of unrelated analytics migration. Subsequent implementation PRs should be small enough to connect one contract to its real provider and its failure behavior.

## 3. Phases and concrete exit gates

### P0 — Establish the contract and authority baseline

Resolve the canonical accepted-specification provider, bind task-governed builds to its immutable revisions, and name all provider owners. Document standalone diagnostic scope separately. Freeze the first source, recipe, artifact, runner, Verify, and native executor contracts with explicit version negotiation.

Create the build identity/fencing model, evidence requirements, workload budgets, capability vocabulary, and trust-domain rules. Resolve the observed Verify 600-second verification and 300-second test budgets against longer build profiles by scope and applicable policy. Do not inherit the most permissive number.

Produce a current deployment inventory and an installation manifest that identifies same-account and external dependencies. Add an uncached authentication boundary before any private byte cache. Establish the golden small repository and failure fixtures.

**Exit evidence:** signed-off ownership/contract records; machine-checked schema and canonicalization fixtures; authorization and capability-negative cases; a pinned qualification corpus; and an unresolved-decision list with accountable owners. This is a design gate, not production execution qualification.

### P1 — Complete the first real accepted build

Implement a narrow Source compatibility adapter inside the observed bounds. Deploy a real qualified runner supervisor and connect the BuildDO/RunnerInstanceDO lease path in an isolated environment. Collect actual process observations, BEP, tests, logs, and output manifests. Register bytes durably before publishing receipts.

Connect Verify to an exact consumer subject and required evidence. Wire the native executor-v1 build leg to the same logical build; preserve its operation ID, plan identity, observation receipts, and uncertain-outcome semantics. The build leg returns artifact/evidence references for later legs; it does not grant release authority.

Provide the first live native build detail screen and MCP observation path. Operators can distinguish queued, running, tests failed, infrastructure uncertain, output registration incomplete, Verify rejected, and cleanup pending. No fixture or sample result can satisfy this gate.

**Exit evidence:** one reproducible successful real run and meaningful failure cases, including lost acknowledgement after admission, DO restart during execution, runner termination, deadline, late fenced callback, cancellation, failed test, partial artifact upload, and mismatched Verify subject. The native delivery build leg must observe the correct terminal result without duplicating the underlying invocation.

### P2 — Support larger inputs and trusted reuse

Extend Source with binary-safe paged complete manifests, bounded streaming, resumable uploads, modes/symlinks/submodule rules, and retention pins. Qualify delta transfer while preserving complete snapshot identity. Add the existing source-host adapter lane.

Choose and qualify an established AC/CAS backend for the first shared-cache profile. Implement private immutable R2 byte reads through the authorized internal cache path. Separate untrusted candidate writers from trusted action-cache writers. Define missing-blob, corrupt-object, partial-result, and publication/GC recovery.

**Exit evidence:** two independent runners reuse eligible results correctly; binary/mode fixtures reconstruct exactly; memory stays bounded as the source corpus grows; unauthorized and revoked clients cannot retrieve a cached private object; an absent CAS blob produces recovery rather than a false success. Measure source bytes, dependency bytes, cache fill/read costs, and complete end-to-end latency.

### P3 — Make warm capacity and language support useful

Implement bounded early preparation while agents are developing: images, dependencies, filesystem snapshots, and a separately qualified live Bazel-server lane. Preserve the difference between ready, filesystem-warm, and live analysis state. Add compatibility keys, admission budgets, idle expiry, per-instance cleanup, image drain, and health quarantine.

Publish qualified TypeScript, Rust, Go, and Python distributions, each with an immutable rule/toolchain/plugin lock. TypeScript acceptance includes explicit type correctness. Package collectors and analyzers behind versioned typed contracts, permissions, resource limits, revocation, and provenance.

**Exit evidence:** representative cold/warm and source-switch benchmarks; no cross-tenant or stale-worktree leakage; measured useful prewarm ratio and discarded-speculation cost; graceful image rollout/drain; language correctness and packaging corpus results. Warm capacity must earn a measurable benefit over an already cached cold runner.

### P4 — Scale agent cohorts and shared work

Connect Source's metadata cohort planner to actual transfer and consumer leases. Add hierarchical scheduling budgets, bounded queues, fair admission, deadline/priority handling, supersession, and orphan reconciliation.

Introduce the separate shared-execution coordinator only for qualified equivalent descriptors. Keep BuildDO per consumer-facing logical build, independent Verify applicability, and consumer-aware cancellation. Unique candidates continue to execute unique work where required. Add immutable dependency sets and guarded channel promotion.

Connect bounded hill-climb experiments to production-shaped measurements, frozen evaluators, and ordered objectives. Recommendations or model output cannot grant admission or change protected task scope.

**Exit evidence:** duplicate and unique swarm cohorts; joins racing completion; consumer cancellation/revocation; failed leader recovery; budget reservation recovery; starvation tests; dependency-set compatibility and promotion; optimization guardrails. Compare physical compute, transferred bytes, and human interventions against the P3 baseline. P4 does not require P6.

### P5 — Qualify customer installation and the full experience

Ship installation and upgrade tooling, existing CI/source integrations, protocol-client compatibility, accessible desktop/tablet/mobile workflows, operator diagnostics, export/restore, and incident runbooks. Complete qualified Tasks, Events, and Apps support where the selected host supports them. Native polling remains a supported recovery path.

Exercise a fresh customer account with no hidden operator-owned data plane. Register providers and ownership in Atlas; send operational projections to Dataflare under explicit retention and access policy. Qualify account limits, secrets, identity, artifact export, and external runner/federation boundaries.

**Exit evidence:** repeatable install/upgrade/uninstall plans; a restore drill that does not replay old effects; preview-to-production isolation; supported-client matrix; accessibility and real responsive UI evidence; end-to-end agent/human scenarios; operational objectives met for the selected customer-zero workload.

### P6 — Optional action-level remote execution

Evaluate a conformant established REAPI backend and the selected transport against actual action/byte behavior. Qualify execution platforms, toolchains, worker isolation, deadlines, cancellation, ActionCache/CAS semantics, ByteStream, missing blobs, and retry/duplicate execution. Keep the whole-invocation route available.

**Exit evidence:** protocol and failure conformance plus a material end-to-end improvement over P3/P4 for the target corpus, with acceptable operating cost and ownership. A faster isolated compiler action is insufficient if upload, analysis, queueing, or evidence dominates accepted feedback.

### P7 — Conditional Bazel engine research

Open a core patch experiment only when profiles identify an engine limitation that recipes, rules, toolchains, cache policy, or an existing backend cannot reasonably resolve. Record the proposed semantics, differential oracle, upgrade burden, security maintenance, rollback, and accountable maintainer.

**Exit evidence:** a reproduced bottleneck and a bounded patch stack passing correctness/failure corpora, with the proposed material end-to-end benefit and accepted maintenance budget. A broad rewrite remains a separate decision. See the [Bazel qualification chapter](04-bazel-profiles-and-qualification.md) for the proposed decision threshold.

## 4. Critical path and parallel work

The critical path is P0 contracts → exact Source materialization → actual leased runner → durable artifact receipt → Verify applicability → native delivery observation. Fleet optimization should not delay that path.

In parallel, prepare language corpora, the authorized cache test environment, UI projections, MCP conformance, and installation templates against the same contracts. Source binary transport and the CI adapter can develop independently once the manifest contract is fixed. Advanced sharing waits for stable producer identity, retention, per-consumer applicability, and budget recovery.

Each implementation PR states the concrete capability it adds, the previous unavailable state, the new evidence, and the remaining gate. A fixture-only implementation remains implemented-but-unqualified. Gate records include commit/image/toolchain digests, environment, corpus revision, raw measurements, failures, observations, and the reviewer/policy decision.

Do not replace integration evidence with a growing collection of mirrored unit tests. Retain a small canonical suite for invariants and regressions. Use temporary experiments and failure scenarios to establish new evidence; promote a test into the canonical suite when its enduring regression value is clear. Keep recorded UI evidence tied to the actual build and environment, with narration grounded in observed behavior.

## 5. Customer-owned topology and installation

The supported default keeps Workers, DO namespaces, Containers, D1 projections, private R2 storage, queues, and trusted service bindings in one customer account. Current Service Bindings and RPC documentation explicitly describe same-account targets. A cross-account provider uses a separately qualified authenticated HTTPS channel unless an official supported alternative is demonstrated. Validate issuer, audience, tenant, environment, operation scope, and expiry; a configured URL is not sufficient. [Service Bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/) · [RPC](https://developers.cloudflare.com/workers/runtime-apis/rpc/)

The installer produces a concrete resource/permission plan before applying changes. It records resource IDs, namespace and authority epochs, schemas, compatibility settings, images, external dependencies, budgets, regions/residency requirements, and retention policies. It checks actual account capabilities, including Container resource limits, before advertising a profile.

Use least-privilege installer credentials and scoped runtime identities. The runtime does not retain an account-wide installation credential. Repository credentials remain short-lived and operation-specific; arbitrary build actions do not receive artifact-publisher, source-ref-write, or release credentials.

Treat previews as environments with explicit storage and policy. Cloudflare Previews can isolate DO/Container resources automatically, while R2, D1, queues and other account-level resources remain shared if their configured IDs/names are shared; service bindings call the target's deployed Worker. Preview qualification therefore proves that code cannot write production artifacts, caches, task state, or release resources. [Preview resource isolation](https://developers.cloudflare.com/workers/previews/resources/)

The uninstall plan drains active work, revokes grants, offers exports, and lists retained evidence/storage and continuing charges. Destructive deletion is a separate explicit operation. This is a future product workflow, not authorization to remove resources during planning.

## 6. Operations, objectives, and cost control

Instrument logical and physical work separately. Trace from work/specification through candidate, build, attempt, execution, runner lease, artifact, applicability, and delivery leg. Do not put source contents, tokens, or unrestricted logs into general analytics events.

Proposed customer-zero responsiveness objectives, to be ratified after measurement, are p95 durable admission under two seconds for valid small requests, p95 visible event lag under five seconds in the connected streaming path, and p95 cancellation acknowledgement under two seconds. These are product targets, not provider guarantees. Physical termination gets its own measured objective per runner profile; acknowledgement never implies termination.

Report p50/p95 accepted-feedback latency by corpus and cold/warm cohort, queue age, source/dependency bytes, analysis/execution time, artifact/evidence completion, cache validity/hit rates, memory/disk peaks, retries, uncertain outcomes, cleanup age, and useful warmup rate. Define cohort sizes and uncertainty before comparing percentiles; do not mix tiny and large repositories into one reassuring average.

Budgets reserve bounded compute, wall time, transfer, storage, and inference at admission. Nested agent/workspace/project budgets share an accounting ledger and cannot each reserve the same unused capacity independently. Reconciliation releases reservations exactly once under idempotent accounting operations; billing observations remain a separate eventual record.

An unhealthy runner or poisoned cache partition enters quarantine. A growing cleanup backlog, ambiguous provider state, or missing authority provider can reduce admission or close a lane. Backpressure exposes a reason, deadline, and recovery action to agents and people. Silent retries and unlimited queues are not operating strategies.

A failed build should offer an evidence-linked explanation and a scoped next action. Common cases include invalid source, unsupported profile, type/test failure, resource exhaustion, dependency outage, infrastructure uncertainty, artifact corruption, evidence mismatch, expired delegation, and budget exhaustion. The diagnosis does not rewrite the actual result.

## 7. Rollout, recovery, and incident handling

Roll out through isolated fixture environments, customer-zero canaries, selected repositories/trust domains, and broader cohorts. Advance only with observed acceptance and reliability evidence. Support independent switches for new admission, cache writes, shared execution, prewarming, plugin versions, and delivery; stopping a new feature does not erase active work.

Drain old runner images and schema writers. Existing attempts retain their pinned recipe and lease generation until completion, cancellation, or a documented incompatible migration. A rollback chooses compatible readers/writers and known images; reverting a Worker bundle is not automatically a safe state rollback.

Every restore creates a new authority epoch. Recovered BuildDO state starts paused or reconciliation-required; old grants, callbacks, outbox items, and provider handles cannot authorize a new effect. Reconcile actual external resources before resuming. Rebuild projections from retained authoritative records, and validate artifact references against retained blobs.

Define backup/export scope, frequency, recovery-point and recovery-time objectives per data class during P0/P5 qualification. Do not promise zero data loss across a disaster from ordinary durable admission alone. Immutable artifacts, live process state, secret stores, and provider-side effects have different recovery contracts. Cache and warm snapshots are disposable; accepted evidence is not.

Required runbooks cover orphaned runners, lost acknowledgements, cache poisoning/corruption, credential or policy revocation, interrupted uploads, stalled cleanup, budget leakage, image compromise, unavailable Verify, and lost/expired event cursors. Each runbook names the authoritative status query, safe containment, reconciliation command, preservation requirements, and condition for resuming admission.

An incident can trigger human attention automatically under the selected policy. Routine recoverable events remain automated. Expanding approved scope or bypassing a material gate follows the relevant task/approval process; the build system cannot invent an exception for itself.

## 8. Decisions to record during implementation

| Decision | Proposed stance | Evidence or owner needed |
| --- | --- | --- |
| Production package migration | Shared typed build services; thin UI/MCP/HTTP adapters | Flightdeck maintainers and repository dependency review |
| First supported workload | Small complete Source snapshot and pinned upstream Bazel | P1 real run and correctness/failure corpus |
| Initial shared-cache backend | Existing maintained backend, partitioned by trust domain | Client behavior, authorization, license, recovery, cost qualification |
| Large Source investment | Binary/complete transfer first; target-aware closure later | Real monorepo corpus and comparative adoption value |
| Warm strategy | Bounded toolchain/dependency warmth before live analysis reuse | Useful-hit ratio, cost, isolation, and source-switch results |
| User-facing latency objectives | Provisional customer-zero targets, published after measurement | Cohort data and operator ownership |
| External capacity/federation | Explicit capability adapter with scoped authentication | Platform need and end-to-end conformance |
| Full MCP support | Advertise each negotiated extension only after host/client qualification | Protocol corpus and recoverability scenarios |
| Engine fork | Conditional P7 research | Measured bottleneck, differential correctness, maintenance budget |

The immediate implementation milestone is a reviewable P1 proof of the complete accepted-result path. P2–P5 make that path useful at scale and supportable in customer accounts; P6 and P7 are investment decisions supported by the measurements the earlier phases create.
