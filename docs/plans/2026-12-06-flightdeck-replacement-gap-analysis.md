# Flightdeck replacement gap analysis

**Decision document · 6 December 2026 · Proposed architecture and acceptance gates**

Flightdeck has a credible foundation for release orchestration. A full replacement for the tools organizations currently depend on requires three durable control loops: **promotion, resource reconciliation, and rollout analysis/recovery**. The largest missing pieces are resource state, provider execution, continuous ownership, and recovery after partial failure. The dashboard should expose those capabilities as they become real.

The right comparison is **Argo CD + Argo Rollouts + Kargo + Atlantis + Terraform/OpenTofu**. These products cover different layers. Replacing the Atlantis workflow is a substantially smaller milestone than replacing Terraform's engine or Argo CD's continuous reconciliation. Existing-engine adapters are migration bridges; native replacement remains the intended destination, qualified resource family by resource family.

The subsequent [deprecation assurance plan](2026-12-06-flightdeck-deprecation-assurance-plan.md) audits main at `d0184d4` and the same draft backend, and expands the Atlantis/Terraform track into 28 qualification gates, security boundaries, migration procedures, and UI/MCP requirements. This earlier comparison retains its original evidence pins.

The later [OpenTofu replacement decision](2026-12-06-flightdeck-opentofu-replacement.md) supersedes the bridge-first milestone sequence in sections 11–12. The primary deliverable is now a Flightdeck-owned, initially OpenTofu-derived Go resource engine. Existing-engine runners are optional migration/reference tools; native development and new-target qualification can proceed directly. The capability gaps and safety obligations below remain relevant.

## 1. Scope, evidence, and readiness

This assessment compares official product documentation with two explicitly separate Flightdeck revisions:

