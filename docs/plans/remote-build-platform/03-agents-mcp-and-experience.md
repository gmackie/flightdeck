# Agents, MCP, evidence, and the build experience

**Status:** implementation plan. **Evidence date:** December 7, 2026. This chapter specifies the product and integration layer around the remote build platform. The proposed interfaces below are roadmap contracts unless explicitly marked implemented. They do not activate execution, grant access, or advertise unfinished MCP extensions.

## 1. North-star outcome and observed baseline

An authorized developer or agent should move from an approved intent to an exact candidate, an economical build, applicable verification evidence, and a permitted delivery operation without coordinating duplicate workflows. A person should be able to inspect that same work from a phone, tablet, desktop, or agent thread. Each screen must explain what happened, what remains unknown, who owns the next decision, and what action can unblock it.

The platform should optimize **time and physical work to an accepted, healthy change**. Build duration alone is insufficient: a quick build with missing artifacts, stale evidence, duplicate executions, or an unsafe admission is not the desired result.

| Surface | Observed baseline | Consequence for this plan |
| --- | --- | --- |
| Flightdeck build ingress | The authenticated `build_defaults_get` tool is reachable. It reports `not_connected`: native runtime URL, credential, and workspace are missing. Advertised extensions are empty. | Existing tools are usable for inspection; no remote Bazel execution or optional MCP extension is established. |
| BuildDO implementation | PR76 contains durable build/attempt contracts and a shared REST/MCP gateway. Its native Source, runner, artifact, and Verify adapters remain qualification work. | Extend the existing services and preserve their failure semantics. |
| Source | Bounded D1/R2 runtime, `productionQualified:false`; Verify, OpenApproval, Flightdeck, and Bob integrations are unconfigured. | A reachable source API does not establish the integrated build path. |
| Source cohort planner | Metadata planning is bounded at 128 members, 8,192 assignments, 4,096 unique objects, 128 paths/member, and 2 MiB metadata. | Cohort planning is not content transfer, runner admission, or swarm execution. |
| Verify | Customer Zero workspace exposes real enrollment, reports, scoped credentials, GitHub OIDC, incidents, event history, temporary evidence, and scheduled maintenance. | Reuse these capabilities; the Bazel acceptance bridge is still unconnected. |
| ADLC | Repository describes a browser-local Kumo prototype with explicit task, intent, agent, and collaboration models. | Production task/delegation and trace integrations require server-enforced contracts. |

The baseline comes from direct capability reads in this planning session, plus the [Flightdeck design][flightdeck-plan] and [ADLC repository][adlc]. Older “observed starting point” tables in architecture documents are historical; their proposed contracts remain useful but do not override current observations.

## 2. One service model across interfaces

Keep commands, immutable records, authorization, and lifecycle transitions in domain services. REST, MCP, command-line adapters, native web pages, and embedded Apps should translate into those services. They must not each own a scheduler or calculate a separate definition of success.

The read model should expose an authorized projection with its `stateVersion`, `observedAt`, source authority, completeness, and freshness. A client may cache it for display, but mutations must name the expected version or immutable subject where required. Server failures must remain distinguishable from empty lists. Inaccessible portfolio records produce explicitly partial counts rather than zero.

| Client | Intended experience | Shared contract |
| --- | --- | --- |
| Native Flightdeck web | Full queue, plan, runner, artifact, evidence, performance, and delivery inspection | REST commands and authorized event/read projections |
| Herdr/Rex | A cross-system workspace with server cards, active work, durable event recovery, and contextual build panels | MCP capability negotiation and the same domain handles |
| T3 Code | A thread can submit, watch, inspect failures, and open a build without losing source/task context | OAuth MCP connection; explicit capability compatibility testing |
| Bob/ADLC agents | Budgeted build subscriptions attached to an approved task or experiment | Delegated actor identity, immutable work references, bounded commands |
| CLI/GitHub/Jenkins adapters | Adopt the service without replacing an existing review workflow immediately | One operation/idempotency identity and normalized execution receipts |

Client support is a qualification matrix, not a promise inferred from a product name. Record each tested client version, protocol era, Tasks/Events/Apps support, reconnect behavior, cancellation semantics, and access-revocation behavior. A client with only core tools must retain a useful handle-and-poll path.

## 3. Authority and immutable work context

Preserve the ownership model already specified in [Source’s execution architecture][source-execution] and [OpenApproval integration][source-approval]. Identity, permission to request work, execution observations, evidence acceptance, and permission to mutate an environment are separate records.

