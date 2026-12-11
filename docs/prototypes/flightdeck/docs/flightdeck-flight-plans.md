# Runway: flight plans, legs, and clearance

**Design proposal · December 6, 2026**

Runway is the delivery system in the ecosystem. It owns release artifacts, full-system previews, infrastructure plans, deployment execution, rollout decisions, drift, and recovery. It replaces the Flightdeck and Branchline deployment product names. The earlier `gmackie/flightdeck` analytics product is now **Dataflare**; Dataflare can supply telemetry to Runway and remains a separate system.

This document specifies the intended backend and product behavior. The accompanying site is an interactive browser-local prototype with synthetic projects, artifacts, checks, approvals, and events. Its state changes demonstrate the contract; they do not provision infrastructure, collect live metrics, issue production approvals, or provide a working MCP service.

## 1. Product contract

A **flight plan** is a versioned delivery graph for one system or a declared composition of systems. A **flight leg** performs a bounded piece of that graph. **Clearance** authorizes a particular transition into the next leg, using evidence and the current policy. A **flight** is one execution of a pinned plan revision. The API uses `FlightRun` for that execution.

The language should make deployments easier to understand without hiding operational facts. Every screen continues to show exact terms such as deployment, artifact, database migration, failed check, target environment, and rollback. A clearance is an authorization decision, not a synonym for a green metric. A flight leg is a stage with attempts and component outcomes, not a single ambiguous status light.

The default plan follows the reference sketch:

`Source → Build → Release → Staging → Prod-EU → Prod-NA → Publish`

Clearance appears between these legs. In the data model it belongs to the destination leg and declares `fromLegIds`; on the canvas it sits after its predecessors. This supports both a simple sequence and a join that requires several completed regional legs. Regional order is configurable, and a production region is a logical deployment target rather than a promise that a globally deployed Worker runs only in that geography.

The sketch's failed build and later deployments must be different executions or attempts. Runway never depicts a failed build as having produced a valid release without showing the successful replacement attempt. The failure remains in history. The dashed rollback arrow opens a recovery action with a named target and checkpoint; it does not imply that North America can be restored by traversing backward into the European leg.

## 2. Immutable definitions and durable executions

![Flight plan ownership and execution boundaries](../dist/architecture/11-flight-plan.png)

| Record | Identity and content | Mutation rule |
|---|---|---|
| `SystemSpec` revision | Components, resource graph, bindings, state domains, build inputs, data and compatibility contracts | Immutable revision; validated and compiled before admission |
| `FlightPlanRevision` | Plan graph, leg definitions, clearance policies, adapters, recovery actions, concurrency and environment rules | Published revisions are immutable; editing creates a new revision |
| `FlightRun` | Pinned plan revision, source resolution, artifact set, target selection, initiated-by actor, run state | Append decisions/events with expected versions; never silently change the plan underneath a run |
| `LegAttempt` | Leg ID, attempt number, exact input binding, outputs, operation references, timestamps, failure and recovery state | Append receipts; retry creates a new attempt and invalidates dependent clearance |
| `ClearanceEvaluation` | Transition binding, policy revision, eligible evidence, verdict, required reviewers, decision deadline | New material evidence creates a new evaluation; previous evaluations remain auditable |
| `ClearanceReceipt` | Granted action, exact binding digest, granting actors or policy actor, expiry, consumption state | Single consumption by the authoritative run; revocable before consumption |
| `ReleaseManifest` | Immutable component digests, source/toolchain provenance, schemas, migration/compatibility declarations | New manifest for a changed artifact or composition; tags are display conveniences |
| `RecoveryPlan` | Affected state domains, baseline checkpoints, allowed effects, observation requirements | Versioned and reviewed with the release; execution is a separately recorded operation |

A flight plan is not the infrastructure diff. Keep `FlightPlanRevision` distinct from the `InfrastructurePlan` controlled by the native planner. A deployment leg references a concrete infrastructure plan digest and expected state versions. A staging flight can have several such plans for different state domains. The approved flight graph cannot authorize an arbitrary refreshed infrastructure diff.

Editing a published flight plan leaves existing flights pinned. A user can start a new run from the new revision, cancel a waiting run, or explicitly adopt a migration process with a fresh authorization binding. “Use latest” is allowed only at resolution time: source refs and adapter versions are pinned before build or mutation. No floating `main`, image tag, package version, or policy pointer remains an authorization input.

