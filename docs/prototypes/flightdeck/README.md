# Runway — charcoal cockpit, flight plans and deployments

An interactive product prototype spanning immutable source revisions, target builds, artifact provenance, full-system previews, safe production-shaped data, verification and progressive delivery. All repositories, builds, artifacts, accounts, resources, infrastructure operations and telemetry are synthetic. No source host, build runner or deployment account is connected.

## Run the exported prototype

From the repository root:

```sh
cd docs/prototypes/flightdeck
python3 -m http.server 4173 --bind 127.0.0.1 --directory dist
```

Open [the local operations dashboard](http://127.0.0.1:4173/#/dashboard). The application is buildless: it needs no package install or build step. Serving the directory over HTTP also allows the architecture module to read its local figure manifest. The development server listens only on the local machine.

Run all exported semantic checks from the same directory:

```sh
node scripts/test.mjs
```

The test runner uses Node's built-in modules and runs every suite under `tests/`; no provider connection is required. Regenerating the architecture figures is optional and requires Python 3 plus Graphviz: `python3 scripts/render-architecture.py`. Pre-rendered PNG, SVG, DOT, and downloadable proposal assets are included.

## Export provenance and access

[EXPORT.json](EXPORT.json) records the published-source provenance and export adjustments. This folder is the preserved product prototype and design proposal. The separate [delivery control-plane work in PR #69](https://github.com/gmackie/flightdeck/pull/69) develops the backend and maintains its own implementation, authentication, execution, and validation contracts. This standalone export does not merge that draft backend or make its services available to the simulation.

Availability of this repository source does not grant access to the owner-only hosted Flightdeck Site or linked private Verify Site. Hosted access control is external to these static files. This prototype includes no authentication backend; another deployment must supply its own access enforcement. Cross-product URLs carry context and never confer authorization.

## Charcoal cockpit and control workspaces

The cockpit home brings flights, published plans, the action queue, rollout evidence, full-system previews, and resource-control state into one scoped view. Charcoal is the default dark palette; a local theme preference also supports light mode. Phones place decisions first with compact flight legs, tablets retain focused diagnostic panes, and desktop adds a labeled workspace rail. Motion follows active work and stops for reduced-motion preferences.

The resource-control workspace makes replacement requirements visible and executable as local rehearsals. Inspect desired/live differences, canonical resource identity, writer ownership, state serials, and observation freshness. Prepare an exact target-specific change plan, review its artifact-integrity state, grant one-use clearance, and watch asynchronous apply. Changed state or evidence invalidates authorization. A lost response requires readback; an effectful failure requires a separately planned and authorized recovery, retaining the original failure record.

Provider setup describes Cloudflare, Terraform/OpenTofu, cdk8s/Kubernetes, Helm, CDK, Alchemy, and Vercel through their distinct capability and ownership modes. Assisted setup, preflight, execution lanes, queue/heartbeat state, and stalled-claim scenarios use the same deterministic local model. Passing preflight remains labeled **Prototype only**. The MCP workspace exposes scoped reads and guarded commands against that model; it is an explorer for the proposed contract, not a remotely connected server.

The preview observatory shows component dependencies, bindings, safe dataset lineage, Verify scenarios, retained failures, side-effect boundaries, and lifecycle/teardown evidence. It uses the existing preview store and its generation-bound command guards. The candidate-hub example creates an actual local preview scenario; the observatory does not introduce another lifecycle authority. Missing extraction watermarks, distribution reports, or external receipts remain unrecorded.

| Surface | Route |
| --- | --- |
| Resource inventory and drift | `#/control/resources` |
| Exact change plans and clearance | `#/control/plans` |
| Independent recovery | `#/control/recovery` |
| Provider capability and setup | `#/control/providers` |
| Execution lanes and events | `#/control/runtime` |
| Local MCP contract explorer | `#/control/mcp` |
| Full-system preview observatory | `#/environments` |
| Preview topology, data, tests, lifecycle | `#/environments/<id>/<system\|data\|tests\|lifecycle>` |

Control-record deep links use `?id=...`; project/system scope also stays in the URL. Scope changes discard stale selections and cached MCP output. The existing flight editor, builds, releases, artifacts, native state engine, and preview manager remain available. See the [cockpit interaction design](docs/flightdeck-cockpit.md), [control-store API contract](docs/control-store-contract.md), and [replacement capability analysis](docs/replacement-gap-analysis.md) for behavior and production boundaries.

## Operations dashboard and diagnostics

Home opens at `#/dashboard`. The Appearance menu follows the system by default and remembers Light or Dark selections across the reference pages. It combines current flights, versioned flight plans, a prioritized action queue, deployment monitors, and recent activity. Project/system scope and search apply to the visible work. Compact segmented leg progress gives the operational summary; exact execution pages provide the evidence. Historical failures stay inspectable without creating duplicate current actions after a confirmed recovery or replacement.

The action queue identifies failed CI/build work, deployment failures and unknown outcomes, required human clearance, blocked evidence, held work, and qualified releases waiting for promotion. Each action routes to its existing command owner. Recovery and approval remain subject to the original state-machine checks.

Flight-leg diagnostics show component outcomes, artifact and source identity, attempt history, observed recovery, and clearance receipts. Logs are projected from the exact local flight journal and provider receipts, with text, severity, component, and attempt filters plus JSON export. Independent Build and Release records keep their own logs and identities.

Verify links carry bounded flight or build context to its receiving page. Reported Flightdeck status is separate from evidence resolved by Verify; the prototype never manufactures a matching verification receipt. Dataflare links open the verified fleet dashboard or an explicitly configured system mapping. A configured dashboard link is distinct from connected telemetry.

The **Dataflare demo adapter** samples synthetic requests during the current browser session. It computes error rate and p99 latency from request observations, shows threshold/window/sample qualification, and supports fresh, stale, low-traffic, and regression scenarios. Samples remain bound to the target, artifact, run, leg, attempt, and recovery population. No pre-session history is generated. Runtime observations remain separate from entry-clearance evidence and cannot grant approval or execute recovery.

| Surface | Route |
| --- | --- |
| Operations home | `#/dashboard` |
| Flight-plan portfolio | `#/flights` |
| Exact flight | `#/flights/gmacko?run=flight-gmacko-42` |
| Flight-leg logs | `#/flights/gmacko?run=flight-gmacko-42&leg=prod-na&detail=logs` |
| Flight runtime monitor | Same flight-leg route with `detail=health` |
| Flight outcome or evidence | Same flight-leg route with `detail=overview` or `detail=evidence` |
| Build logs | `#/builds/<build>/logs` |
| Deployment logs | `#/deployments/<deployment>/logs` |
| Deployment monitor | `#/deployments/<deployment>/diagnostics` |

Phone layouts prioritize actionable conditions and compact flight rows. Tablet and desktop place attention, flight progress, and plan summaries alongside one another. The diagnostics pages expose details on demand, while mobile navigation retains the other operational workspaces.

### Detailed design documents

- [Charcoal cockpit and preview observatory](docs/flightdeck-cockpit.md)
- [Resource-control model API and command guards](docs/control-store-contract.md)
- [Argo CD, Argo Rollouts, Kargo, Atlantis and Terraform/OpenTofu replacement gaps](docs/replacement-gap-analysis.md)
- [Operations dashboard and cross-product handoffs](docs/operations-dashboard.md)
- [Flight plans, legs, clearance, previews, rollout, and recovery](docs/flightdeck-flight-plans.md)
- [Builds, artifact provenance, and delivery ownership](docs/builds-delivery-contract.md)
- [Full recruiting platform reference proposal](dist/architecture/hiring-platform-proposal.md)
- [Architecture diagram manifest](dist/architecture/manifest.json), [diagram files](dist/architecture/), and [complete diagram/proposal bundle](dist/architecture/hiring-platform-diagrams.zip)

When serving the prototype locally, open [the architecture explorer](http://127.0.0.1:4173/architecture.html#11-flight-plan) to browse all thirteen diagrams.

## Flight plans, legs and clearances

Runway is the deployment product formerly called Flightdeck and Branchline. Dataflare is a separate analytics product; it can provide observations to Flightdeck but does not own deployment decisions. Atlas owns catalog context, People owns directory identities, Source owns source changes, and Verify owns verification evidence. Runway owns the delivery lifecycle.

The plan routes are `#/flights` (portfolio), `#/flights/gmacko` (Gmacko route), and `#/flights/hiring-platform` (the reference hiring system). Home remains the operations dashboard at `#/dashboard`. Append `?run=flight-gmacko-42` to open an exact run, and `&tab=clearances`, `&tab=runs`, `&tab=definition`, or `&tab=activity` for a shared diagnostic view. Project and system scope remain supported across workspaces.

A **flight plan** is a versioned, reusable dependency graph. A **flight** is one execution pinned to a published revision and resolved source-package inputs. A **leg** performs source resolution, a build, artifact registration, a deployment or publication. A **clearance** decides whether a destination leg may start after its declared predecessors. Clearances appear between legs in the UI, and their implementation lives on the destination leg. Draft edits do not mutate running flights.

The Gmacko reference follows Source → Build → Release → Staging → Prod-EU → Prod-NA → Publish, including all six auto-build packages from the supplied sketch and worker-level outcomes. The retained failed build is a separate historical flight, not the producer of a successful release. A regional failure retains the successful EU result and offers a scoped North America recovery to that region's prior checkpoint. Recovery is observed independently; a database rewind is not implied by a traffic rollback.

Auto-clearance evaluates policy and fresh evidence for the exact input binding. Manual and hybrid modes add configured human decisions without bypassing failed or inconclusive checks. Evidence age, sample coverage, a completed observation window, source identity, artifact digest, run and plan revision, leg attempt, target and data/config generations contribute to the decision. Low traffic and stale telemetry remain inconclusive. A granted receipt expires and is consumed by the authorized dispatch; new attempts and changed inputs need new clearance.

The live workspace includes a multi-system portfolio, component progress inside each leg, clearance checks and recorded reviewer decisions, run history, an event stream, source pins, immutable artifact lineage, a revisioned definition editor, scenario controls and regional recovery. Phone views use a compact route and focused diagnostics, tablets use independently scrolling detail, and desktop uses the complete route. Activity follows model state and honors reduced-motion preferences. Pause applies to the shared demonstration clock.

`dist/flight-plan-store.js` contains the executable browser-local domain model and `dist/flight-plan-ui.js` / `.css` contain its presentation. `tests/flight-plan-store.cjs` checks policy binding, expiry, exact artifact promotion, dependency order, retries, recovery, unknown outcomes and persistence. These flight fixtures share the catalog and digest implementation with Builds but do not claim that their synthetic artifacts came from an unrelated build-store attempt. The build registry and native state engine remain separately inspectable until a real orchestration service unifies those authorities.

The [Flightdeck flight-plan proposal](docs/flightdeck-flight-plans.md) specifies the production command/event contracts, Cloudflare account deployment, Effect services, Go/Rust provider execution, agent access, migration from existing deployment engines, metric gates and recovery. The same proposal and all diagrams are available from `/architecture.html`.

### Compatibility

The export records the existing hosted URL and preserves contextual inbound link contracts. Legacy `Branchline*` JavaScript constructors, browser-storage keys, catalog provider IDs and digest-covered historical fixture bytes keep their stable identity; the application brand and new flight contracts are Flightdeck. A stored `Branchline native` adapter selection is normalized to the new display name during restore. Historical immutable artifact content is not silently rewritten by a brand change. Legacy filenames and identifiers are compatibility surfaces in this export, not the current product name.

## Builds and artifacts

Open `#/builds` for Runs, Artifacts, and Atlas provider views. Fifteen initial build records span the six fixture systems, including running, cached, failed, canceled, accepted, unverified and Verify-rejected candidates. The registry begins with 28 immutable synthetic artifact descriptors. `build-4114` is an accepted Checkout composition ready for release; `build-4115` starts as an active build. The Ready example action opens an accepted composition in the current scope.

New build selects a system, branch/tag or explicit source revision, and build targets. The reviewed plan resolves dependencies and shows recipes, pinned commit, cache hits, and estimated duration. Starting it drives source resolution, planning, target execution, packaging and publication on the shared demo clock. Logs, target state, cache reuse and outputs update together. Cancellation retains the attempt; retry creates a new attempt against the same revision. The optional demo scenario models compile failure or Verify rejection without pretending to change real source.

The artifact registry exposes target, repository path, source revision, recipe, toolchain, dependency inputs, producing attempt and output digest. SHA-256 hashes are computed over canonical synthetic descriptors; there are no stored executable blobs. Matching complete build inputs may reuse outputs across attempts. A changed revision, recipe, toolchain, platform, configuration, dependency lock or dependency output changes applicability.

Successful complete builds can create previews before Verify acceptance, allowing testing and debugging to happen in those environments. Request Verify evaluates an exact artifact composition. A release requires a retained passing receipt with the same composition and artifact digest set. Staging, beta and production deployments reuse the accepted manifest; they do not rebuild it. Each release then qualifies independent rollout observations. Partial target builds are valid registry outputs, but full-system preview and release handoff require every declared deployable target in this increment; Build full system retains the revision and lets the planner reuse matching outputs.

Build attempts, artifacts and verification history persist in browser storage when available. Build-backed releases also restore their own simulation progress. Preview forks retain artifact provenance while allocating independent resources and evidence. Rebuilds that change the candidate detach current build attribution and retain it as historical provenance.

`build-store.js` owns the executable domain model. `build-ui.js` and `build-ui.css` add the responsive experience. `branchline-provider.js` joins Build, Artifact, ArtifactManifest, VerificationEvidence, Environment, Release and Deployment read projections for Atlas. The provider inspector is disconnected and explicitly synthetic. The [Builds and Delivery contract](docs/builds-delivery-contract.md) documents current behavior, product authority, proposed DO boundaries and Effect service layers.

## Workspace and project scope

The primary application opens on the operations dashboard, with Flight plans available as its own workspace. Three fixture projects contain eight systems: Commerce (Checkout, Fulfillment), Customer platform (Gmacko, Hiring platform, Identity, Notifications), and Intelligence (Search, Analytics). Eight existing release records and eight seeded preview environments retain independent identities and decisions. Hiring adds a native state-domain reference, and sixteen immutable system manifests span the catalog. The Builds fixtures cover the six established systems; Hiring can plan and build its eight Worker targets through New build. New projects and starter systems can be registered locally through the UI.

The persistent project → system selector scopes builds, artifacts, deployments, previews, attention conditions and MCP results. Scope, selected records and preview filters are represented in deep links. The system directory exposes ownership, repository and monorepo root, deployment adapters, current release conditions and preview counts. A system detail contains its composition, declared dependency graph, environments and policy contract. New systems without releases receive a preview creation flow rather than another system's release controls.

`workspace-catalog.js` owns the project/system catalog. `release-store.js` projects independent release evidence. `preview-store.js` owns environment lifecycle and retained verification. `workspace-ui.js` provides the directory, scoping, environment list/detail, creation wizard and local tool projections. These models contain no provider credentials or API clients.

## Standalone delivery ownership

Build target outputs and native system manifests retain distinct identities. The Builds registry inspects compiled-target descriptors; Delivery’s Artifacts view inspects exact downloadable system manifests and their resource intent. The new build handoff materializes a preview or starts a release-monitor deployment. Importing those outputs into a native resource-intent manifest is a separate integration contract; this merge does not relabel an existing native fixture as the output of a new build.

Flightdeck owns delivery workflows, artifact identity, desired-state planning, approval, resource operations, state lineage, drift, promotion and recovery. Atlas contributes catalog context and Verify contributes verification context. These products are linked by explicit references; the static sites do not synchronize data or transfer authorization.

The primary routes are `#/delivery`, `#/artifacts`, `#/artifacts/hiring-platform-candidate`, and `#/state/hiring-platform`. Existing `#/deployments`, `#/previews`, `#/inbox` and `#/systems` routes remain intact. An Atlas handoff such as `/index.html?source=atlas&service=s-talent&target=talent-pr42#/delivery` retains the inbound reference. Known Hiring service IDs have an explicit demo system mapping. Atlas target IDs have no registered environment mapping and remain visibly unbound. Unknown services leave the workspace unscoped.

`artifact-fixtures.js` contains sixteen synthetic system-manifest byte strings, each with its actual SHA-256 digest. Inspection exposes source root, revision, component composition, provenance, evidence and consumers. Downloads preserve exact digest-covered bytes. Binary payloads and a signing trust root are not present. Promotion updates a channel reference with compare-and-swap; it neither rebuilds a manifest nor deploys serving resources.

`delivery-store.js` owns the local native state machine. Plans pin artifact, state serial, observation generation, resource authority, policy, data generation and admission evidence. Separate approval and apply steps prevent reuse after drift, expiry, evidence replacement or a controller-session change. Resource convergence starts an independent observation window. Stale or low-coverage telemetry cannot pass; returning to live requires new samples and a fresh window. Scheduling begins without an accountable owner, which blocks production promotion until an explicitly synthetic ownership receipt is accepted.

Interrupted applies retain the original checkpoint and journal. The lost-response scenario models a provider write that completed without a local acknowledgement. Recovery reads a separate simulated provider-state model over four demo seconds before clearing uncertainty and preparing a new plan for remaining changes. A stale execution lease stops dispatch without another provider mutation. Reloading an active operation preserves recovery requirements. No lost operation is silently labeled successful.

Existing Terraform, OpenTofu, Atlantis, Wrangler, Alchemy, Helm, CDK, Vercel, cdk8s and GitOps paths are migration inputs. The prototype can explicitly adopt supported resource identities after acknowledging exclusive writer transfer and retained checkpoints. Unmapped resources stay externally owned. Partial adoption records a native-subset artifact and remains system-inconclusive; it does not claim full-system deployment success. cdk8s compilation, Terraform engine replacement and Atlantis workflow replacement are distinct contracts and milestones.

The interactive native engine is a browser prototype. The proposed customer Cloudflare control plane, remote Go executors, Rust planning/data components, production artifact registry and authenticated MCP server are not implemented by this static site. `delivery-ui.js` and `delivery-ui.css` integrate the new functions into the existing scoped responsive application.

## Preview environment management

Phones use environment list → detail navigation. Tablets and desktop retain a grouped environment list beside the independently scrolling detail. Overview, Verification, Data & resources, and Activity separate infrastructure lifecycle, current acceptance, data lineage and operational evidence.

The three-step creation wizard selects project/system, source branch and staging/beta baseline, then a sanitized or synthetic dataset and expiry, followed by a concrete resource-plan review. Creating an environment starts 20 simulated seconds of provisioning and dataset validation, followed by 48 simulated seconds of full-system verification. Resource nodes, dependency paths, scenario progress and event records update from the same state.

Supported operations are suspend/resume, verification, fixed/broken candidate rehearsal, extend lifetime, rebuild, refresh safe data, fork and reviewed destruction. Rebuilds, candidate changes, resumption and data refresh invalidate old acceptance. Verification receipts pin the artifact, dataset and environment generation, and superseded runs remain inspectable. A fork has unique resource identities and a separate lease; it preserves the parent artifact's behavior, so a broken artifact cannot become passing just by being forked. Destruction retains a tombstone, resource manifest and verification history.

Dataset fixtures represent approved production-shaped materialization or synthetic records. They model relational consistency, scoped identities, sanitization and sandbox side effects. Scenarios follow the system's declared components rather than claiming queues or object stores absent from its composition. This prototype does not assert native branching support for D1 or any other database.

Preview changes and local project registration persist in browser storage when available, with a current-session fallback when storage is denied. Expiry advances only with the demo clock; it pauses while the tab is hidden, the simulation is paused, or the browser is closed. Cost figures are illustrative estimates. No live preview URLs or connected infrastructure are fabricated.

## Responsive release monitor

The primary `index.html` opens the mobile-first operations dashboard. Its Releases workspace retains the detailed release monitor. Phones use deployment list → release → evidence navigation, with persistent action controls and bottom navigation. Tablets use a release list and independently scrolling detail pane; wider screens add a compact workspace rail. Deep links preserve release and detail tab.

Overview leads with verdict, reason, target versus observed exposure, qualification, and tappable metrics. Diagnostics provides aligned candidate/control plots and inspection context. Activity exposes control and observation records. Release retains the complete system composition and admission provenance. Previews, Inbox, Systems, adapter/data/artifact links, and a local MCP tool explorer are reachable from the application.

The shared `release-store.js` wraps the existing deterministic simulation. Stale evidence freezes received metrics and blocks advancement. Low traffic cannot qualify a stage. Recovery must be observed and preserves confirmed failure history. Watching and condition acknowledgement are browser-local preferences. The MCP explorer executes local read projections and plan descriptions; no remote MCP endpoint or customer backend is provisioned.

The original full topology, test, and deployment workbench remains at `workbench.html`.

## Retained Checkout workbench

### System

An eleven-component runtime topology covers the browser fleet, Vercel frontend, Workers API, Durable Objects, D1, R2, Queues, a Kubernetes/Helm consumer, Postgres, payment sandbox and captured notification outbox. Animated paths represent sampled activity in the currently running scenarios. Nodes expose provider, execution fidelity, resource binding, request rate, latency and observed state. The evidence dock provides current-run traces, independently evaluated claims and events.

### Preview lab

Eight scenarios exercise readiness, browser checkout, a lost response after commit, queue redelivery, object rendering, tenant isolation, consumer recovery and concurrent load. Fixed and broken candidates receive the same deterministic dataset and fault history. The broken candidate commits a single order but emits two notification receipts after retry; its acceptance fails. Scenario paths and traces follow the selected scenario. Run-wide side effects are explicitly labeled and time-scoped. New candidates receive new run IDs and generations, and prior verdict evidence is retained.

### Deployments

Independent Blue and Green metric series show error rate, p95 latency, oldest pending work and successful checkouts. The plots share a time cursor and event markers. Requested and observed tenant-cohort allocation converge separately. Every exposure stage requires a fresh observation window, request and tenant coverage, and health thresholds. Injecting a regression holds expansion. Traffic recovery stops Green dispatch, drains owned work, converges routing to Blue and verifies health; it preserves completed writes and the compatible schema.

## Supporting workspaces

Data factory, immutable artifacts, adapter connections, assisted installation and condition-based attention retain the supporting workflows from the first prototype.

## Interactive controls

- Activity starts on arrival. The shared simulation clock supports 1×, 4× and 8× speeds.
- Pause freezes clock, metrics, progress and motion together.
- Replay scrubs captured snapshots across the primary workspaces; return to live before issuing commands.
- Run candidate compares fixed and broken behavior with retained evidence.
- Inject fault changes a preview boundary; inject regression changes rollout health.
- Component, span, receipt, event and prior-run inspectors expose the associated evidence.
- Reduced-motion preferences suppress continuous visual animation.

Production admission evidence (`run-2816`) is a pinned fictional fixture independent of the current preview run. New preview failures do not rewrite that historical admission record.

## Implementation

Buildless HTML, CSS and JavaScript with no third-party frontend dependencies, analytics, credential handling, provider API calls or backend. `dist/index.html` loads the operations dashboard, diagnostic workspaces, and shared models; `dist/workbench.html` loads the retained system workbench. The engine and release model are independently executable under Node for semantic checks. The original publication uses static Sites hosting; this export can be served by any static HTTP host with appropriate access control.

## Scoped MCP contract explorer

The explorer includes `flight_plans_list`, `flight_plan_get`, `flight_runs_list`, `flight_run_get`, `flight_clearances_list`, `flight_events_list`, `builds_list`, `build_get`, `build_plan`, `build_artifact_get`, `release_manifest_get`, `atlas_provider_snapshot`, `artifact_list`, `artifact_get`, `native_state_get`, `native_plan_get`, `native_events_list`, `projects_list`, `preview_environments_list`, `preview_environment_get`, `preview_environment_action_plan`, `deployment_get`, `deployment_events_get`, and `deployment_action_plan`. Results carry the selected project/system scope and read the same state as the application. A teardown plan identifies its generation, resource identities, removed state and retained evidence. The explorer does not claim to host a remote MCP endpoint.

## Validation

Flight-plan validation adds 16 semantic checks, including exact clearance binding, quorum, stale/low-coverage evidence, publication and revision isolation, DAG concurrency, regional recovery, unknown outcomes, competing target writers, historical rollback fencing, custom plan creation, and persistence. Browser QA verified 390px phone and 834px tablet layouts, scoped rollback and retry, catalog-backed plan creation, draft save and immutable revision publication, automatic stage progression, stale evidence blocking human review, evidence refresh, bound human approval, and observed next-leg dispatch. Unchanged terminal views preserve their DOM nodes and focus.

Semantic suites cover the original engine, workspace catalog, independent releases and previews, native desired-state delivery, plus build dependency closure, cache identity, retries, cancellation, verification, complete-system admission, pinned preview/release handoff, historical receipts, persistence and scoped Atlas projections. Build UI fixture rendering exercises all detail sections and review states. Browser QA covered reviewed build creation, keyboard submission, live logs, output provenance, creating a preview before Verify acceptance, requesting exact-composition verification, and admitting that same manifest to staging with a new rollout window. The Builds layouts were visually checked in desktop, 900px tablet, and 390px phone viewports. The test commands below are independent of browser state.

Run the complete exported suite:

```sh
node scripts/test.mjs
```

The runner includes flight plans, live simulation, workspace/catalog, releases, previews, native delivery, builds, build handoff, Atlas projections, the platform model, operations dashboard, exact diagnostic routing, integration links, and the session-scoped health monitor. The cockpit update adds focused suites for resource-control guards, unknown-outcome readback, independent recovery, preview observatory lifecycle and stale reviews, scoped cockpit projections, action-queue decisions, and MCP scope isolation. Existing checks cover attention deduplication, stale and superseded target observations, p99 calculation, raw error-rate threshold comparison, attempt/recovery isolation, and bounded Verify/Dataflare handoffs. Each suite can also be run directly with Node from its path under `tests/`.


## Full recruiting platform reference

`/system.html` is an isolated local simulation of the hiring platform runtime and release guardrails. `/architecture.html` contains thirteen precise SVG/PNG diagrams covering candidate identity, shared availability, scheduling recovery, full hiring lifecycle, Effect, interview execution, realtime, Atlas/Verify/Flightdeck, and deployment adapters including cdk8s. Cross-product URLs carry context only; no live synchronization or authorization is implied.

Render figures with `python3 scripts/render-architecture.py` (Graphviz required). Verify gate semantics with `node tests/platform-model.mjs`. No live Cloudflare backend, calendar integration, auth or MCP endpoint is provisioned by these static pages.
