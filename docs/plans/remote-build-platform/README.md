# Remote build platform: north-star implementation plan

**Decision date:** December 7, 2026. **Status:** proposed production plan built on the draft remote-build implementation. **Product home:** Flightdeck. **Deployment target:** a customer-owned Cloudflare account. **Initial engine:** a pinned, qualified upstream Bazel distribution.

**Implementation follow-through:** The next change adds executable Source/runner/artifact adapters, an explicit qualification deployment, native persistence checks, measured benchmark gates, and Verify CI reporting. See [the execution foundation and current qualification boundary](../../../build-runtime/deploy/README.md). The observations below are the original planning snapshot; they are not overwritten by later implementation work or promoted into production qualifications.

This plan connects approved work to exact source, physical execution, applicable evidence, accepted artifacts, delivery, and learning. It expands the [first remote-build increment](../../remote-bazel-builds.md); it does not turn its disconnected runner into a deployed service. The current implementation is in [PR 76](https://github.com/gmackie/flightdeck/pull/76), stacked on [the delivery control plane](https://github.com/gmackie/flightdeck/pull/69).

## Read the plan

| Document | Decisions and implementation detail |
| --- | --- |
| This overview | Product promise, authority, system boundaries, operating loop, investment choices, and phased outcomes |
| [Control plane and contracts](01-control-plane-and-contracts.md) | Identities, BuildDO state, admission, retries, runner ports, artifact commit, Verify applicability, authorization, and recovery |
| [Source, caches, and runners](02-source-cache-and-runners.md) | Binary and large-repository acquisition, private tiered caching, warm resources, Cloudflare constraints, retention, and fleet operations |
| [Agents, MCP, and experience](03-agents-mcp-and-experience.md) | Agent orchestration, Tasks/Events/Apps, responsive workflows, temporary evidence, delegated authority, and human attention |
| [Bazel profiles and qualification](04-bazel-profiles-and-qualification.md) | Language distributions, defaults, plugin lifecycle, cache/REAPI progression, benchmark design, and fork gates |
| [Delivery plan and operating model](05-delivery-plan.md) | Sequenced epics, repository responsibilities, rollout, installation, operational readiness, and acceptance gates |
| [Machine-readable backlog](backlog.json) | Dependency-linked work packages with owners, deliverables, and acceptance criteria; proposed work is not marked implemented |
| [Observed baseline](observations.json) | Sanitized read-only capability observations and pinned repository revisions used to distinguish code from live capability |

The architecture and backlog are a single planning package. The backlog contains 69 dependency-linked work packages and 77 qualification gates, including the eight phase gates. A phase is complete only when its recorded acceptance evidence exists. A merged PR, configured URL, synthetic UI state, or passing local fixture alone cannot satisfy an integrated gate.

## 1. Product promise and measures of success

Give a developer or an authorized agent one understandable path from an approved task to an inspectable result. Prepare compatible capacity while source changes are being developed. Acquire shared inputs once where authorization and retention allow. Execute equivalent deterministic work once where equivalence is qualified, or reuse an applicable completed result. Retain the original producer's evidence. Let Verify assess that evidence for each consumer and let the existing delivery service promote the exact accepted artifacts.

The product should reduce **time to an accepted result**, **physical work per accepted result**, and **operator attention required per accepted result**. These are separately measured objectives; a fast incomplete result is not success, and a cheap build that leaves ambiguous effects for a human is not efficient automation.

For agent swarms, the target cost shape is unique authorized source transfer plus unique qualified execution plus bounded per-consumer work. Unique candidate inputs can still require unique compilation and tests. No exponential throughput, unlimited fanout, constant-cost agent, or universal speedup is promised. This follows the existing [Source integrated product direction](https://github.com/gmackie/source/blob/b8ce84c7c9be6df32eece438ef2caf72c5551575/docs/strategy/integrated-product-plan.md).

The initial customers are customer-zero repositories with repeated ephemeral builds, concurrent agents, shared package dependencies, and Cloudflare deployment targets. Small repositories with fast warm local builds remain an important comparison cohort: the platform should explain when remote work provides little benefit.

### North-star alignment

| Facet | Concrete platform behavior | Evidence that the facet is delivered |
| --- | --- | --- |
| Approved intent and accountable work | Every task-governed build links the exact accepted task/specification revision and bounded delegation | Changed or revoked scope cannot silently authorize a later effect |
| Autonomous implementation | Agents plan, submit, observe, diagnose, and retry within existing authority and budgets | A routine qualified build-to-preview path completes without a new human prompt |
| Source as a scaling substrate | Immutable bases, private overlays, complete snapshot identity, cohort transfer, guarded publication | Concurrent candidates share eligible bytes while preserving their separate manifests |
| Evidence-first verification | Required claims, observed results, applicability, and admission remain separate records | Verify can reject stale or mismatched evidence even when compilation succeeded |
| Durable resource modeling | BuildDO per logical build; pools, instances, leases, and shared executions retain separate identities | Restart, cancellation, and late-response tests preserve authority and history |
| Cloudflare ownership | Control and core data services install into the customer's account with explicit capability checks | A fresh account passes the installer and recovery qualification without hidden operator services |
| Speed and size together | Prewarm, bounded source acquisition, dependency and action caches, measured placement | Cold/warm byte, time, memory, disk, and cost cohorts demonstrate the actual improvement |
| Agent-native and human-usable | The same commands serve APIs, MCP clients, and compact responsive status views | A human and an agent see the same revision, attempt, blocker, and outcome |
| Learning and hill climbing | Versioned experiments compare candidates with primary through quaternary objectives | Optimization cannot weaken hard correctness, authority, or budget constraints |
| Product portability | Standard Bazel inputs and evidence formats; adapters for existing CI/source providers | Customers can adopt the build service before replacing their source host or CI controller |

## 2. What is actually present

Read-only connected-tool checks on December 7 establish the following baseline. These observations supersede older deployment inventories in archived design documents; those documents remain useful descriptions of intended contracts.

| Area | Observed now | Still required |
| --- | --- | --- |
| Flightdeck Site and MCP | Authenticated `build_defaults_get` returns the three provisional profiles, four plugin IDs, and `connection.status=not_connected` | Configure and qualify the native executor; available protocol tools alone do not establish execution |
| Build control-plane code | Draft BuildDO, RunnerDO pool, workspace index, immutable plans, fences, outbox, attempts, cancellation, receipts, and 45 runtime/gateway contract checks | Native workerd/SQLite and actual runner integration qualification |
| Source | Caller-owned bounded-live D1/R2 source runtime; 512 files, 4 MiB snapshot, 256 KiB file; UTF-8 regular/executable files | Binary/large snapshot transport, qualified machine access, retention pins, broader Git compatibility |
| Source cohort planning | Bounded metadata planner: up to 128 members; no content transfer or swarm execution | Transfer coalescing, bounded client materialization, consumption leases, and execution integration |
| Verify | Live customer-zero workspace with reporting, enrollment, baselines, scoped credentials, GitHub OIDC, incidents, event history, and temporary evidence | Build-specific evidence/applicability/admission bridge and its trust qualification |
| Delivery | PR 69 defines exact Clearance, immutable operations, trusted provider resolution, and observed execution receipts | Qualified Source/specification, identity, authorization, approval, artifact, and executor providers |
| UI | Published build cockpit plus explicit synthetic sample view | Native delivery-application integration, live streaming projections, richer plan/evidence/cost views |

The current Source integrations for Verify, OpenApproval, Flightdeck, and Bob report unconfigured providers. Verify's live reporting workspace is real, but a report-ingestion receipt is not an execution attestation or exact-candidate admission. The current build presets are explicitly unverified bundled defaults. See [observations.json](observations.json) for the observation boundary.

No production Bazel job, warm fleet, shared action cache, REAPI service, or end-to-end acceptance path is established by this plan.

## 3. Authority and product boundaries

Use one authoritative writer for each decision. The shared work graph is a projection of those decisions and their immutable references, not a new global mutable authority.

| Product or authority | Owns | Build-platform integration |
| --- | --- | --- |
| Kanbanger or selected canonical task/specification provider | Accepted specification/task revision, acceptance criteria, and work relationships | Resolve current accepted revisions; bind exact task-governed work; do not accept a URL alone as approval |
| ADLC | Collaborative intent, designs, conversations, work context, and presentation of the approved operating loop | Prepare a build request and display evidence, blockers, amendments, and outcomes |
| Bob | Agent attempts, assignments, checkpoints, bounded delegation, and cancellation of agent work | Request Flightdeck build/test work; preserve the distinction between an agent process and a compiler execution |
| Source | Git identity, source bytes, refs, workspaces, overlays, exact candidates, and guarded publication | Supply complete materialization proofs and consume exact eligibility for protected landing |
| Flightdeck build service | Logical builds, physical execution admission, attempts, runner leases, shared execution, artifacts, and execution receipts | Operate the build workload once under a single execution authority |
| Verify | Required observations, evidence applicability, assessments, final scoped admission, and verification health | Evaluate the exact consumer subject and retain original producer provenance |
| OpenApproval | Purpose-specific policy authorizations, human decisions where required, and execution permits | Automate routine decisions from evidence; retain independent human acts when the selected policy requires them |
| Gatekeeper | Runtime action authorization and current policy decision | Authorize commands, source/artifact reads, subscriptions, runner grants, and consequential effects |
| Nathan / People | Identity, groups, applications, and delegation identity facts | Resolve actors and audiences; revoke access without relying on a cache purge |
| Flightdeck delivery service | Flight Plans, environments, leg Clearance, rollout, and recovery | Consume exact accepted artifacts; build execution does not itself deploy |
| Atlas | Project/product catalog, ownership, environments, and registered capabilities | Discover providers and accountable owners using versioned service identity |
| Dataflare | Behavioral and operational analytics projections | Analyze traces and lifecycle cost without issuing a build or release decision |
| Commons and the research/hill-climb service | Context selection, evidence-linked knowledge, experiment goals, comparisons, and recommendations | Propose and evaluate optimizations under frozen experiment inputs and hard constraints |
| Babbit or the configured AI Gateway | Model routing, inference controls, and model usage | Bound diagnostic and optimization inference; retain provider/model/context provenance |

The existing repository retains legacy analytics code while delivery is additive. This plan does not require a repository rename or a second analytics implementation. It follows the [ADLC modular direction](https://github.com/gmackie/agent-sdlc/blob/abe15daf06a35eef7c3a838abed7eccd46a2f5f5/docs/adlc-modular-architecture-plan.md) and the [Source shared-execution contracts](https://github.com/gmackie/source/blob/b8ce84c7c9be6df32eece438ef2caf72c5551575/docs/architecture/verify-flightdeck-execution.md).

## 4. System shape

Use Workers for authenticated interfaces and adapter boundaries, SQLite Durable Objects for bounded authoritative coordination, R2 for immutable large objects, and query projections for searchable history. Event delivery and maintenance workers are separate from the object that decides an operation's state. A queue message requests reconciliation; it does not become an independent authority to retry execution.

```mermaid
flowchart TD
  Clients["Web, CLI, MCP and agent clients"] --> Gateway["Authenticated command service"]
  Source["Source snapshots and candidates"] --> Gateway
  Gateway --> Build["BuildDO: logical build"]
  Build --> Pool["Runner pool and instance leases"]
  Pool --> Runner["Isolated Linux runner"]
  Runner --> Evidence["Artifacts and execution evidence"]
  Evidence --> Verify["Verify applicability and admission"]
  Verify --> Delivery["Flightdeck delivery Clearance"]
  Evidence --> Delivery
```

This is the intended integrated flow, not a diagram of services already connected. Nathan, Gatekeeper, and applicable OpenApproval decisions are enforced at the relevant boundaries; they are not represented as a global serial hop before every byte read.

### Resource identity

Keep `BuildDO` per logical build. Keep the existing `RunnerDO` role as the warm-pool coordinator while introducing a distinct `RunnerInstanceDO` for an actual Container resource when that adapter is implemented. A build can use several attempts; an instance can serve several sequential compatible builds. Creating a BuildDO must not imply creating a new physical runner every time.

When qualified in-flight sharing is introduced, add a separate shared-execution coordinator. Each consumer retains a BuildDO and its own requirements, deadline, authorization, cancellation, and Verify applicability. Cancelling one consumer removes that subscription; physical termination follows only when remaining leases and cleanup policy permit it. A BuildDO is never redefined as a Durable Object per Bazel action.

Durable Objects do not acquire automatic parent-child lifecycle or cross-object transactions from this model. Resource ownership, pins, expiry, quota, fencing, and deletion are explicit contracts. Large logs, file bodies, and action graphs stay out of hot object state.

### Cloudflare-native scope

The default install owns the control plane, metadata, source/artifact storage, and supported Linux execution in the customer's Cloudflare account. The runner adapter reports resource and architecture capabilities before admission. Current default Container limits require careful qualification of memory, disk, and concurrency; a large monorepo is not assumed to fit because a small fixture does. See the [current platform limits](https://developers.cloudflare.com/containers/platform/limits/).

An external or specialized runner remains an explicit adapter when a workload needs a capability the selected Cloudflare runtime cannot provide. The same BuildDO, lease, evidence, and authorization contracts apply. Apple build/simulator capacity belongs behind the existing mobile/Preflight direction; Linux Containers do not establish macOS/iOS build support.

## 5. One complete operating loop

1. **Resolve authorized work.** ADLC/Bob pins the selected task/specification revision, relevant context, delegation, and compute budget. A standalone diagnostic build can use a narrower non-delivery scope without inventing a task approval.
2. **Prepare capacity early.** A bounded warmup hint names a trusted recipe family, trust domain, expected timing, and budget. It can prepare tools and dependencies before a final candidate exists. It cannot claim that mutable source was built or approved.
3. **Freeze the candidate.** Source commits or snapshots the exact candidate, including any private overlay. Other agents may continue editing later revisions. The build reads immutable materialization inputs.
4. **Resolve and review the plan.** Expand requested targets, resolve defaults and plugin versions, identify dependencies and platforms, record expected outputs and evidence, and disclose blockers/cost bounds. Store the resolved documents behind their digests.
5. **Admit one logical build.** Persist the immutable request, idempotency identity, budget reservation, initial attempt, and outbox before acknowledging it. Returning a handle establishes admission only.
6. **Select eligible reuse or capacity.** Apply current authorization and qualified input/trust equivalence before reading a result, joining shared execution, or leasing a runner. Unknown dependencies force a conservative build.
7. **Execute and observe.** Materialize verified inputs; isolate one active invocation per output base; run the pinned command; collect real BEP, tests, profile, logs, and process observations. Preserve failed tests as results.
8. **Commit outputs.** Upload bytes, validate digest and length, publish an immutable manifest, and record an execution receipt. Incomplete upload or a missing required collector prevents an evidence-complete success claim.
9. **Assess each consumer.** Verify checks the exact subject, requirements, provenance, policy, freshness, and approval prerequisites. Reuse retains the original producer and creates a separate applicability record.
10. **Land or deliver under current authority.** Source checks protected-ref expectations and its purpose-bound admission. Flightdeck checks the exact next leg's Clearance and current target state. A green build alone performs neither operation.
11. **Observe and learn.** Record actual rollout/system observations and feed bounded measurements into diagnostics and experiments. Material changes to approved acceptance criteria return through the amendment path.

### Dependency sets and artifact promotion

Introduce an immutable dependency-set manifest for package versions, artifact digests, toolchains, target platforms, and compatibility obligations. A human-friendly channel such as a staging set is a guarded pointer to a manifest revision, not a collection of floating version strings. Bzlmod and language lockfiles remain their respective resolution inputs; the platform records their resolved relationship instead of replacing them with a second ad hoc package manager.

Build a release-qualified artifact once and promote those exact bytes across compatible environments. The default `balanced` and `release` profiles differ, so a fastbuild artifact is not silently relabeled as an optimized release artifact. Build-time configuration changes create a new artifact identity; runtime bindings and deployment state are separately pinned by the delivery plan.

This gives the desired Brazil/Pipelines-style traceability and version-set behavior through explicit contracts while preserving Bazel's own build semantics.

## 6. Engineering choices and tradeoffs

| Choice | Benefit | Obligation or cost |
| --- | --- | --- |
| Whole remote invocation first | Small initial runner contract and upstream compatibility | Analysis and scheduling still happen in a Bazel process; coarse runner utilization |
| Trusted AC/CAS before custom REAPI | Early cross-runner output reuse | Correct action identity, namespace isolation, write trust, blob retention, and corruption handling |
| Separate warm pools | Overlap preparation with agent work and retain useful state | Idle cost, eviction, compatibility, source freezing, and explicit cleanup |
| Binary/streamed Source acquisition | Larger repositories and bounded memory use | Transport, manifests, retention, export, authorization, and file-mode correctness |
| Per-consumer applicability | Reuse physical work without copying approval | A real evidence model and fresh policy evaluation |
| Shared UI/API/MCP commands | Consistent agent/human behavior and replay | Protocol compatibility, quotas, pagination, authorized subscriptions, and client qualification |
| Customer-owned Cloudflare deployment | Data/control ownership and consistent core platform | Installation, upgrades, limits, recovery, federation, and operational support |
| Conditional Bazel fork | An escape hatch for a demonstrated engine limitation | Long-term correctness, compatibility, upstream synchronization, and maintenance ownership |

The fork budget is conditional. Establish an optimized upstream baseline, identify the dominant end-to-end bottleneck, and compare configuration/rules/toolchain/cache options first. A core experiment must preserve differential correctness and earn its maintenance cost. The backend and recipe interfaces allow that comparison without making customers migrate again.

## 7. Delivery phases and exit evidence

These are dependency gates, not calendar promises. Several workstreams can progress in parallel, but a later feature cannot substitute for a missing earlier correctness gate.

| Phase | Product outcome | Evidence required to exit |
| --- | --- | --- |
| **P0 — Baseline and contracts** | One pinned source of truth for identity, adapters, authorization, evidence, and capabilities | Contract fixtures, compatibility negotiation, named owners, and current capability observations |
| **P1 — First real accepted build** | One supported Source repository runs Bazel remotely and produces evidence usable by Verify and the native delivery build leg | Actual DO/runner restart, cancellation, lost-acknowledgement, artifact, and applicability conformance |
| **P2 — Large source and trusted cache** | Binary streamed acquisition, resumable transport, private tiered byte delivery, and qualified AC/CAS | Cross-runner reuse, digest/corruption and revocation tests, missing-blob recovery, byte/memory benchmarks |
| **P3 — Warm fleet and language distributions** | Bounded prewarming, reusable compatible instances, TS/Rust/Go/Python qualification, and typed plugin releases | Cold/warm comparisons, source-switch correctness, image rollout/drain, leak tests, and language corpus results |
| **P4 — Swarm and shared execution** | Cohort materialization, qualified joins, fairness, supersession, dependency sets, and bounded hill climbing | Duplicate/unique load cohorts, per-consumer cancellation/applicability, reservation recovery, and objective guardrails |
| **P5 — Customer deployment and complete experience** | Self-service account install, existing CI/source adapters, full MCP extension UX, accessible operations and recovery | Fresh-account install, upgrade/restore, client compatibility, authorization and operator scenario suites |
| **P6 — Optional action-level remote execution** | A conformant REAPI backend behind qualified recipes | Transport/capability conformance and a material measured gain over optimized invocation plus cache |
| **P7 — Conditional engine research** | A narrow Bazel patch stack or deeper experiment only if justified | Reproduced bottleneck, differential correctness, end-to-end improvement, maintenance owner, and rollback |

Tasks/Events and the first native UI integration begin in P1/P2; P5 completes customer-facing coverage. P4 does not depend on a new REAPI engine: source coalescing, Bazel action-cache reuse, and safe whole-invocation sharing can be measured earlier.

## 8. Economics, optimization, and operational truth

Report wall-clock latency from accepted work to usable evidence, while attributing overlapping preparation separately. The execution path is bounded by source availability, dependency readiness, and usable capacity, then analysis/execution and durable evidence completion. Adding every overlapped phase duration would overstate elapsed time.

Maintain a cost ledger for active and idle compute, memory/disk allocation, image and snapshot retention, R2 storage and operations, cache fills and delivery, Durable Object requests/storage/CPU, event delivery, artifact/evidence retention, and optional inference. Price tables are versioned configuration refreshed from the actual account/provider; this plan does not fix a stale dollar estimate.

Track both physical execution cost and per-consumer attributed cost. A shared execution records one physical charge; allocation rules explain how consumers share it. Warmup waste, failed infrastructure, retries, and cleanup consumption remain visible. Reservations impose a hard operating envelope; delayed billing observations are not a real-time spending guard.

Hill-climb experiments freeze the source corpus, evaluator, profile, toolchain, baseline, objective order, budgets, and stopping rules. A useful default objective vector is: primary accepted-feedback latency, secondary cost per accepted result, tertiary transferred bytes, and quaternary retained memory/disk. Correctness, evidence sufficiency, tenancy, authorization, and resource ceilings are hard constraints, not weighted terms that an optimizer can trade away. The owner can choose a different objective vector for another experiment.

## 9. Decisions required before activation

The backlog proposes defaults so implementation can proceed without repeatedly asking a person to choose routine details. The following decisions remain explicit gates with an owner and evidence requirement:

| Decision | Proposed default | Decision evidence |
| --- | --- | --- |
| Initial execution mode | Upstream Bazel whole invocation on a qualified Cloudflare Linux runner | P1 conformance fixture and actual resource envelope |
| First integration source | Bounded native Source fixture plus a production-shaped GitHub adapter lane | Exact snapshot proof; no forced migration to prove build value |
| Artifact origin | Private R2 with immutable verified manifests and retained receipts | Publication/GC race and digest-integrity tests |
| Remote cache backend | Evaluate established implementations before owning a new AC/CAS protocol service | Supported-client matrix, authorization, operations, license, and cost review |
| Warm strategy | Toolchain/dependency preparation first; live Bazel daemon lane after qualification | Measured warm benefit and isolation/compatibility tests |
| Shared execution | Off until full descriptor equivalence and independent consumer leases are qualified | Join/cancel/revocation/fairness scenarios |
| Public/third-party plugins | Curated, immutable qualified packs first | Plugin permissions, provenance, compatibility, and revocation |
| Customer federation | Same-account core deployment; explicit qualified external provider channels | Current account/product capability and audience-bound authentication |
| Fork | No production fork until the P7 gate passes | Quantified bottleneck, correctness, maintenance, and rollback review |

The next engineering milestone is P1: a real small-repository run through Source, Flightdeck, artifact registration, Verify applicability, and an observed native build-leg receipt. All other work should support that milestone or have an explicit independent value proposition.