### Graph semantics

The compiler validates a typed directed acyclic graph. Every output reference has a declared producer and schema. A leg is eligible only after its selected dependencies satisfy their terminal conditions and its incoming clearance is consumed. Explicit conditional branches have named outcomes and deterministic expressions over admitted receipts. A skipped leg is neither failed nor passed; join rules state whether that skip is allowed.

Fan-out can build independent packages, provision component groups, run tests, or deploy regions. Fan-in can require all predecessors, a specific subset, or a declared quorum where the action is safe. Production promotion defaults to all required dependencies. Recovery is a separate execution graph; it cannot introduce a hidden cycle into the original plan. Loops such as “observe another window” are bounded work inside a leg, with deadlines and budgets.

Concurrency rules operate at several levels: organization quotas, project budgets, plan run limits, environment leases, state-domain ownership, adapter/provider rate budgets, and component dependencies. These are application policies. Platform Workflow concurrency is a separate limit, and does not lock a deployment environment. [P4]

## 3. Leg kinds and ecosystem extensibility

| Leg kind | Work performed | Required output |
|---|---|---|
| Source | Resolve repository revisions and monorepo change graph; pin included packages and dependency versions | Source manifest with immutable commit IDs and affected-component reasons |
| Build | Execute a pinned build graph in isolated jobs; reuse compatible content-addressed outputs | Build receipts, executable artifact digests, toolchain and provenance |
| Release | Admit the complete artifact set, validate provenance/policy, attach schemas and compatibility metadata | Immutable release manifest and admission receipt |
| Preview | Provision an isolated full-system branch from a declared baseline; bind all dependencies | Observed environment manifest, dataset generation, resource inventory and fidelity report |
| Deploy | Plan/apply infrastructure, stage code, manage traffic, migrate compatible state, observe readiness | Per-component provider receipts, actual routing state and state-domain checkpoints |
| Verify | Run system journeys, contracts, fault injection, load and data invariants through Verify | Versioned evidence with coverage, composition binding and pass/fail/inconclusive outcomes |
| Observe | Accumulate complete rollout or soak windows against policy | Qualified metric-window receipts and comparison/cohort identities |
| Publish | Publish SDKs/packages, documentation or externally visible release records | External publication identity and reconciled terminal receipt |
| Custom | Execute a qualified extension with declared input/output and effect capabilities | Typed result and the same evidence, audit and recovery obligations |

Deployment strategies and leg kinds are independent. A deploy leg may use blue/green, canary, rolling, recreate, or a provider-specific strategy only if its adapter can execute and observe the required behavior. A package publish leg cannot inherit “rollback supported” merely because a deploy adapter supports traffic reversion.

Each adapter publishes a versioned capability manifest: target kinds, supported operations, planning fidelity, ownership model, idempotency behavior, status/receipt lookup, traffic control, readiness signals, preview isolation, state export/import, cancellation, recovery, and irreversible effects. Unsupported capabilities are visible at authoring and install time. A generic shell command is a job bridge with limited guarantees; it is not automatically a first-class native reconciler.

| Ecosystem path | Initial interoperability | Native replacement direction |
|---|---|---|
| Wrangler / Cloudflare | Pinned job or direct API operations with explicit account/resource binding | Cloudflare resource reconcilers, code/artifact admission, binding graph, state and observed rollout ownership |
| Alchemy | Pinned source/assembly and job receipts while Alchemy owns its state | Import desired resources and observations; transfer only qualified resource domains |
| Terraform / OpenTofu / Atlantis | Import plan evidence and invoke the original engine under its lock/state rules; Runway replaces the coordination surface | Runway compiler, planner, native state, drift and reconcilers; no legacy engine required after accepted handover |
| cdk8s | Synthesize pinned manifests and retain compiler provenance | Typed SystemSpec lowers to desired Kubernetes objects; replace the manifest-authoring frontend where chosen |
| CDK / CloudFormation | Consume assembly/stack receipts; declare CloudFormation as the child-resource controller | Native stack ownership or qualified direct-resource ownership; never both for the same fields |
| Kubernetes / Helm / GitOps | Reconcile declared objects or delegate chart/GitOps ownership with native receipts | Qualified Kubernetes resource/field ownership; retain selected controllers explicitly |
| Vercel | Provider deployment/project APIs and observed alias/domain routing capabilities | Qualified native project/deployment reconciliation with provider-specific previews and routing |
| Customer/custom systems | Versioned adapter or Go executor job protocol | Expand native coverage from proven resource identity, diff, import, mutation and recovery semantics |