- **Landed design reference:** main commit [`f40d80f`](https://github.com/gmackie/flightdeck/commit/f40d80f74aec9815064888dd2ddab1708b9ee4ba), including the dashboard, preview/rollout simulations, proposals and diagrams in [`docs/prototypes/flightdeck`](../prototypes/flightdeck/README.md).
- **Draft control plane:** [PR #69](https://github.com/gmackie/flightdeck/pull/69), audited at [`08e8c2d`](https://github.com/gmackie/flightdeck/commit/08e8c2d23377120e9fc04f940b1da3bf3d1c995a). Its Effect service, Worker, SQLite Durable Objects, HTTP API and MCP code are not on main at the time of this assessment.

Evidence labels used below: **implemented** means code exists in the pinned draft; **contract** means the code defines an integration boundary whose production implementation is not supplied; **prototype** means browser-local/simulated behavior; **missing** means the audited code does not supply the capability. Implemented does not mean provider-qualified or production-deployed.

The draft's local workerd/SQLite tests exercise persistence, authorization, clearance, replay and operation handling with explicit provider fixtures. They are valuable runtime tests, but do not prove a real deployment, real production metric gate, or real provider failure recovery. This assessment is a source audit and documentation comparison, not a performance benchmark or a live infrastructure qualification. [F15] [F18]

The hosted Flightdeck Site remains owner-only. This document does not activate the draft backend or change infrastructure or Site access.

## 2. What the comparison actually includes

| System | Responsibility we must account for | Flightdeck replacement implication |
| --- | --- | --- |
| Argo CD | Kubernetes desired/live comparison and continuous synchronization, resource health, sync options and application administration. [A1] [A2] | A completed flight must leave an ongoing reconciliation policy and an owned resource inventory. |
| Argo Rollouts | A separate Kubernetes controller for progressive delivery, traffic strategies, analysis and abort/promotion. [A3] [A4] | Traffic control and metric decisions require a controller, beyond sequencing deployment legs. |
| Kargo | Artifact collections move through linked stages; promotion changes desired state while a GitOps agent performs deployment. [A5] | This is the closest comparison to flights and legs. Artifact promotion alone is established functionality. |
| Atlantis | SCM/project workflow around infrastructure plans and applies, requirements, project ordering, workflow customization and locks. [T1] [T2] [T3] | Replacing it requires dependable repository events, exact project selection, reviewed plans, execution and operator workflows. |
| Terraform/OpenTofu | Configuration evaluation, provider behavior, resource graphs, state identity, planning and mutation. [T4] [T5] [T6] | A deploy-command adapter does not replace this engine. Native replacement must cover lifecycle semantics. |
| Flux | Useful additional benchmark for declarative Helm lifecycle and trusted OCI sources. [A6] [A7] | Qualify Helm lifecycle and artifact trust explicitly. |
| HCP Terraform | Hosted capabilities such as health assessments, private-network agents and dynamic credentials. [T7] [T8] [T9] | Include these organization needs, while attributing them to the hosted product rather than the Terraform CLI. |

### Corrections to avoid an unfair comparison

Atlantis now documents saved-plan hashing when its built-in `plan` step is used. A changed plan is refused at apply; workflows consisting solely of custom `run` plan steps do not get that check. Its ordinary PR approval requirement is not inherently bound to the latest plan, although documented review-reset controls mitigate that. Flightdeck's proposed advantage is exact, fresh authorization of the whole operation subject, rather than merely having a plan checksum. [T10] [T3]

Atlantis also documents **experimental** drift detection and remediation APIs. We should compare maturity, authority and workflow semantics, not claim the feature does not exist. It already supports local-module-aware autoplan and project dependency/parallel scheduling. [T11] [T12] [T2]

Argo CD ApplicationSet Progressive Syncs are documented as beta since v3.3. They sequence application groups using health and update limits; that is distinct from Argo Rollouts' traffic management. Argo CD can generate PR applications, so a PR URL is not our differentiator. [A8] [A9]

Argo CD normally uses Helm to render manifests and owns the resulting application lifecycle. That differs from invoking Helm to manage a release. cdk8s synthesizes manifests; AWS CDK normally delegates deployment to CloudFormation. Each integration needs an explicit ownership mode. [A10] [T13] [T14]

## 3. Actual Flightdeck capability matrix

| Capability | Status in audited code | Remaining gap |
| --- | --- | --- |
| Flight DAG and immutable plan revisions | **Implemented:** validation, cycle checks, pinned adapter revisions, required checks and predecessor receipts. [F1] [F2] | This is a stage graph. There is no native resource dependency graph or change planner. |
| Exact clearance | **Implemented:** subject binds source, artifact, config, environment epoch, attempt, predecessor evidence and policy; freshness, distinct reviewers and single consumption. [F3] | Qualify deployed evidence/approval authorities and extend the subject with a concrete resource-change plan and state preconditions. |
| HTTP and MCP authority parity | **Implemented:** Effect service shared by HTTP and 11 MCP tools. Clients do not supply trusted actor/time/receipt bodies. [F5] [F11] [F12] | Inventory, diff, preview, recovery, streaming logs and long-running agent operations are absent. |
| Durable command/operation mechanics | **Implemented/contract:** transactional state, idempotency, event outbox, durable claim before first POST, GET readback for later observation. [F4] [F6] | Provider effects depend on a qualified executor. A durable intent is not an exactly-once provider guarantee. |
| Target locks | **Implemented:** logical environment locks within a workspace coordinator. [F4] [F7] | Global canonical physical ownership across workspaces, aliases and external writers is delegated to the executor. |
| Automatic advancement | **Missing:** `auto` removes manual quorum; clearance and dispatch remain explicit. [F5] [F12] | Durable ready-leg admission, fresh machine authorization, fairness, retries and cancellation policy. |
| Resource inventory/state/engine | **Missing.** The store tracks flight state, not infrastructure state. [F4] | Identity, schemas, diff, graph, refresh, import, moves, replacement, deletion, outputs and state migration. |
| Native deployment adapters | **Contract:** pinned adapter allowlist and private executor protocol. [F8] [F9] | No supplied Cloudflare, Kubernetes, Helm, Terraform, Vercel, Alchemy, CDK or cdk8s executor. |
| Artifact identity | **Implemented/contract:** digest and build/source provenance references. [F1] [F3] | Blob existence and digest verification, registry, signatures, provenance policy, retention and artifact GC. |
| Component builds/monorepos | **Limited implementation:** one source repository candidate and one artifact-producing build leg. [F1] [F2] | Native component DAG, multi-repository input sets, incremental build selection/cache and runner fleet. An external composition manifest is possible but not supplied. |
| Full-system previews | **Prototype/missing.** Preview is a leg kind and target. [F1] [F19] | Provisioning, binding graph, data sanitization, side-effect isolation, credentials, leases and observed teardown. |
| Progressive delivery and metric gates | **Prototype/missing.** Deploy and observation legs are separate. [F3] [F19] | Real traffic readback, telemetry queries, cohort analysis, continuous health decisions and recovery controller. |
| Partial-failure recovery | **Missing:** applied/unknown effects retain the fence; generic retry is restricted. [F3] [F4] [F9] | Separately authorized compensation or forward repair and observed release of ownership. |
| Cancellation | **Implemented/contract:** prevents unclaimed work and keeps observing active operations. [F3] [F6] | No generic executor cancel RPC; provider-specific stop/drain/compensation must be qualified. |
| Identity and policy | **Implemented:** Nathan sessions and separate Gatekeeper authorization. [F10] | Policy maps to one workspace resource, not independent prod/preview, service, namespace or resource-class boundaries. Provider credential brokerage is missing. |
| ADLC acceptance | **Contract:** pinned specification reference. [F1] [F18] | A canonical resolver must establish that the referenced specification is accepted and still valid for this operation. |
| Events and diagnostics | **Implemented:** run-sequence replay and optional HTTP outbox sink. **Prototype:** rich dashboard. [F4] [F6] [F13] | Authenticated push subscriptions, reconnect watermarks, retention, provider logs, correlation and indexed fleet queries. |
| Customer install and operations | **Missing:** Wrangler currently configures two DO classes and service bindings. [F14] | Assisted install, credential preflight, upgrades, backups, restore, quotas, cost controls and recovery independent of Flightdeck's healthy UI. |

## 4. Four different objects, three different control loops

The word “plan” must not collapse several distinct objects into one. These are proposed domain types; the draft does not yet implement all four.

| Object | Meaning | Validity boundary |
| --- | --- | --- |
| `FlightPlanDefinition` | Pipeline topology, legs, policies and required evidence. | Immutable revision; changes create a new revision. |
| `ReleaseManifest` | Built system: component digests, source inputs, build recipes, schemas and migration packages. | Immutable content identity; promote the same composition where compatible. |
| `ResourceChangePlan` | Exact target-specific diff and operation graph against observed resource state. | Binds target/account, config, release, engine/provider versions, state lineage/serial and observation preconditions. |
| `HealthObservation` | Runtime measurements for a specific candidate/control population and time window. | Expires; binds deployment IDs, attempt, environment epoch, query version and coverage. |

**Build once and promote the release; plan infrastructure separately for staging, EU and NA.** A saved Terraform plan contains decisions and inputs for an execution context. It may also contain sensitive values. A staging plan is not a portable production deployment artifact. [T15] [T16]

Two additional graphs are needed alongside the flight DAG: the **component build graph** determines what must be rebuilt/tested; the **resource graph** determines safe creation, readiness, replacement and deletion ordering. A single successful build can output a system manifest containing many components; making that manifest first-class avoids treating a full system as an opaque blob.

```mermaid
flowchart TD
  Inputs["Source and accepted specification"] --> Promotion["Flight controller"]
  Promotion --> Clearance["Clearance and change plan"]
  Clearance --> Desired["Authorized desired revision"]
  Desired --> Reconcile["Resource reconciler"]
  Reconcile --> Live["Observed resources"]
  Live --> Reconcile
  Live --> Analysis["Rollout analysis"]
  Analysis --> Promotion
  Analysis --> Recovery["Recovery decision"]
  Recovery --> Desired
```

The flight controller decides whether a release may advance. The resource reconciler keeps resources aligned after the flight ends. The rollout controller observes candidate behavior and changes traffic or requests recovery. Operation polling only answers whether one operation finished; it does not implement either of the latter loops.

A recovery decision must update or fence the authorized desired revision. Otherwise a still-active reconciler can promptly redeploy the failed candidate. Argo CD itself documents restrictions on rollback with automated sync; Flightdeck needs a deliberate, cross-controller recovery protocol. [A1]

## 5. Priority gap register

**P0** blocks qualification for mutating production. **P1** establishes a credible replacement for a defined workflow/resource family. **P2** expands full-system, fleet and ecosystem coverage; it does not mean those requirements are optional.

| ID | Priority | Missing capability | Acceptance boundary |
| --- | --- | --- | --- |
| FD-G01 | P0 | Canonical ownership and enforced fencing | Two workspaces aliasing one physical target cannot independently mutate it. External-owner conflicts are detected or explicitly excluded by policy. |
| FD-G02 | P0 | Qualified executor, artifact integrity and runner isolation | Verify actual artifact bytes/digests and trusted execution inputs before mutation; survive lost responses and restart without blind duplicate effects or cross-tenant credential access. |
| FD-G03 | P0 | State authority and exact change-plan admission | Changed plan/config/provider/state invalidates approval; final admission closes the state-check/apply race within declared provider capabilities. |
| FD-G04 | P0 | Partial-apply recovery | Every effectful failure has an observed forward-repair, compensation or explicit escalation path with preserved resource identities. |
| FD-G05 | P0 | Fair scheduling and event delivery | Twenty unresolved operations cannot starve an independent twenty-first or block audit events. |
| FD-G06 | P1 | SCM and project orchestration | Signed/replayable events select affected projects and dependencies, supersede stale candidates and bind results to exact revisions. |
| FD-G07 | P1 | Native resource lifecycle and drift | Observe, diff, apply, refresh, import, move, replace, prune and protect supported resources; continue observing after flight completion. |
| FD-G08 | P1 | Rollout/metric authority | Real candidate/control traffic and fresh measurements determine advance, hold, abort and verified recovery. |
| FD-G09 | P1 | Small full-system preview vertical slice | A real multi-service preview has isolated data/bindings/side effects and proven teardown. Prove this alongside the first replacement slice. |
| FD-G10 | P1 | Tenant policy and operational recovery | Narrow credentials, object policy, protected audit, backup/restore and independent emergency access work for the supported slice. |
| FD-G11 | P2 | Composition, registry and build fleet | Reproducible component inputs, immutable manifests, expanded provenance policies, retention and complete cache keys across monorepos/multiple repos. Minimal artifact integrity is already a P0 gate. |
| FD-G12 | P2 | Fleet UI, event gateway and install ecosystem | Cursor-based diagnostics, subscriptions, quotas, onboarding and capability-qualified provider expansion. |

### 5.1 Ownership is stronger than a logical lock

The current coordinator is selected by workspace ID, and its lock key is `(workspace, environment_id)`. Environment observations contain an ID and epoch, without canonical provider/account/physical identity. Different workspaces or aliases can therefore hold independent logical locks for the same physical target unless the executor joins them into one authority. The contract requires this, but its implementation is absent. This is a qualification gap, not evidence of a deployed exploit. [F1] [F4] [F7] [F9]

Introduce canonical identities such as provider/account/resource kind/physical ID, with explicit handling for resources whose ID is allocated during creation. Maintain ownership generations and delegation records. Kubernetes needs field ownership as well as object identity; a namespace alone does not establish exclusive control.

Record the mutation scope: an entire resource, selected Kubernetes fields, a Terraform state cell, a Helm release, a CloudFormation stack or a traffic route. Read-only consumers of a shared dependency need no ownership transfer. Restore procedures must reconcile with surviving runners, credentials and provider state; incrementing a generation restored from an old backup cannot establish that it is newer than all surviving authority.

A DO fence token cannot stop an unrelated Terraform process, Argo controller or human with independent credentials. Enforce ownership at the actual mutation boundary using scoped credentials, provider conditional writes or a trusted executor that refuses stale authority. Where provider APIs lack these mechanisms, publish the weaker guarantee, require exclusive-writer operational controls and block automatic recovery that depends on stronger semantics.

State is checked again under the state/target authority immediately before dispatch. A preflight check followed by an unrestricted asynchronous apply leaves a race. Provider read versions and CAS are useful where available; a global atomic transaction across heterogeneous cloud APIs is not a realistic promise. Already-issued writes may remain uncertain even after credential revocation. Preserve the hold until readback or provider-specific resolution establishes what happened.

An unchanged state serial does not establish unchanged infrastructure: an administrator can mutate a resource without updating engine state. Bind observation freshness and remote preconditions as well as state identity. A compatibility runner must preserve its engine/backend lock and stale-plan checks, then consume the approved saved plan without silently generating another.

### 5.2 Resource state and planning are a separate subsystem

Terraform maps logical resource instances to physical objects, computes a dependency graph and relies on provider-specific planning behavior. A native engine needs equivalent outcomes, including unknown/computed values, defaults, replacement reasons, create-before-destroy ordering, schema upgrades, imports and moved identities. Terraform provider protocol compatibility is a separate engineering project from using a provider SDK. [T4] [T5] [T6] [T17]

Proposed durable records include `ResourceIdentity`, `OwnershipGeneration`, `StateLineage`, `StateSnapshot`, `ResourceObservation`, `ResourceChangePlan`, `OperationJournal` and `RecoveryPlan`. Separate desired configuration, last accepted state, current observation and provider response. Expose differences without leaking sensitive state into logs or mobile summaries.

Engine state can also contain provider bookkeeping, schema versions, sensitive/write-only values and partial outcomes that discovery cannot reconstruct. A resource inventory is therefore insufficient as a state backup. Define encryption key custody, schema migration and state recovery as part of each engine/adapter contract.

Use a state-authority DO for the current pointer, lineage, serial and lock generation; use encrypted immutable R2 objects for larger snapshots and plans. Upload and verify the blob first, then commit its pointer transactionally in the authority. An unreferenced blob can be collected. Do not claim a cross-R2/DO atomic transaction.

```mermaid
sequenceDiagram
  participant Runner
  participant Authority as State authority
  participant Store as Encrypted object store
  participant Provider
  Runner->>Authority: Admit exact plan and reserve generation
  Authority-->>Runner: Scoped claim and state preconditions
  Runner->>Provider: Execute qualified operation
  Provider-->>Runner: Result or uncertain outcome
  Runner->>Provider: Read back physical resources
  Runner->>Store: Persist verified immutable snapshot
  Store-->>Runner: Snapshot reference
  Runner->>Authority: Commit journal and snapshot pointer with CAS
  Authority-->>Runner: Committed or retained recovery hold
```

The production implementation must journal each resource operation and its durable provider identifiers; the diagram compresses those repeated steps. The current draft journals leg intents, not individual resource operations. If the provider changes but snapshot storage fails, the operation remains effectful/uncertain and is reconciled. Never acknowledge success merely because a process exited zero.

A qualified Terraform HTTP-backend compatibility endpoint is possible, including lock/unlock and lock-ID checks. R2 storage by itself is not such a backend. For the first Atlantis migration, retaining the existing backend avoids simultaneously changing orchestration, state authority and engine. [T18]

### 5.3 Recovery must finish the job

The current runtime releases locks for success or a failed operation with no effects. It accepts continuing receipt updates only while running/unknown, and generic retry requires a no-effect failure. A failed operation with applied effects remains fenced without an exposed recovery command. That conservative stop is useful, but production needs a way forward. [F3] [F4] [F9]

Recovery should bind the original operation, affected resource observations, current ownership generation, known-good release, schema/data compatibility and chosen strategy. Distinguish traffic restoration, code restoration, resource compensation and data recovery. These are not interchangeable. Terraform itself preserves partial progress rather than automatically rolling a failed apply back. [T16]

Preserve the original failure receipt. Recovery creates a new authorized operation and evidence chain. Its adapter must explain how physical effects are rediscovered when a provider does not support idempotency keys or lookup by operation ID, and when operator investigation is required. A run-level identifier cannot recover resources the provider cannot locate from it.

For a failed regional rollout, first stop expansion and observe the candidate. Restore traffic only if the baseline remains compatible with current schema and data. A migration with irreversible writes may require a forward fix. Retain the baseline until the observation period ends, and record residual resources, pending drains and degraded dependencies. Never mark rollback complete from a dispatched command alone.

### 5.4 Scheduling and history need hardening

The current SQL operation query repeatedly selects the first 20 pending/running/unknown rows ordered by insertion. The drain loop processes them sequentially, then processes the event outbox. Twenty long-lived unresolved operations can prevent later ones entering the batch; slow readback also delays events. Pending dispatch authorization has a short validity window and can expire in that queue. [F4] [F6] [F8]

Add fair ready queues, next-poll times, per-provider/account budgets, independent event delivery, retry backoff and fresh authorization near actual dispatch. An `auto` clearance policy still needs a controller to gather current evidence, grant under machine identity and dispatch; zero manual reviewers is not an automatic scheduler. [F5] [F12]

The run JSON currently embeds events, and retained command responses copy the growing run. Separate compact aggregates from append-only events and bounded idempotency results. Add archival, retention and lightweight projections. This is a code-derived growth concern, not a measured performance result. [F4]

## 6. Provider support must declare who owns what

The registry key should be **adapter revision + provider + resource type + operation**, with declared and tested guarantees for observation, idempotency, conditional mutation, import, deletion, traffic control and recovery. “Supports Kubernetes” is too broad to approve a production operation.

| Deployment path | Initial bridge | Native destination and ownership rule |
| --- | --- | --- |
| Terraform/OpenTofu | Pinned isolated engine; immutable saved plan; existing backend. | Adopt selected resource families after no-op comparison and explicit ownership transfer. Do not retain a second active writer. |
| Kubernetes YAML/Kustomize | Render pinned inputs; delegated Argo/Flux mode may observe and request sync. | Flightdeck reconciler with API discovery, diff normalization, field ownership, health, dependency readiness, prune/finalizers and watches. |
| cdk8s | Execute a pinned synth environment and store immutable manifests. [T13] | Feed the Kubernetes resource engine; qualify generated names and branch binding overrides. cdk8s itself is a compiler path. |
| Helm | Choose render-and-adopt or actual Helm release execution. [A10] [A6] | Preserve the declared owner; qualify CRDs, hook side effects, upgrades, release history, deletion and rollback semantics. |
| AWS CDK | Preserve cloud assembly/assets and the CloudFormation stack owner. [T14] | Native adoption is separate and explicit; never mutate stack-owned resources concurrently. |
| Wrangler/Cloudflare | Qualified version/config/resource operations with readback. | Native Worker, route, binding, D1, R2, DO, queue and workflow lifecycle families, each with its own capabilities. |
| Alchemy | Qualify pinned SDK execution and its state/lifecycle contract. | Decide whether it compiles intent or remains a temporary state owner; do not assume every SDK deploy is stateless. |
| Vercel | Qualified project/deployment/environment/alias bridge. | Model immutable deployment versus production traffic alias separately; declare unsupported resource/rollback behavior. |
| Other clouds or on-premises | Customer-network executor with outbound authenticated work acquisition. | Expand resource-specific support without weakening the common evidence and ownership contracts. |

Before native adoption: inventory and back up existing authority; shadow plan; prove physical IDs and no-op equivalence; freeze the old writer; transfer ownership/credentials; perform a small safe mutation; verify drift and recovery. Retiring an engine is an explicit milestone for the supported resource subset, not an implication of adding its logo to a provider menu.

## 7. Progressive delivery: what a real pass/fail decision needs

Argo Rollouts already models analysis outcomes, including inconclusive runs that pause progression. The differentiator must be reliable system-wide evidence across our supported deployment paths and Verify/Dataflare integration. [A4]

Proposed `RolloutPolicy` includes the release composition, candidate and baseline deployment selectors, traffic mechanism, step limits, warm-up, minimum exposure, sampling requirements, latency/error/business metrics, stop thresholds, analysis deadline and recovery policy. Metric-query versions and evidence provenance belong in clearance.

For each step, show **requested traffic**, **observed traffic**, **resource readiness**, **Verify results**, **runtime health**, and **clearance** separately. A successful apply does not prove traffic reached the candidate; a healthy resource does not prove business transactions work; insufficient data does not prove success.

Each loop needs independent suspension, freshness and retry state. An incident pin or recovery generation takes precedence over a queued promotion. Reconciliation must recognize legitimate controller-managed fields, and asynchronous consumers need explicit ownership/drain rules during exposure changes. A past successful health receipt cannot authorize unlimited later traffic expansion.

The analyzer needs explicit behavior for missing series, NaN, late data, stale timestamps, low traffic, label/cardinality mismatches, contradictory metrics and provider/query failure. Evaluate candidate/control on comparable populations and windows. Select a documented statistical method where appropriate; do not silently present arbitrary thresholds as statistical confidence. Every policy needs a timeout outcome and a record of why it advanced or held.

For blue/green, provision the candidate without production traffic, validate dependencies and schema compatibility, run Verify, request and observe the traffic switch, drain the old population and continue observation. For a canary, preserve attribution through service-to-service calls. Independently splitting each service can produce unintended mixed-version systems; use supported cohort routing/version pinning or verify the mixed-version compatibility explicitly.

Regional recovery is scoped. A failing NA rollout should not silently revert a healthy EU deployment or shared data schema. The recovery plan must state which shared dependencies constrain that decision. Flagship can be a traffic/cohort adapter where qualified; Dataflare supplies observations; Flightdeck owns the policy decision and its audit.

## 8. Full-system previews: platform constraints and product work

The earlier “D1 branching, cross-Worker previews, DO snapshots” list is incomplete. Current official documentation changes the framing:

- D1 Time Travel restores the database in place; branching/cloning is still described as future functionality. [C1]
- Worker Preview service bindings target deployed Workers, not another Worker's Preview. Same-Worker DO namespaces can be isolated automatically with supported configuration. Workflows bind deployed instances; Preview queue consumption and scheduled cron invocation have limitations. [C2]
- SQLite DO point-in-time recovery restores an object's storage on restart. It is not a documented fleet/namespace clone or process-memory snapshot. [C3]
- Worker version deployment does not version all associated database/object-store writes. Code rollback requires a separate data-compatibility decision. [C4]

These facts require a **capability-aware environment compiler**, not a single “fork” API. Use real per-branch Workers and resources where native Preview semantics are insufficient; reject production bindings by default. Allocate distinct data and message destinations, validate the reachable dependency graph, and show which dependencies remain shared. Recheck platform behavior against the selected Wrangler/API versions during installation.

### Data materialization contract

Treat prod-shaped data as a versioned product with provenance and a declared fidelity profile. A dataset manifest should contain source scope, extraction watermark, schema versions, sanitizer version, sampling recipe, referential-integrity report, object rewrite map, approved retention and validation results. Raw exports must stay inside the protected source-processing boundary.

Preserve useful distributions and relational links with deterministic transformations whose keys remain outside the preview. Remove credentials and real notification endpoints; rewrite object attachments and signed URLs. Detect residual sensitive values before publishing a sanitized artifact. If an export cannot be transformed safely or consistently, use a generated corpus that preserves the required structure and explicitly label its limitations.

D1 export/sanitize/import, Postgres snapshots or provider branches, Turso copies/branches, and R2/S3 object materialization need separate adapters and validation. A branch can isolate writes while still containing sensitive production data; isolation and sanitization are separate requirements. Do not infer vendor support from a common interface.

For DOs, build application-supported export/import with an object inventory, logical identity remapping, alarm handling and declared consistency. Independent bookmarks across stores do not form an atomic system snapshot. A system dataset needs a consistent cut using application coordination, event-watermark replay, or documented bounded inconsistency accepted by the test. Provide data lineage rather than claiming perfect production equivalence.

### Reference preview to prove early

Use a thin candidate-hub system: web/API Worker, scheduling Worker, one availability DO class, a D1 database, R2 attachments, a queue consumer and a controlled outbound-provider gateway. Its Verify scenarios should exercise multi-role availability, concurrent bookings, cancellation/retry, queue replay, schema change and provider failure. Atlas supplies catalog/dependency context; Confluence/calendar/email integrations use sandbox accounts or protocol-faithful controlled endpoints with captured outbound effects.

This is a real composed environment with real application logic and state. Deterministic doubles remain useful for failure injection and external boundaries; the claim should be explicit fidelity, not that all mocks disappear. Test forks must never send real candidate messages or write production calendars.

Create preview generations and leases. On close/expiry: fence new work, stop schedules/consumers, drain or quarantine messages, revoke credentials, delete eligible resources in dependency order, retain evidence and verify residual inventory. Closing then reopening a PR must not let an old teardown delete the new generation. Cost caps and retained-data rules are part of lifecycle semantics.

## 9. Proposed Cloudflare-native services and language boundaries

These are modules and deployment boundaries to qualify; they need not start as twelve separately operated services. Keep authority in small durable aggregates and heavy computation outside the DO hot path.

| Module | Suggested runtime | Main responsibility |
| --- | --- | --- |
| API, MCP and policy composition | Effect/TypeScript on Workers | Shared schemas, validated commands, identity, clearance and integration boundaries. |
| Flight controller | Effect with Flight DOs | Ready-leg admission, durable command state, cancellation and progression. |
| Environment/resource authority | SQLite DOs partitioned by canonical scope | Ownership generations, state pointer/serial, admission, leases and recovery holds. |
| Planner/compiler | Rust process; optional WASM for bounded pure functions | Typed ResourceIR, normalization, dependency graph, deterministic diff/hashing and import mapping. |
| Provider executor | Go in isolated containers/customer agents | SDK/CLI execution, Kubernetes/Helm/engine bridges, network access, polling and durable operation references. |
| Resource reconciler | Go controllers with Effect/DO authority | Watches/polling, inventory, drift and policy-driven convergence. |
| Artifact/state store | Worker APIs, encrypted R2, indexed metadata | Immutable bytes, provenance, plans, snapshots, logs, retention and GC. |
| Rollout analyzer | Effect policy plus provider/query adapters | Dataflare evidence, cohort windows, traffic readback and recovery decisions. |
| Preview/data factory | Effect orchestration; Go/Rust jobs | Dependency allocation, export/transform/import, safe bindings, leases and teardown. |
| Events and fleet projection | Outbox, Queues, projection storage, gateway Worker/DO | Replayable events, indexed views, authenticated live subscriptions and notifications. |
| Credential broker | Worker/DO with deployment-specific key custody | Short-lived scopes, workload identities, tenant boundaries, rotation and audit. |
| Installer and qualification runner | Worker wizard plus pinned CLI/job | Discovery, capability/permission checks, bootstrap, upgrades and conformance runs. |

```mermaid
flowchart TD
  Clients["Mobile, tablet, web and MCP"] --> API["Effect API and policy composition"]
  API --> Flight["Flight DOs"]
  Flight --> Authority["Environment and state authorities"]
  Flight --> Planner["Rust planner"]
  Planner --> Authority
  Authority --> Executor["Isolated Go executors"]
  Executor --> Targets["Cloudflare, clusters and other providers"]
  Targets --> Observe["Resource and rollout observers"]
  Observe --> Authority
  Observe --> Evidence["Verify and Dataflare evidence"]
  Evidence --> Flight
  Flight --> Events["Outbox and realtime projections"]
  Events --> Clients
```

Effect should own typed application boundaries and deterministic policy composition. It does not replace durable transaction boundaries or solve distributed exactly-once execution. Rust is useful for a deterministic planner, but a Rust planner does not automatically inherit Terraform semantics. Go is a practical fit for provider SDKs, Kubernetes clients and process-based bridges. Start with versioned contracts and independently replaceable implementations; avoid adding languages where a narrow TypeScript adapter is sufficient.

Plan-time execution is untrusted too: providers, data sources, synth programs, plugins and hooks can execute code. Use ephemeral isolated runners, restricted egress, separate plan/apply credentials, trusted binary/artifact provenance, redacted output and protected state. Current Atlantis security guidance makes this threat model explicit. [T19]

D1 can hold queryable projections/catalog metadata; R2 can hold immutable artifacts and logs; Queues can distribute work/events; Workflows can orchestrate suitable long jobs. These are proposed allocations, not resources already provisioned by the draft. DO partitions must respect platform limits and avoid placing an organization's entire fleet history in one object. [F14] [C5]

### Boundaries within the ecosystem

Source owns source/review context; Verify owns correctness evidence; Atlas owns catalog/dependency metadata; Nathan owns identity and people/groups; Gatekeeper owns runtime authorization; OpenApproval owns approval records/policy; Dataflare owns telemetry; accepted ADLC/Kanbanger specification state comes from its canonical authority. Flightdeck owns release manifests, environments, change admission, execution and rollout decisions. Confluence is a knowledge/context provider, not an executable approval authority unless deliberately integrated through policy.

For agents, MCP uses the same commands and policy as the UI. Add inventory/diff/diagnostic reads first; mutating tools return durable operation IDs and exact pending-clearance subjects. Bind delegated machine actions to intent, scope and expiry. Tool-provided prose, CI logs and repository text cannot confer permission or fabricate evidence. Cancellation, resumption and observation must survive an agent conversation ending.

Separate an agent's application access from scenario administration, evaluator authority, raw-data extraction and deployment credentials. A repository change cannot redefine the trusted policy or verifier that approves that same change. Policy versions and provider allowlists come from separately governed authorities, even when lower-trust repositories can propose updates.

## 10. UI and operations gaps

The mobile home should continue emphasizing action. Each alert needs the affected system/environment, exact release, reason, evidence freshness, available safe action and deep links. “Failed” is insufficient when the correct action differs between no-effect retry, uncertain provider readback, health hold and effectful recovery.

Web/tablet diagnostics need six concrete views:

1. **Desired versus live resources:** diff, owner, drift age, last observation, ignored fields and deletion protection.
2. **Change-plan review:** create/update/replace/delete counts, dependency graph, irreversible effects, state serial and approval invalidation reason.
3. **Rollout evidence:** desired/observed traffic, candidate/control selectors, metric windows, sample coverage, Verify receipt and Dataflare query links.
4. **Preview lineage:** service/binding graph, dataset version/fidelity, side-effect capture, lease/expiry and residual resources.
5. **Recovery:** failed operation, retained baseline, compatibility constraints, repair plan and observed restoration.
6. **Platform health:** queue age, stalled claims, provider throttling, outbox lag, stale observations, runner credentials and capacity.

The live draft polls every five seconds and exposes bounded lists of recent runs/plans without public pagination. The richer dashboard is a separate simulated reference. Add cursor pagination, indexed filters and a snapshot-plus-watermark event protocol. On reconnect, resume from a durable sequence or request a fresh snapshot if retention has expired. Deduplicate/out-of-order events and invalidate unauthorized subscriptions. Animate activity from actual state transitions; mark stale feeds clearly. [F11] [F12] [F13]

## 11. Replacement milestones and evidence gates

| Milestone | Deliverable | What we can honestly claim afterward |
| --- | --- | --- |
| 0. Harden the control core | Canonical ownership, recovery completion, fair pumps, bounded history and state/dispatch admission. | A qualified control foundation for a narrow real executor. |
| 1. Replace Atlantis for one project | SCM event → isolated plan → immutable change plan → exact clearance → same-plan apply → observed receipt; keep the existing engine/backend. | Atlantis workflow replacement for that project and supported policies. |
| 2. Prove the product thesis in parallel | Small native Cloudflare resource family plus the real composed candidate-hub preview, data materialization, Verify and cleanup. | Native lifecycle and full-system preview support for the explicit subset. |
| 3. Production progressive delivery | Real traffic/readback, Dataflare analysis, regional holds and measured recovery with data compatibility. | Replacement for the qualified rollout/analysis workflow. |
| 4. Continuous Kubernetes/Helm ownership | cdk8s input, render/release ownership modes, diff, watches, health, prune, import and recovery. | Argo/Helm replacement for declared application/resource classes. |
| 5. Organization and provider expansion | Fleet policy, private agents, installer/upgrades/DR, multirepo builds, Vercel/Alchemy/CDK and other adapters. | Broader full-platform replacement, published as a tested capability matrix. |

Run milestones 1 and 2 with shared authority contracts. Waiting for a universal Terraform-compatible engine before proving previews would delay the distinctive product value; shipping a pipeline wrapper alone would leave it unproven. There is no defensible global “percent complete” based on screens or adapter counts.

### Required conformance scenarios

| Scenario | Pass condition |
| --- | --- |
| Source, config, provider, policy, plan bytes or state changes after approval | Old clearance rejected; a new exact plan and any required approval are obtained. |
| Remote drift without a state-serial change | Fresh observation produces an explicit admission decision; unchanged engine state cannot silently validate stale clearance. |
| Two logical targets resolve to one physical target | One authorized mutator; conflict is visible, including across workspaces. |
| Lease expires while old runner is delayed | Stale runner cannot gain new authority; already-issued uncertain writes are read back and resolved before handoff. |
| Crash before/after provider effect or response loss | Durable outcome remains recoverable; no blind duplicate create/apply. |
| Partial apply and state-upload failure | Created resource IDs survive; residual/unknown effects stay visible; authorized recovery converges from reality. |
| Out-of-band change after completed flight | Drift is detected; observe/propose/repair policy is obeyed. |
| Import, rename, provider-schema migration and ownership transfer | Existing identities survive; unsupported migration fails safely; no unintended recreate or competing writer. |
| Deletion with retained database, hook or blocked finalizer | Inventory reports residuals; protection is honored; cleanup is not falsely marked complete. |
| Twenty permanently slow operations | Independent later work and event delivery continue within declared tested bounds. |
| Missing, stale, NaN or low-coverage metrics | No false auto-pass; hold/failure follows explicit policy. |
| Stale resource readiness | Old generation's health cannot validate a new desired revision. |
| Recovery while auto-reconciliation is enabled | Failed candidate is not reinstalled; restored traffic and resource state are observed. |
| Stale telemetry, an incident pin and another queued candidate | Expansion stops; the pin survives reconciliation; recovery gets a fresh observation window. |
| Preview close/reopen race | Old lease/teardown cannot delete the newer generation. |
| Sanitized data with linked objects | Expected joins/distributions survive; prohibited data and production endpoints are absent from preview and logs. |
| Agent submits fabricated actor/evidence or replays clearance | Server-derived authority and exact evidence checks reject it; legitimate resumed observation still works. |
| Backup restored with pending operations | Ownership generations and pending outcomes reconcile; restored control state cannot replay stale writes. |
| Fleet pagination/reconnect under revoked access | No silently omitted later pages, duplicate actions, lost authorized state or unauthorized subscription delivery. |
| Customer install/upgrade/uninstall | Scope preflight, migrations, protected resources, residual cleanup and recovery drills pass for the selected account. |

Each supported adapter needs deterministic fault tests **and** disposable real-account acceptance tests. Set SLOs only after defining representative project/resource counts, slow-provider cases and workload distributions. Record measurements and limitations; do not substitute a fast fixture test for a fleet-scale claim.

## 12. Recommended next implementation slice

Build a **single real Cloudflare flight** with two Workers, a small D1 dataset, one DO-backed function and a controlled queue/outbound boundary. Run it through plan, clearance, deploy, Verify, metric observation and teardown. Inject a lost deployment response and an effectful failure; require recovery without editing database rows. In parallel, use the same contracts to replace Atlantis for one low-risk project with a pinned Terraform/OpenTofu bridge.

That pairing tests both halves of the strategy: migration from established infrastructure tooling and the full-system preview experience we want agents and people to use. Expand only after the ownership, evidence and recovery contracts hold under real failure.

## References

Official documentation was checked on 6 December 2026. Links to mutable documentation describe that research snapshot; install-time capability checks must use the selected product versions. Code references are immutable to the audited draft. Recommendations and proposed acceptance gates are design conclusions, not claims that competitors or Flightdeck already implement them.

[A1]: https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/ "Argo CD automated sync"
[A2]: https://argo-cd.readthedocs.io/en/stable/user-guide/sync-options/ "Argo CD sync options"
[A3]: https://argoproj.github.io/argo-rollouts/ "Argo Rollouts"
[A4]: https://argoproj.github.io/argo-rollouts/features/analysis/ "Argo Rollouts analysis"
[A5]: https://docs.kargo.io/user-guide/core-concepts "Kargo core concepts"
[A6]: https://fluxcd.io/flux/components/helm/helmreleases/ "Flux HelmRelease"
[A7]: https://fluxcd.io/flux/components/source/ocirepositories/ "Flux OCI sources"
[A8]: https://argo-cd.readthedocs.io/en/stable/operator-manual/applicationset/Progressive-Syncs/ "Argo CD Progressive Syncs"
[A9]: https://argo-cd.readthedocs.io/en/stable/operator-manual/applicationset/Generators-Pull-Request/ "Argo CD PR generator"
[A10]: https://argo-cd.readthedocs.io/en/stable/user-guide/helm/ "Argo CD Helm semantics"
[T1]: https://www.runatlantis.io/docs/locking "Atlantis locking"
[T2]: https://www.runatlantis.io/docs/repo-level-atlantis-yaml "Atlantis project configuration"
[T3]: https://www.runatlantis.io/docs/command-requirements "Atlantis command requirements"
[T4]: https://developer.hashicorp.com/terraform/language/state "Terraform state"
[T5]: https://developer.hashicorp.com/terraform/internals/graph "Terraform graph"
[T6]: https://developer.hashicorp.com/terraform/plugin/framework/resources/plan-modification "Terraform provider planning"
[T7]: https://developer.hashicorp.com/terraform/cloud-docs/workspaces/health "HCP Terraform health"
[T8]: https://developer.hashicorp.com/terraform/cloud-docs/agents "HCP Terraform agents"
[T9]: https://developer.hashicorp.com/terraform/cloud-docs/dynamic-provider-credentials "HCP Terraform dynamic credentials"
[T10]: https://www.runatlantis.io/docs/custom-workflows.html#plan-file-integrity "Atlantis plan integrity"
[T11]: https://www.runatlantis.io/docs/api-endpoints.html#drift-detection-and-remediation-experimental "Atlantis experimental drift APIs"
[T12]: https://www.runatlantis.io/docs/autoplanning.html "Atlantis autoplan"
[T13]: https://cdk8s.io/docs/latest/cli/synth/ "cdk8s synth"
[T14]: https://docs.aws.amazon.com/cdk/v2/guide/deploy.html "AWS CDK deployment"
[T15]: https://developer.hashicorp.com/terraform/cli/commands/plan "Terraform plan"
[T16]: https://developer.hashicorp.com/terraform/cli/commands/apply "Terraform apply and partial failure"
[T17]: https://developer.hashicorp.com/terraform/plugin/terraform-plugin-protocol "Terraform plugin protocol"
[T18]: https://developer.hashicorp.com/terraform/language/backend/http "Terraform HTTP backend"
[T19]: https://www.runatlantis.io/docs/security.html "Atlantis execution security"
[C1]: https://developers.cloudflare.com/d1/reference/time-travel/ "D1 Time Travel"
[C2]: https://developers.cloudflare.com/workers/previews/resources/ "Workers Preview resource isolation"
[C3]: https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/ "DO SQLite point-in-time recovery"
[C4]: https://developers.cloudflare.com/workers/versions-and-deployments/gradual-deployments/ "Worker gradual deployment constraints"
[C5]: https://developers.cloudflare.com/durable-objects/platform/limits/ "DO platform limits"
[F1]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/packages/delivery/src/types.ts "Draft domain types"
[F2]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/packages/delivery/src/plan.ts "Draft plan validation"
[F3]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/packages/delivery/src/runtime.ts "Draft runtime and clearance"
[F4]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/packages/delivery/src/store.ts "Draft state, locks and outbox"
[F5]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/packages/delivery/src/service.ts "Draft command service"
[F6]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/src/objects.ts "Draft coordinator and pump"
[F7]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/src/client.ts "Draft DO routing"
[F8]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/src/providers.ts "Draft provider bridge"
[F9]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/docs/executor-contract.md "Draft executor contract"
[F10]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/src/auth.ts "Draft authentication and policy"
[F11]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/src/http-api.ts "Draft HTTP API"
[F12]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/src/mcp.ts "Draft MCP"
[F13]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/public/app.js "Draft live UI"
[F14]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/wrangler.jsonc "Draft provisioned resources"
[F15]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/test/worker.integration.ts "Runtime integration fixtures"
[F18]: https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/README.md "Draft bounds and activation gates"
[F19]: https://github.com/gmackie/flightdeck/tree/f40d80f74aec9815064888dd2ddab1708b9ee4ba/docs/prototypes/flightdeck "Landed prototype"