| Authority | Build-platform integration |
| --- | --- |
| Nathan / People | Establish people, groups, service identities, and authenticated membership. Do not treat UI membership selectors as authentication. |
| Gatekeeper | Evaluate the current resource, action, actor, delegation, and policy context. Enforce the decision at the service performing the operation. |
| ADLC / Kanbanger | Supply the exact intent/task revision, acceptance criteria, and applicable work authorization. |
| Atlas | Supply accountable ownership, project/service relationships, and routing metadata. Ownership metadata alone is not an execution grant. |
| Bob | Own agent attempts, context, delegation, and experiment budgets; request builds rather than start competing physical runs. |
| Source | Own source identity, materialization receipts, candidate composition, and guarded source publication. |
| Flightdeck | Own physical scheduling, BuildDOs, runner authority, outputs, and delivery readiness/clearance. |
| Verify | Own requirement planning, evidence applicability, assessments, and final admission. |
| OpenApproval | Own purpose-bound policy authorizations, required human acts, approval sets, and execution permits. |

Ordinary work should proceed through approved policy and verifiable evidence. Human intervention is reserved for the cases specified by policy, unresolved authority, missing evidence, or a genuine decision that cannot be delegated. The UI must explain the concrete reason and responsible authority; it must not add a generic approval click at every stage.

For task-governed work, carry an exact `WorkAuthorizationRef`: task authority and epoch, task ID/revision, grant issuer/ID, authorization epoch, and relevant expiry or revocation contract. SHIP, EPIC, roadmap, conversation, and agent-attempt references provide lineage and navigation. Keep them outside the physical execution fingerprint unless their content actually affects execution.

Separate these identities in the implementation:

| Identity | Purpose |
| --- | --- |
| Build ID | One logical build with durable attempts and history |
| Effective specification digest | Exact resolved build request and execution configuration |
| Qualified execution key | Complete execution-relevant input identity, platform, and trust domain for possible sharing |
| Consumer subject digest | The exact candidate, work authorization, requirements, and acceptance context |
| Execution receipt | Original producer, attempt, fence, observations, and registered output bytes |
| Applicability record | Why that receipt does or does not satisfy one consumer’s current requirement |
| MCP task ID | One protocol operation or waiting interaction, with its own lifetime and authorization |

A changed task or acceptance policy may require a new applicability decision without making identical compilation physically necessary. Conversely, an unchanged source commit cannot preserve authority after a material acceptance-criteria or delegation change. Retain original producer provenance when another consumer reuses a result.

For source publication or delivery, maintain the non-circular decision order: technical assessment, required approval set, final admission, then any operation permit that binds that admission. The final consumer still checks current guards and consumes its permit under its own authority. A cached green badge or an event is never an operation permit.

## 4. MCP roadmap

### Existing core surface

The ten existing tools are `build_defaults_get`, `build_plan_create`, `build_submit`, `builds_list`, `build_get`, `build_events_read`, `build_cancel`, `build_retry`, `build_prewarm`, and `build_prewarm_get`. Keep their present meanings stable. In particular, submission means durable admission, cancellation is a request with independently observed cleanup, and retry retains the logical build while creating an eligible new attempt. Native delivery operation retries must continue through delivery’s own attempt and clearance rules.

MCP 2026-07-28 carries version and client capabilities on every request, uses `server/discover`, and negotiates extensions per request. Legacy initialization-based clients require an explicitly implemented compatibility path; compatibility cannot be inferred from tool names. [Versioning specification][mcp-versioning]

Add discoverable capability records that distinguish implemented, configured, reachable, qualified, and currently available behavior. Return authoritative configuration revisions, supported schema versions, limits, and precise blocker codes. Do not advertise an extension merely because a package is installed.

### Tasks V2

The current Tasks extension is `io.modelcontextprotocol/tasks`. Negotiated `tools/call` requests may receive `resultType:"task"`; the server decides whether to create the task. Its methods are `tasks/get`, `tasks/update`, and `tasks/cancel`; there is no V2 `tasks/list` or `tasks/result`. Tasks carry `ttlMs` and optionally `pollIntervalMs`. Tool-level errors complete a task with `isError:true`; task `failed` represents a deferred JSON-RPC error. Cancellation acknowledges cooperative intent and does not establish that work stopped. Optional status notifications use `subscriptions/listen` and `notifications/tasks`. Task-method HTTP requests carry the task ID in `Mcp-Name`; validate routing headers against the body. [Tasks specification][mcp-tasks]

For Flightdeck, retain immediate `build_submit` admission and add a proposed `build_wait` operation for clients that want an eventual terminal observation. Its task should reference a build subscription and an observation deadline. Cancelling or expiring that wait stops the waiting interaction; physical cancellation remains the explicit `build_cancel` command. The tool description and UI must make that behavior apparent before use.