Full replacement is the target for declared native domains, including Terraform-style engine responsibilities and the cdk8s frontend role. Migration bridges are useful but do not fulfill that claim by themselves. Resource handover requires a quiesced old writer, verified inventory, imported state, a no-op or explained diff, lineage continuity, and an independently recoverable checkpoint. Atlas records ownership and references executable definitions; Runway is the command authority. Verify supplies evidence. People resolves staff/group identity. Confluence is an external documentation/catalog provider, not a privileged approval authority.

## 4. Clearance: policy, evidence, and people

![Clearance evaluation, receipt binding, and single-use consumption](../dist/architecture/12-clearance.png)

Every clearance is a proposed action on an exact transition. The reviewer sees the destination, predecessor attempts, changed components, planned effects, artifact identities, observed target state, proof, exceptions, expiry, and recovery action. The three modes are:

| Mode | Grant rule | Typical use |
|---|---|---|
| `auto` | Policy actor grants after every mandatory evidence and eligibility rule passes | Source/build admission, isolated previews, qualified low-risk promotions |
| `manual` | Evidence must pass and current authorized reviewers must satisfy the review rule | Sensitive production changes, irreversible publishing, ownership transfer |
| `hybrid` | Policy permits automatic grant for a defined low-risk class; other eligible changes require the declared reviewers | Low-risk routine releases with human review for risky plans or production policy |

Human review never turns failed or unknown mandatory evidence into a pass. A policy exception is a separate, explicitly authorized, narrowly scoped object with a reason, risk owner, expiry and audit trail. Some rules, such as tenant isolation or prohibited data export, are non-waivable. The prototype may omit policy exceptions entirely; its approve button must then reject incomplete evidence.

GitHub environments provide useful precedents for job protection, reviewer requirements, preventing self-review, and controlling bypass. GitLab likewise distinguishes deployment approvals from execution. Runway carries those concepts down to the artifact, state and evidence binding required by a full-system transition. Approval does not prove execution occurred. [P7], [P8]

### Exact authorization binding

Canonicalize and hash at least:

- Installation/tenant, system, plan revision, run, transition and destination leg attempt.
- Selected predecessor attempt IDs and their terminal receipt digests.
- Release manifest and component artifact digests; source, toolchain and schema revisions.
- Target environment, region/cohort, actual topology digest, config/secret-version references, dataset generation and state-domain epochs.
- Infrastructure plan/diff, expected state versions, permitted action/effect scope and recovery checkpoint references.
- Policy revision and reviewer rule; evidence IDs, query/version, cohort, baseline, time window, sample/coverage facts, freshness and expiration.

Secret material is never embedded in this binding; use opaque version identities. For continuing rollout observations, freeze a complete eligible evidence window. New metrics may revoke an unconsumed grant or trigger a separate hold/recovery rule; they cannot silently alter the evidence attached to the original approval.

### Decision and consumption protocol

1. The run records a proposed transition binding and a durable evaluation ID. The policy service checks all mandatory receipts and classifies the result as pass, fail, or inconclusive. Missing data, insufficient traffic, incomplete tests and stale measurements are inconclusive.
2. A complete eligible evaluation either grants automatically, waits for reviewers, or blocks. Reviewer identities, active membership, authorization scope, review count and separation-of-duties rules are checked. An agent can initiate a deployment, but it does not inherit the human approver's authority.
3. A receipt includes the exact action, binding digest, state epoch, granting actor(s), expiry and one consumption key. Rejection, expiry, cancellation and supersession remain distinct audit events.
4. Immediately before starting the leg, the authoritative run revalidates the binding, receipt expiry, current authorization/revocation epoch and dependency receipts. In its local transaction it consumes the receipt and records the leg's execution intent with one operation ID. A duplicate command returns that same result.
5. Execution acquires required state-domain permissions with fencing and persists provider intent before external I/O. Any changed precondition stops the action; cross-DO acquisition is a durable protocol with abort/release, not a distributed transaction disguised as one atomic commit.

Clearance evaluations and receipts are logical aggregates housed with the `FlightRunDO` initially, allowing local atomic consumption and intent creation. If later split for scale, preserve that single authoritative consume boundary; a separate service may calculate policy, but cannot independently consume the same grant. Human/event notification is advisory. Workflows waits for `clearance-ready`, wakes, and re-reads the authoritative record; receiving the event alone never releases the leg. [P3]

Consumed clearance authorizes one attempt. A retry has a new attempt identity and requires a new evaluation; policy may automatically grant if its requirements still hold. Revoking a consumed receipt cannot unsend an external request. It requests a hold or recovery operation and the interface shows the real execution state.

## 5. Full-system previews and production-shaped data

The unit of preview is an environment manifest for a full system: application/edge Workers, internal service bindings, DO namespaces and seeds, D1/Postgres/Turso databases, R2/S3 objects, queues, scheduled jobs, service endpoints, external sandbox accounts and captured-effect sinks. A branch of staging pins its staging baseline, overrides, resource isolation, data generation and lease. It does not imply a storage engine supports instant copy-on-write branching.

The environment builder resolves a dependency closure. It may reuse a declared read-only safe dependency, provision a dedicated dependency, or substitute a declared emulator/sandbox. The resulting fidelity report says exactly which services are real, cloned, seeded, shared, emulated or unavailable. Mocks are insufficient for system confidence, but an emulator is also an approximation: the release contract names the remaining verification gap.

The data service materializes approved production-shaped baselines through an isolated transform pipeline. A consistent source cut, declared inclusion scope, referential integrity, synthetic identities, redacted secrets, transformed object contents, shape/statistical checks, and leakage tests are all recorded. Preserve useful relationships and workload distributions without preserving real applicant data or credentials. D1, Postgres, Turso, R2 and S3 require provider-specific extraction/materialization methods, but share the same dataset contract. Sanitizing rows while copying unreviewed object blobs or application logs is not a valid safe baseline.

Preview bindings prohibit accidental fallback to production. Emails, invitations, payments, calendar writes and other external effects use test installations or durable sinks. Authenticated production credentials must not become preview defaults. Seeded DOs use app-owned, versioned export/import and an explicit consistency cut until a qualified portable snapshot contract exists. Cross-Worker calls resolve the environment manifest, not a convenient stable production service name.

An environment lease has cost, capacity and retention limits; references from active verification, troubleshooting or approval can extend it according to policy. Teardown is an observed operation with dependency ordering, retained evidence and visible leftovers. It is not complete until owned resources are confirmed removed or explicitly retained.

## 6. Regional rollout, metrics, and recovery

![Regional rollout and recovery scoped to the failed target](../dist/architecture/13-regional-recovery.png)

EU and NA are independent targets with their own baseline, compatibility constraints and observed cohorts. An ordered plan can require EU qualification before NA starts; a parallel plan can join both before publication. Each target retains its own previous stable checkpoint. A rollback of NA restores the recorded NA baseline and confirms NA recovery. EU is left at its already accepted release unless an explicit policy calls for a separate fleet recovery action.

In a blue/green leg, provision and verify green, confirm its dependencies and compatibility, observe the traffic switch, retain blue for the recovery window, and complete post-switch checks before retiring it. In a canary leg, identify stable and candidate cohorts, advance through explicit exposure steps, and close each observation window before promotion. Requesting 25% traffic is not proof that 25% was applied. The adapter reports actual routing and version attribution.

Stateful systems need one declared live authority and compatible readers/writers. Sending requests to different Worker versions must not create competing booking, payment or hiring state. Pin or propagate release identity across service calls and queue messages where coherent behavior requires it. Expand/contract migrations and versioned command/event schemas allow old and new code to coexist. A traffic rollback does not reverse a database schema change or an email already sent.

### Metric evidence contract

Every gate records query/version, source, stable/candidate populations, region/environment, artifact identity, window boundaries, watermark, required sample count, coverage, freshness, aggregation, threshold, and verdict reason. Metrics providers can include Dataflare, customer Prometheus-compatible backends, provider telemetry, and domain/event measurements. Dataflare supplies evidence; Runway owns the promotion decision.

Illustrative policies might require three complete five-minute error-rate windows, at least 200 eligible requests per window, no unresolved provider outcome, bounded queue age, a latency regression budget, and complete critical user journeys. These are configuration examples, not default customer SLOs or statistical evidence of causation. Low-traffic systems need longer windows or declared representative synthetic activity; fabricated volume must never pass a sample threshold.