Persist task ownership, operation arguments digest, domain references, terminal result, expiry, and outstanding elicitation keys. Task expiry must not delete the build, its evidence, or a required cleanup obligation. On reconnect, retrieve the current domain projection rather than assuming the last notification is final. Authorization is checked on every read/update/cancel request.

Treat elicitation as information collection. An answer cannot substitute for an OpenApproval permit or silently revise an admitted build. Input that changes source, configuration, cost bounds, or authority creates a new reviewed plan/version.

The current TypeScript extension package supplies generation-neutral requester support and 2025 receiver support; it does not remove the need to implement and test Flightdeck’s V2 persistence and dispatch. [Tasks TypeScript documentation][mcp-tasks-sdk]

### Events

The Events extension, `io.modelcontextprotocol/events`, is **Beta** for protocol 2026-07-28 onward. It describes event types through `events/list` and independently advertises polling, streaming, or webhook delivery. A null/absent cursor starts from now; it does not replay history. `truncated:true` signals a possible gap and should prompt authoritative state refresh. Event receipt grants no authority to act. [Events specification][mcp-events]

Project the durable domain journal into Events; keep `build_events_read` as the explicit history API. Start with poll, qualify streaming next, and add webhook delivery only when endpoint verification, signatures, revocation, bounded retries, and safe outbound routing are implemented. Support quiet-period cursor advancement and authenticated resumption. Consumers deduplicate stable event IDs and apply monotonic state versions; they must tolerate duplicates and cross-build reordering.

Recommended event families are build state changes, evidence/artifact readiness, required attention, prewarm readiness/expiry, quota pressure, and adapter health changes. Payloads carry triage fields and authorized references, not source files, complete logs, or credentials. A proposed internal CloudEvents-compatible envelope can standardize producer identity and schema evolution; MCP remains an adapter over that event record, not the internal event bus. [CloudEvents specification][cloudevents]

### Apps and resources

MCP Apps uses negotiated `io.modelcontextprotocol/ui`, `ui://` resources, HTML with `text/html;profile=mcp-app`, tool-linked UI metadata, and a sandboxed host bridge. A responsive website alone is not an MCP App. [Apps specification][mcp-apps]

Build a compact build inspector and plan-review App from shared view models. Supply a small initial projection, fetch authorized details on demand, and expose a safe deep link to the native workspace. Keep credentials and policy evaluation out of iframe state. Explicitly declare resource/connectivity requirements and test host behavior. An embedded control calls the same domain command and obeys the same guards as its web equivalent. Tool visibility and read-only annotations improve presentation; they are not authorization.

Resource families should cover build summaries, immutable specifications, bounded diagnostics, artifact manifests, evidence applicability, and capability documents. Return typed structured results, concise summaries, and links; avoid filling agent context with raw BEP or unbounded logs. Resource URIs identify objects and do not themselves grant access.

### OAuth and deployment portability

Preserve Sites-managed authentication for the current hosted gateway. A standalone installation needs its own resource-server boundary integrated with Nathan or a customer IdP. MCP’s HTTP authorization specification requires protected resource metadata when authorization is supported and defines discovery, resource targeting, and incremental scopes. [Authorization specification][mcp-auth]

Use separate read, submit, cancel, prewarm, artifact, administrative, and cache-publisher permissions. Derive tenant/workspace from validated server context. Delegated agents receive bounded actions, resources, budgets, and expiry; forwarding an upstream user token indiscriminately is not the integration design. A service binding is trusted infrastructure, but incoming actor and workspace assertions still require validation against the binding’s contract.

## 5. Responsive operational experience

The primary screen should use compact status rows and segmented progress, with text/icon meaning alongside color. Source materialization and warmup can run concurrently, so show warm readiness separately rather than inventing a completed sequential stage. Loading, analysis, execution, outputs, and verification segments advance only from supported observations. Unknown timing is shown as unavailable, not zero.

| Surface | Information and decisions |
| --- | --- |
| Portfolio | Project/repository/task filters, active work, queue dwell, attention, freshness, and explicitly partial visibility |
| Build overview | Exact source and plan, observed phases, attempt history, next blocker, owner, and allowed actions |
| Events and diagnostics | Resumable event/log views, severity and target filters, bounded downloads, trace links, pause-follow without pausing execution |
| Plan | Effective defaults, plugin versions, toolchain, network/trust scope, source completeness, budget, and immutable digest |
| Outputs | Registered bytes, sizes, content types, provenance, retention, and authorized download/preview |
| Evidence | Required claims, original receipts, per-consumer applicability, temporary evidence, policy revision, and expiry |
| Performance | Queue/startup/materialization/analysis/execution/publication/verification breakdown, cache reasons, physical consumption, and sample quality |
| Capacity | Warm-pool compatibility, observed readiness, leases, saturation, quota pressure, and idle consumption |