Fail, inconclusive and collector error are distinct. Policy can fail a known guardrail breach, hold on stale or missing evidence, and trigger a bounded recovery when the breach is actionable. A timeout never means pass. Argo Rollouts documents separate successful, failed and inconclusive analysis states and strategy-specific promotion behavior; its adapter must normalize the exact termination reason rather than blindly accepting a native status string. [P9]

### Failure and unknown outcome

An API timeout after `apply`, `publish`, or `switchTraffic` may mean the provider changed state. Persist `outcome_unknown`, quarantine the affected state domain, and reconcile by provider receipt, operation ID, resource identity and observed state. Only then may policy decide to continue, compensate, or safely retry. Lease expiration fences local ownership; it cannot cancel an already issued external request.

Workflow retry and rollback support does not make provider mutations exactly once. Cloudflare documents individually retryable steps and saga rollback handlers. Runway must persist its own intent/receipt and qualified compensation semantics, and observe whether compensation itself succeeded. Automatic saga unwinding must not accidentally undo already accepted independent regions. [P1], [P2]

Recovery outcomes distinguish requested, running, partially recovered, recovered, failed and outcome unknown. Original failure receipts remain visible after recovery. A package publish failure can leave a partially published version: reconcile the registry first. An already public immutable package version may require a new corrective version or deprecation, not a fictional “unpublish rollback.” The plan declares irreversible publication separately and can require stronger clearance.

## 7. Cloudflare-native control plane

The customer installation hosts the command plane, secrets and retained evidence in its own Cloudflare account. External providers and optional native executors remain explicit parts of the topology. The installation wizard discovers account capabilities, chooses native/bridge/observed ownership, previews permissions and cost/limits, provisions the control plane, validates test connections and recovery access, and records its installation manifest.

| Placement | Responsibility |
|---|---|
| `runway-edge` Worker | UI/API and built-in MCP transport, authenticated actor context, command schema validation and tenant scope |
| Domain Worker with DO classes | `FlightPlanDO` revision admission; `FlightRunDO` progression, clearance consumption and outbox; `ArtifactDO`, `EnvironmentDO`, `StateDomainDO`, `OperationDO` and rollout/recovery authorities |
| Workflows | Durable run/leg orchestration, waits, timers, checkpointed steps and bounded compensation; commands re-check DO authority |
| D1 | Searchable systems, flights, previews, approval inboxes and event summaries; projection watermarks make staleness visible |
| R2 | Immutable artifacts/manifests, large evidence, restricted dataset baselines, state snapshots and recoverable logs |
| Queues and consumers | At-least-once event delivery, projection updates, evidence processing, notifications and reconciliation jobs |
| `RoomDO` / realtime Worker | Authorized subscriptions, per-stream sequence, replay/resume and audience-specific payloads |
| Provider/metrics Workers | API integration, scoped credentials, signature validation, provider webhooks and observation normalization |
| Go executor | Isolated native/private-network jobs, pinned toolchains, provider SDK/CLI bridges, cancellation and durable receipt spool |
| Optional Rust kernels | Graph/diff/hash or streaming transformation workloads with measured need; bounded WASM or native jobs |

DO SQLite owns transactional decisions and durable versions. Outbound network I/O can interleave requests, so persist an intent/version before the call and validate the returning receipt against that version/fence. Do not hold a concurrency block across a long provider operation. D1 never becomes a second approval or deployment authority. [P5], [P6]

Effect provides schemas, services/Layers, typed errors, dependency composition, tracing, and bounded request scopes. DO journals and Workflows provide durability. Effect fibers and finalizers are not a persistence mechanism. Effect's v4 Workflow API is currently marked unstable; adopting it would require a pinned version, a qualified persistence implementation and one explicit owner of execution/recovery, rather than two competing durable journals. [P10]

Go or Rust services are not required just to host the control plane. Start with TypeScript/Effect on Workers and a narrow Go job protocol for real native/private execution needs. Ordinary Workers are not generic subprocess hosts. Every executor job gets short-lived scoped capabilities, a verified artifact/input digest, cancellation/reconciliation behavior, resource limits and no tenant-wide credentials by default.

Runway can deploy itself, Atlas, Verify, People, Dataflare and the recruiting platform. Self-upgrade still needs an independently accessible bootstrap/recovery path and retained compatible control-plane state. A broken active release must not be the only mechanism able to restore the delivery system.

## 8. Realtime mobile, tablet, and diagnostics

Mobile opens on the operations inbox across systems: failed or unknown legs, clearances needing the current actor, preview expiration/cost, active rollouts and recovery. A run shows its route as a vertically readable sequence with clear ancestry, component counts, elapsed time and the next action. The selected clearance exposes its evidence and exact target before confirmation. Decisions carry expected versions; stale views refresh and ask for a new decision, rather than applying to unseen changes.

Tablet adds a plan canvas alongside an inspector. Desktop expands topology, component-by-component receipts, metric comparisons, traces, data lineage, deployment diff and event history. Canvas layout is a view of the graph, not its storage format. Large monorepos collapse component groups while retaining affected reasons and blocking dependencies.

Activity animates only actual running states: build work, traffic transition, live window accumulation, queued clearance or recovery. A moving line never implies success. Paused, disconnected, catching-up, stale-data, inconclusive and idle all have different labels. Respect reduced-motion settings and announce meaningful state changes without announcing each animation frame.

Domain events include `plan.revision.published`, `flight.started`, `leg.attempt.started`, `component.receipt.recorded`, `evidence.window.closed`, `clearance.waiting`, `clearance.granted`, `clearance.expired`, `clearance.consumed`, `leg.outcome_unknown`, `recovery.started` and `recovery.completed`. Each envelope carries event ID, schema version, installation/system/run scope, aggregate version, stream sequence, occurred/observed timestamps, causal operation and safe payload references.

Append events with the authoritative commit; drain the outbox durably. Consumers deduplicate and report gaps. Browser snapshots include a watermark, and subscriptions resume after that cursor; an out-of-retention cursor triggers a fresh snapshot. Reauthorize on reconnect. Cross-system dashboards merge independently ordered streams and do not promise one global order. High-frequency telemetry is aggregated/windowed separately from durable control decisions; the UI displays dropped data and ingestion lag.

## 9. MCP: the same authorized product surface

The built-in MCP server has scoped read resources and explicit commands. Example tool names below describe the proposed contract, not an installed server:

| Surface | Examples | Guardrails |
|---|---|---|
| Reads | `systems.list`, `flightPlans.get`, `flights.inspect`, `clearances.explain`, `previews.inspect`, `artifacts.inspect`, `evidence.get` | Per-actor filtering; safe evidence references and redaction; cursor pagination |
| Preparation | `flightPlans.validate`, `flights.prepare`, `previews.plan`, `recoveries.prepare` | Return a concrete reviewable plan, changes, scope, capability gaps and binding digest |
| Commands | `flights.start`, `clearances.approve`, `clearances.reject`, `flights.hold`, `recoveries.start`, `previews.extend`, `previews.destroy` | Scope authorization, expected version, idempotency key, exact binding and required clearance |
| Tasks/events | `operations.get`, `operations.cancel`, `events.read` | Durable task/operation IDs; cursor replay; cancellation is a request with observable outcome |

Use OAuth/audience-scoped credentials or an equivalent qualified installation identity. URLs, copied links, project IDs and client-supplied roles never grant authorization. The same Effect command services serve UI and MCP. An agent can explain why clearance is blocked and collect evidence, but cannot remove a mandatory gate through prompt wording. Secret values, broad credentials and private raw evidence are not returned by default.

Long work returns an operation ID and resource links. A disconnected request does not cancel the flight. Repeated idempotent commands recover the existing operation; repeated approval cannot grant another attempt. Human approval and tool invocation are distinct authenticated acts, with current policy evaluation at execution.

## 10. Implementation slices and acceptance

The first production slice is deliberately a complete narrow path: one customer installation, one native Cloudflare system, immutable artifacts, an isolated seeded preview, Verify evidence, staging, one observed production rollout, exact clearance and rehearsed recovery. The architecture then extends qualified resource/adapters rather than presenting every provider as equally supported on day one.

1. **Definition and execution core.** Publish immutable plans; validate graph/types; create durable runs/attempts; record events; project to D1 and reconnect realtime clients. Prove retries cannot create duplicate attempts.
2. **Artifacts and previews.** Admit actual bytes by digest; execute real builds; materialize sanitized baselines; verify all bindings and effect sinks; observe teardown and retained resources.
3. **Clearance and rollout.** Implement fresh evidence, policy/manual/hybrid decisions, exact consumption and one production strategy. Reject stale authorization and incomplete metrics; reproduce known and unknown provider outcomes.
4. **Native state and migration.** Qualify planner/resource models, state-domain fencing, drift and ownership handover. Retain legacy bridges until a resource domain passes native replacement acceptance.
5. **Regional and ecosystem expansion.** Add multi-region/fan-out joins, independent recovery, publish semantics, additional metrics/providers and MCP tasks. Exercise upgrade and disaster recovery independently of the failing control-plane release.