Desktop supports queue/detail comparison. Tablet uses browse/detail panes with stable selection. Phone prioritizes attention and a single build, with a dedicated plan drawer and clear return path. Preserve navigation and drafts across layout changes. Use keyboard/focus handling, readable metadata, virtualized large lists, and explicit reconnect banners. A stream interruption retains the last projection with its timestamp and refreshes on recovery.

Required scenarios include disconnected runtime, reachable but unqualified adapter, queued behind quota, incomplete source, running without phase telemetry, real test failure, missing artifacts, uncertain submission, cancelled with cleanup pending, stale evidence, revoked access, expired events, and successfully accepted evidence. Sample mode remains visibly separate from live data. Cross-product links carry context IDs only; the destination authorizes its own reads and actions.

## 6. Swarms, experiments, and economic control

Bob may coordinate many agent attempts, but Flightdeck owns physical build scheduling. At P4, a build can subscribe to a qualified shared execution while retaining its own BuildDO and consumer subject. Introduce a separate shared-execution coordinator when coalescing is implemented; do not change BuildDO into an object per Bazel action or merge business build identities merely because hashes match.

Subscription identity should bind caller/delegation, consumer subject, execution requirements, deadline, priority, budget reservation, and cancellation policy. Cancelling one consumer removes that demand. Physical cancellation requires that no authorized consumer, cleanup obligation, or separately budgeted diagnostic purpose still needs the work. Report physical usage once and consumer attribution separately. Never count avoided duplicate work as measured savings before a qualified counterfactual exists.

Admission needs hierarchical limits for organization, tenant, project/repository, experiment, and actor. Cover active runner slots, queued work, materialization bytes, warm idle time, artifact retention, retry/speculation budgets, and event/log traffic. Distinguish estimates, reservations, observed usage, and final charges. Unknown outcomes retain a bounded reservation until reconciliation; they do not automatically refund and relaunch.

Use priority classes with aging and reserved interactive capacity. Enforce hard ceilings and bounded speculative work so a swarm cannot starve release recovery or ordinary developers. Queue priority may change when a subscriber joins; immutable execution inputs do not. Policy-driven cancellation of superseded candidates must preserve other subscribers and required diagnostics.

For hill climbing, bind an experiment revision, primary through quaternary goals, hard constraints, evaluation workload, baseline, maximum iterations, and budget. Compare candidates under equivalent warm/cold conditions and report uncertainty. A fast candidate that violates correctness or resource ceilings is infeasible, not a winner. Changes to the evaluator require a new comparison cohort.

Commons/context selection and Babbit model routing belong in agent/evaluation provenance when they affect an AI-produced judgment: pin model/provider revision where available, instructions, tools, context selection, and inference configuration. Do not add unrelated agent conversation IDs to a compiler cache key. AI review is a scoped observation with a trust/freshness policy, not a deterministic proof.

## 7. Verify integration, temporary tests, and visual evidence

Normalize runner observations into Verify’s report contract while retaining the original execution receipt and immutable artifact references. The capability reads recorded for this plan establish a 1 MiB report limit, 8 MiB evidence limit, evidence retention up to 30 days, and 90-day report retention. Large BEP streams and recordings need artifact storage plus a qualified reference or partitioning contract; do not assume the current API accepts arbitrary external blobs.

The observed Verify and test budgets are 600 and 300 seconds, respectively. Keep consumer verification budgets distinct from Flightdeck’s longer build-profile timeouts. A requirement plan must fit the applicable budget, obtain a permitted budget revision, or explain a planning blocker; it must not silently inherit whichever timeout is more permissive.

Temporary validation is an immutable evidence bundle attached to an exact candidate. Record its base manifest, overlay files/digests, commands, toolchain, environment, runner, outcomes, and retention. Temporary code may be discarded from the canonical repository after the run while its evidence and reproducibility metadata remain available under policy. It cannot silently replace a mandatory canonical check. A useful temporary test can become a proposed permanent-test change through normal task and review flow.

Canonical-suite optimization should use wall time, queue dwell, flaky outcomes, infrastructure failures, duplicate coverage, and evidence about unique fault detection. The live Customer Zero policy records `minSamples:20`, `recentWindow:40`, `minP95Samples:40`, and `maxAgeHours:72`. The p95 setting is a sample-count requirement, not a 40-minute duration threshold. Treat these as observed configurable settings and qualify the collector's actual evaluation semantics. A threshold opens an investigation with evidence; it does not delete tests automatically or weaken required claims.