Required invariants include: no downstream execution from a failed predecessor; no clearance reuse after retry or material change; no automatic pass on timeout/low samples; no blind retry after unknown mutation; no competing state writer; no production dependency fallback in preview; no rollback claiming to undo irreversible effects; no stale/read-only projection authorizing writes; and no human or agent bypass without the separately declared exception policy.

The mock prototype should demonstrate these invariants through inspectable state and history. Production acceptance additionally requires real provider receipts, failure injection, crash/restart and reconnect drills, unauthorized-action tests, data-leakage tests, backup/restore, cost controls, and operational ownership. A compelling animated UI is useful only when it exposes the evidence needed to make these decisions.

## Primary-source notes

Sources below support the current platform observations. The Runway records, protocols, UI and ownership choices are proposed design decisions. Requalify versions and platform limits during implementation.

| Ref | Source | Specific relevance |
|---|---|---|
| P1 | [Cloudflare Workflows rules](https://developers.cloudflare.com/workflows/build/rules-of-workflows/) | Individually retryable steps and idempotency constraints |
| P2 | [Workflows retry and rollback](https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/) | Saga rollback handlers; compensation has its own retry/failure behavior |
| P3 | [Workflows events and parameters](https://developers.cloudflare.com/workflows/build/events-and-parameters/) | Wait/send event primitives; timeout and event-type constraints |
| P4 | [Workflows concurrency limits](https://developers.cloudflare.com/workflows/build/concurrency-limits/) | Platform scheduling constraints distinct from resource locking |
| P5 | [Durable Objects rules](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/) | Durable state, transactions and careful concurrency blocking |
| P6 | [Workers storage choices](https://developers.cloudflare.com/workers/platform/storage-options/) | DO storage authority and request interleaving around external I/O |
| P7 | [GitHub deployment environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) | Required reviewers, self-review prevention and protection/bypass controls |
| P8 | [GitLab deployment approvals](https://docs.gitlab.com/ci/environments/deployment_approvals/) | Protected-deployment approval requirements distinct from deployment execution |
| P9 | [Argo Rollouts analysis](https://argo-rollouts.readthedocs.io/en/stable/features/analysis/) | Analysis success/failure/inconclusive and strategy-specific promotion behavior |
| P10 | [Effect v4 Workflow API](https://effect.website/docs/v4/api/effect/workflow/Workflow) | Unstable API status and explicit workflow integration boundary |

[P1]: https://developers.cloudflare.com/workflows/build/rules-of-workflows/
[P2]: https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/
[P3]: https://developers.cloudflare.com/workflows/build/events-and-parameters/
[P4]: https://developers.cloudflare.com/workflows/build/concurrency-limits/
[P5]: https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/
[P6]: https://developers.cloudflare.com/workers/platform/storage-options/
[P7]: https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments
[P8]: https://docs.gitlab.com/ci/environments/deployment_approvals/
[P9]: https://argo-rollouts.readthedocs.io/en/stable/features/analysis/
[P10]: https://effect.website/docs/v4/api/effect/workflow/Workflow

## Flight manifest refinement — December 10, 2026

The [flight-manifest plan](2026-12-10-runway-flight-manifests.md) refines the current composition into individual package bundles, owning Worker deployment units and environment-specific binding snapshots. The new inspector is `/manifest.html`. Alchemy is the selected Cloudflare resource executor for this path; the [native secret plan](2026-12-10-runway-cloudflare-secrets.md) keeps values outside artifacts and treats Secrets Store references as mutable slots. Historical digest-covered records and clearance schemas are unchanged. Live manifest publication, executor dispatch and provider qualification remain separate milestones.

## Secure intake refinement — December 10, 2026

The [secure-intake plan](2026-12-10-runway-secret-intake.md) defines provider mint-and-store and protected human capture. A custody receipt is separate from a use grant and a flight-leg binding. The Secrets workspace is `/secrets.html`; it is a synthetic demonstration with real credential entry disabled. The [protected credential intake contract](2026-12-10-runway-protected-credential-intake.md) defines an isolated authenticated human surface and private provider operations without requiring a particular editor or agent host.