For UI changes, retain a recorded interaction sequence, video, observed assertions, source/build identity, browser/device profile, and environment/dataset generation. AI narration is a derived explanation linked to those artifacts. It must distinguish observed transitions from interpretation, and must not invent coverage. Sensitive fields and external effects need a declared test-data policy. Simulation footage remains labeled and cannot stand in for a deployed behavior check.

Separate execution success, evidence completeness, applicability, admission, and serving health in every read model. A completed negative test is evidence; runner loss is missing or inconclusive evidence. Subsequent retries preserve earlier failures. Expired evidence becomes unavailable/stale under policy rather than retaining an indefinite green verdict.

## 8. Delivery phases and acceptance

| Phase | This chapter’s work | Required proof |
| --- | --- | --- |
| **P0 — contracts** | Freeze authority/identity mapping, command envelopes, capability vocabulary, event schemas, consumer cancellation, and protocol compatibility matrix. | Reviewable fixtures cover stale work authorization, tenant mismatch, immutable plan changes, and protocol/domain status separation. |
| **P1 — real small-repository path** | Connect authenticated build submission, observe actual execution and outputs, ingest bounded Verify evidence, expose truthful UI and core tools. | One pinned Source candidate produces real retained outputs and a separate Verify decision; lost acknowledgement and cleanup are demonstrated on real infrastructure. |
| **P2 — binary source and cache** | Add source-completeness and cache-provenance UX; retain consumer applicability and corruption/quarantine reasons. | Unsupported snapshots fail explicitly; cache reuse identifies its trusted publication record or explicit cache-authority policy, labels unavailable original per-action provenance, and does not bypass test freshness or new applicability. |
| **P3 — warm pools and languages** | Add readiness/compatibility, quota, timeout, language/profile/plugin views and comparable performance cohorts. | Warmup never reports inferred readiness; incompatible toolchains/trust domains cannot share live state. |
| **P4 — swarms/shared execution** | Add build subscriptions, fairness, cohort projections, experiment objectives, and consumer-aware cancellation. | Concurrent equivalent requests coalesce only within a qualified boundary; one cancelled consumer cannot kill another’s required work; physical usage is counted once. |
| **P5 — customer installation/full MCP UX** | Ship qualified Tasks V2, Events, Apps, client adapters, OAuth installation, native web integration, portable examples, and operational documentation. | Core-only and extension clients pass conformance/reconnect/revocation tests; installation works in a clean customer account with explicit capability readiness. |
| **P6 — optional REAPI** | Present action-level execution without changing build identity, work authority, or evidence meaning. | Shared and externally executed actions retain the same provenance, fairness, and cancellation guarantees. |
| **P7 — conditional fork** | Expose upstream/fork comparison cohorts and decision evidence. | Measured benefit meets an approved threshold under equivalent correctness, resource, and operational constraints. |

P5 is the completion gate for the full interoperable experience, not a reason to postpone useful core orchestration or responsive views until then. Develop protocol adapters alongside P1–P4, advertising each capability only after its own qualification.

Protocol qualification must include unsupported-capability requests, header/body mismatch, task expiry, completed tool errors, cooperative cancellation, duplicate input responses, access revocation, null cursors, retained-history gaps, repeated events, and UI fallback. Product qualification must include source incompleteness, partial portfolio visibility, unknown runner outcomes, evidence expiry, and a mobile operator resuming after a disconnected session. Preserve a small canonical set of high-value invariant tests; use bounded temporary evidence for additional rollout checks.

## References

[flightdeck-plan]: https://github.com/gmackie/flightdeck/blob/codex/remote-bazel-builddo-20261207/docs/remote-bazel-builds.md
[adlc]: https://github.com/gmackie/agent-sdlc/blob/main/README.md
[source-execution]: https://github.com/gmackie/source/blob/main/docs/architecture/verify-flightdeck-execution.md
[source-approval]: https://github.com/gmackie/source/blob/main/docs/architecture/open-approval-integration.md
[mcp-versioning]: https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning
[mcp-tasks]: https://tasks.extensions.modelcontextprotocol.io/specification/2026-07-28/tasks
[mcp-tasks-sdk]: https://tasks.extensions.modelcontextprotocol.io/typescript/
[mcp-events]: https://github.com/modelcontextprotocol/ext-events/blob/main/specification/beta/events/events.mdx
[cloudevents]: https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md
[mcp-apps]: https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx
[mcp-auth]: https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization
