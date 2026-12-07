# Hiring platform: complete architecture and delivery proposal

**Proposal date:** December 6, 2026  
**Status:** Proposed implementation architecture; the accompanying sites are interactive reference prototypes.  
**Reference system:** `hiring-platform` · environment `preview-mr42` · release `hire-r42` · evidence `hire-ev42`

## 1. The product and the architectural decision

Build a complete recruiting platform in the customer's Cloudflare account, using TypeScript Effect for domain services, Workers for application boundaries, Durable Objects for authoritative business aggregates, Workflows for durable coordination, D1 for searchable projections, and R2 for documents and evidence. The candidate hub, scheduling, interviews, requisitions, evaluations, offers, and onboarding belong to the recruiting product. People owns the employee directory and groups; Atlas owns the engineering catalog and accountable ownership; Verify owns verification evidence. Flightdeck is the separate delivery system: it owns release artifacts, desired-state compilation, planning, native reconciliation, state, locks, drift, preview environments, rollout and recovery.

Flightdeck's target is a full delivery replacement, including the coordination supplied by Atlantis, Terraform-style planning and state management, and the compiler-frontend role of cdk8s. Terraform/OpenTofu, cdk8s, CDK, Alchemy, Helm, Pulumi, Wrangler and customer tools remain qualified migration/interoperability bridges while a resource domain is still under their authority. They are not a permanent architectural prerequisite. Authority moves only through an explicit, verified handover; unsupported resources remain visibly bridge-owned. The current sites are working UI prototypes. The compiler, native reconciliation engine, durable deployment services and production integrations described here are planned backend work.

The important unit is a functioning system: people can apply, share availability, book interviews, complete assessments, receive decisions, accept offers, and reach an acknowledged onboarding handoff. A successful deployment must demonstrate that these journeys still work with the correct permissions, data boundaries, and external effects. A passing build or a healthy HTTP endpoint is insufficient evidence.

The ATS domain does not require an always-on VM or Kubernetes cluster. Optional assessment execution and deployment adapters may need native tools. Put those in an isolated Container/Sandbox or customer-network runner, with Go as the initial runner language. Use Rust where a deterministic library or streaming transformation earns its complexity. Do not introduce Go/Rust services merely to implement business operations already suited to Workers.

This proposal uses verified platform capabilities where available and defines application protocols where the platform does not supply them. Effect 4.0 is released, while some newer ecosystem modules retain unstable interfaces; pin a tested package set and inspect module stability rather than assuming every integration has core-level stability. [S1] Native D1 branching, portable DO cloning, and automatic cross-Worker preview binding are not prerequisites for launching the product.

![Customer-account platform and ecosystem](./01-platform.png)

## 2. What full replacement means

Replacement is complete when an organization can operate its recruiting process without keeping another ATS as the authoritative fallback. That requires workflow depth, imports, administration, integrations, recovery, and export—not merely polished candidate pages.

The ecosystem also has a separate delivery-replacement goal: a qualified Flightdeck-native system can compile, plan, provision, observe, recover and remove its owned resources without Atlantis, Terraform/OpenTofu or cdk8s remaining in the operational path. Sections 12–13 define that authority; Section 16 separates delivery acceptance from ATS migration acceptance. A customer may migrate either product incrementally, with each legacy domain clearly identified until its own cutover is accepted.

| Area | Required product capability | Completion evidence |
|---|---|---|
| Intake and requisitions | Role definition, locations, employment type, compensation bands, hiring-manager/VP/finance approvals, approved openings | A versioned requisition opens only with all applicable approvals and allocation authority |
| Candidate and applications | Identity, documents, consent, sourcing/referrals, multiple applications, withdrawal, stage history | Each application advances independently; candidate access reveals only explicitly published information |
| Scheduling | Shared availability, calendar connections, pools, qualifications, buffers, rooms, panel and shadowing rules | Concurrent booking and rescheduling preserve participant capacity and explain ambiguous outcomes |
| Interviews and assessments | Plans, sessions, interviewer packets, independent scorecards, accommodations, execution evidence, debrief | Restricted records remain private; amendments and decisions retain history |
| Offers and onboarding | Approved terms, signatures, acceptance, seat consumption, HRIS/provisioning handoff | One valid accepted offer produces one authorized onboarding operation |
| Operations | Search, inboxes, audit, imports/exports, retention, integration health, permissions, operational analytics | Operators can recover interrupted work and reconcile external systems |
| Delivery | Complete previews, sanitized data, realistic integration tests, gated rollouts and recovery | A release has composition-bound evidence and an observed outcome |

ERP, payroll, background-check providers, video transport, and signature services remain replaceable integrations unless separately included in scope. The platform owns their recruiting workflow, permissions, requests, and receipts; it does not claim to reproduce every external provider's regulated or specialized service.

## 3. Deployment shape and authoritative ownership

Start with eight Worker bundles. These are packaging and permission boundaries, not eight independent product teams or an invitation to split every class into a microservice. Logical Effect services can share a bundle; deployment configuration explicitly declares DO classes, service bindings, queues, workflows, secrets, and data access.

![Worker bundles and aggregate ownership](./02-workers.png)

| Worker bundle | Classes or responsibilities | Authority and restricted access |
|---|---|---|
| `apps-edge` | Candidate/staff web applications; HTTP admission; authenticated command routing | Validates identity and schemas; never independently advances business state |
| `talent-core` | `CandidateDO`, `ApplicationDO`, `RequisitionDO`, `HeadcountSeatDO`, `OfferDO`, `OnboardingCaseDO` | Identity, application decisions, approved requisitions, allocated seats, offers and onboarding |
| `scheduling-core` | `PersonScheduleDO`, `BookingDO`, `InterviewLoopDO` | Availability, capacity, reservation decisions, interview plans and booking coordination |
| `interview-core` | `SessionDO`, `ScorecardDO`, `AssessmentAttemptDO` | Session participation, protected evaluation and assessment attempt lifecycle |
| `process-worker` | Booking, offer acceptance, onboarding, import and reconciliation Workflow classes | Durable execution sequencing; changes domain state only through authorized commands |
| `integration-worker` | `ConnectionDO`, `ConnectorOperationDO`; calendar, email, signature and HRIS connectors | Installation-specific credentials, provider operation identities, receipts and reconciliation |
| `projection-worker` | Queue consumers, D1 read models, search indexes, operational metric windows | Rebuildable projections; no reservation, offer or decision authority |
| `realtime-agent-worker` | `RoomDO`, authorized HTTP MCP interface, replay endpoints | Audience-specific event delivery and agent commands through the same domain services |

D1 is not a second mutable authority. A stale projection may display an older application stage, but commands resolve current authority and expected versions in the relevant DO. R2 holds immutable document versions and evidence; an aggregate records which version is accepted or published. Resource IDs include authenticated tenant/environment scope, while provider IDs are separate references.

Avoid a single tenant-wide DO handling every mutation. Natural boundaries distribute contention: one schedule per person, one application per application cycle, one seat per approved opening. Each aggregate maintains compact current state, versions, idempotency receipts and a bounded journal/outbox. Large attachments and retained history move to protected R2 objects according to retention policy.

## 4. Candidate identity, applications and availability

![Candidate identity, multiple applications and shared availability](./03-candidate.png)

`CandidateDO` owns tenant-scoped identity, verified aliases, contact preferences and document references. `ApplicationDO` owns the candidate's relationship with one requisition and application cycle: consent, stage, evaluation access, withdrawal, decision and published updates. Rejection or withdrawal of one application must not modify another application or globally reject the person.

**Availability has one owner: `PersonScheduleDO`.** It owns availability windows, timezone intent, application-specific exceptions, buffers, holds and reservations. Candidate profile screens read a projection or issue commands to that schedule. Keeping another writable copy in `CandidateDO` would create conflicting calendars.

Use one canonical actor ID within a tenant for scheduling, whether the person participates as a candidate, interviewer or staff member. Identity merges require a controlled alias and schedule handoff; they cannot leave two independently bookable schedules. Do not merge identities from names alone. Verified contact matching supports a reviewable linking process rather than silently combining sensitive application histories.

Store recurring availability with IANA timezone and original local-time intent. Store booked sessions as explicit instants with timezone display metadata. Validate daylight-saving gaps and ambiguous times. Updating future availability does not silently cancel existing bookings; those require a rescheduling operation and visible consequences.

The candidate hub presents one personal task list across active applications: supply information, choose times, join interviews, complete assessments, review documents and respond to offers. Each application's visible status comes from an explicit published schema. Internal reasons, other applicants, unpublished scorecards and negotiation limits never enter that payload. Recruiter visibility is scoped to authorized applications, not automatically to every application belonging to the same person.

## 5. Requisitions, approvals, headcount and offers

![Requisition approvals, headcount, offers and onboarding](./05-hiring.png)

`RequisitionDO` owns a versioned role specification, approval requirements and the ledger allocating approved openings. Approval records bind the approver's authority, the relevant role/budget/compensation terms, policy version and expiry. Material changes invalidate the affected approvals. A manager approval for an earlier location or budget cannot silently authorize different terms.

Opening an approved requisition can publish a versioned careers-site listing and distribute it through configured job-board adapters. Track external posting identities, application-form versions, sourcing/referral attribution, closure and archival. Anonymous visitors may browse public roles; submitting documents and entering a personal workflow establishes the appropriate candidate identity and consent. Uploads have size/type limits, quarantine and scanning before authorized publication. Candidate communications form a protected application timeline with delivery receipts, rather than becoming unstructured operational logs.

Finance approval creates a bounded allocation for the requisition. The requisition allocates explicit seat entitlements whose sum remains within that authority. `HeadcountSeatDO` owns each entitlement's reservation and consumption. This prevents two simultaneous offers from consuming the same opening without requiring every hire to pass through a global tenant lock. Cross-requisition corporate budget authority comes from the finance integration or a separately approved allocation process; seat-local checks cannot prove that an unrelated global budget remains available.

An offer progresses through drafted, awaiting approval, approved, issued, signature received, acceptance pending checks, accepted, declined, expired or rescinded states. Keep employment started separate. Terms include exact document version, compensation, location, start-date conditions and required signers. Content changes after approval produce a new version.

Before issuance, reserve a seat against the offer ID, approved terms digest, requisition revision and allocation generation. An outstanding offer's reservation cannot expire silently while acceptance remains possible. Expiry or rescission is a durable operation that also updates the external signature workflow where possible.

Acceptance is coordinated, not three unrelated writes. A Workflow validates the provider event and signers against the issued version, asks `OfferDO` to authorize acceptance, consumes the precise seat idempotently, and then authorizes `OnboardingCaseDO`. Partial completion remains visible and resumable. A late signature on a superseded offer enters explicit review; it does not consume a replacement seat or trigger access provisioning automatically.

Onboarding owns an auditable checklist and provider receipts for HRIS creation, documents, equipment and access requests. Use the accepted-offer operation as the deduplication identity. Email delivery is never acceptance proof. A provider acknowledgement is distinguished from completed provisioning, and reconciliation can resume after connector credentials are repaired.

## 6. Scheduling without false atomicity

![Booking holds, durable decisions and external calendar effects](./04-booking.png)

`InterviewLoopDO` records the required sessions, competencies, eligible pools, sequencing and accommodations. Pool selection considers qualifications, availability, load, time off, buffers, panel composition and shadowing capacity. A shadow participant receives explicit participation rights without acquiring scorecard or hiring-decision authority automatically.

`BookingDO` is the coordinator for a concrete proposal. It records participants, schedule revisions, requested instants, provider installation, operation ID and decision history. There is no transaction spanning multiple schedule DOs and external calendars, so the protocol must tolerate partial completion:

1. Validate the proposal and acquire short-lived holds in a stable participant order. Partial acquisition releases only the holds owned by that operation.
2. Persist the participant set and booking intent. Convert holds into pending reservations governed by the durable booking decision. If preparation fails, record an abort decision before releasing prepared participants.
3. Once prepared, pending reservations do not expire blindly while the external outcome is unknown. Recovery asks the coordinator for its decision. A lost coordinator response sacrifices immediate availability rather than inventing a safe release.
4. The connector rechecks provider availability and submits the calendar operation with a stable native operation identity. Record the provider response or `OutcomeUnknown`.
5. Confirm only after every required reservation receipt and calendar receipt agrees. Known failure produces a recorded compensation; unknown results remain pending and trigger reconciliation.

This does not prevent a person from editing an external calendar concurrently. Such conflicts become visible repair work, with a clear owner and deadline. The UI distinguishes a proposed slot, held slot, pending booking, confirmed interview and conflict requiring action.

Google Calendar supports caller-generated event IDs, and Microsoft Graph offers a transaction identifier for retry deduplication. [S2], [S3] Preserve provider-specific semantics; do not flatten these into a promise of universal exactly-once delivery. Reschedules and cancellations are new versioned operations with their own receipts. Cancellation cannot retract invitations already received.

`ConnectionDO` binds OAuth grants and subscriptions to tenant, environment, provider and organizer. OAuth callbacks and webhooks resolve that installation from server-held state; caller-provided tenant fields are not authority. Tokens never enter workflow results, public artifacts or telemetry. Preview connectors enforce sandbox calendars or positive recipient allowlists at execution time. Sanitizing email addresses in a database is not sufficient outbound isolation.

## 7. Interviews, assessments and protected evidence

![Interviews, assessment execution and hiring evidence](./07-interviews.png)

`SessionDO` owns the scheduled session's participants, joining policy, room references and execution state. Calendar attendees are not automatically authorized to view interview packets or scorecards. The interface shows preparation, competencies, permitted candidate material, timing and operational issues appropriate to each role.

`ScorecardDO` owns rubric version, author, submission and amendment history. Independent submission precedes peer visibility according to policy. Later changes append an amendment with a reason; they do not overwrite the original evaluation. Debrief and hiring decisions cite their evidence and authorized decision-maker. Candidate-facing feedback is separately published.

`AssessmentAttemptDO` binds assignment, test version, time budget, permitted tools, accommodations and execution identity. Browser-native or Worker-native exercises can remain in the normal platform. Arbitrary code or Linux toolchains run in a qualified Sandbox/Container profile. A sandbox is a trust boundary; distinct Linux users inside one sandbox are not separate isolation boundaries. [S4]

Use one execution environment per incompatible trust context, bounded CPU/memory/time, restricted network access and an artifact allowlist. Keep control-plane credentials and signing material outside it. Serve untrusted previews from separate origins. Candidate text, repositories, generated files and tool output remain untrusted when an assistant reads them; they cannot redefine authorization or issue privileged instructions.

Retain artifact provenance, test/toolchain versions, execution receipts and human review. Recordings and transcripts require explicit access and retention decisions and must not flow into general telemetry. Verify can establish that software or an assessment harness executed correctly; it does not determine candidate suitability. Assistance can summarize and draft with provenance, while consequential hiring commands remain bound to the organization's authorized decision process.

## 8. Effect composition and durable execution

![Effect services, runtime composition and durable boundaries](./06-effect.png)

Define ports for actor identity, tenant policy, repositories, schedule reservations, connectors, clock, evidence and event publication using Effect services. Compose implementations explicitly through Layers. Schema validation covers external commands, webhook bodies, queued messages, stored record versions and cross-language contracts. Keep transport formats versioned; JSON Schema alone cannot represent every arbitrary runtime transformation. [S5], [S6]

Request-local Effect scopes manage resources and interruption. They do not replace a durable transaction or compensation record. A killed isolate cannot execute an in-memory finalizer. Avoid indefinite request fibers and tenant-specific authorization cached inside shared layers. A reusable runtime may hold stateless services; each invocation provides its authenticated actor and scope.

**DOs own business state. Workflows own execution sequencing.** Workflow steps invoke version-checked commands and retain receipts; they never bypass aggregates by editing D1 or writing arbitrary state. Do not introduce a second Effect workflow engine over the same process without deciding which engine owns recovery.

Within a DO transaction, validate the expected version, deduplicate the command, change state, and append outbox records. Perform provider calls outside that transaction. A resumable outbox drain delivers committed entries and marks acknowledgement; a crash after commit but before wakeup cannot permanently strand the operation. Queues are at-least-once delivery, and Workflow steps can retry, so consumers must deduplicate against durable operation identities. [S7], [S8]

Errors distinguish unauthorized access, stale approval, version conflict, unavailable slot, expired hold, provider rate limiting, provider failure and unknown outcome. Safe reads and qualified idempotent operations may retry. Ambiguous mutations reconcile before resubmission. Defects are reported rather than converted into successful empty results.

Long-lived offers and interviews outlast deployments. Version command/event schemas, record workflow protocol versions, use expand/contract storage changes and maintain readers for records produced by the previous release. Qualify the host's running-workflow upgrade behavior in tests. A code rollback is unsafe if it cannot read the state already written by the newer code.

## 9. Tenant isolation, realtime events and privacy

![Durable events, read models, realtime audiences and telemetry](./08-events.png)

Cloudflare-account ownership and application tenancy are different boundaries. A customer may have multiple business units or installations in one account. Derive tenant and environment from authenticated installation context, then enforce that scope in every DO lookup, command, projection query, R2 access, connector operation and subscription. Include it in idempotency identities. URL parameters and MCP arguments never establish tenant authority.

Candidate and staff authentication use separate audiences/policies. Cloudflare Access email OTP can authenticate permitted email addresses; access to a specific application remains an application authorization decision. [S26] Validate Access tokens through the documented mechanism and keep calendar OAuth distinct from staff login. [S9] Enforce current permissions at privileged command boundaries, not only when a page initially loads.

Events contain tenant/environment, aggregate ID, sequence, schema version, operation/attempt, causation, observation time and payload classification. Commit before broadcasting. Projection consumers detect duplicates and gaps and can rebuild from retained history. Retention and repair boundaries must be explicit: a realtime cursor older than retained history receives a fresh authorized snapshot and a new cursor.

`RoomDO` delivers candidate-safe and staff-safe schemas rather than a privileged payload hidden by the frontend. Joining, replaying and reconnecting all require authorization; revocation must also stop existing sockets. Hibernating WebSockets can reduce idle connection cost, but in-memory state must be reconstructed after wakeup. [S10] Browser disconnection never cancels a durable booking or offer operation.

General metrics use bounded dimensions such as service, release, operation type and connector class. Names, emails, resumes, salary, scorecard text and candidate IDs are excluded. Restricted audit records can retain needed subject references under access controls and retention rules. Redact before export; sampling is not redaction. Deletion/retention workflows cover aggregate records, projections, document versions, transcripts, backups and vendor copies according to the customer's configured obligations and holds.

## 10. Assisted customer-account installation

The installation wizard produces a concrete, reviewable resource and permission plan. It should be repeatable and resumable, with installation state stored independently of the browser.

First select the account, application domains, tenant model, region/data-location requirements, identity providers and initial administrative roles. Discover product availability, quotas, API permissions and integration reachability. Cloudflare tokens support scopes and restrictions, but endpoint compatibility must be checked rather than assuming one token works everywhere. [S11]

Next display the proposed Worker bundles, DO namespaces, queues, D1 databases, R2 buckets, workflows, bindings, retention and preview budgets. Separate bootstrap credentials from runtime credentials. Deploy the approved configuration, establish candidate/staff identity boundaries, configure email/calendar/signature/HRIS test installations, and register People/Atlas/Verify/Flightdeck endpoints. The wizard marks each delivery domain as native, bridge-owned, externally observed or awaiting transfer; connecting a provider never silently claims ownership of its resources.

Finish with an actual acceptance exercise: a fictional candidate applies to two roles, changes availability once, books an isolated interview, submits a test assessment, advances through an approved offer, and reaches a simulated onboarding receipt. Verify denied access, event replay and connector recovery. Show passed, failed and unavailable capabilities, with actionable repair instructions. Do not call the installation ready merely because its resources exist.

The resulting installation manifest records resource IDs, versions, configuration digests, credential scopes, tested capabilities and ownership. Upgrades produce an explicit change plan. Disabling an integration stops new effects while retaining enough receipts to reconcile outstanding operations.

## 11. Production-shaped datasets and environment branches

A useful preview contains realistic relationships, volumes, edge cases and asynchronous behavior without exposing real candidate information or contacting real people. A database copy alone is not a faithful or safe system branch.

Create a trusted data-preparation path separate from normal CI and deployment runners. It selects an authorized source consistency boundary, subsets related entities, transforms sensitive values, validates the result and publishes an immutable sanitized baseline. Ordinary preview jobs receive that baseline; they never receive production database credentials as a fallback.

Preserve referential relationships across candidates, applications, requisitions, bookings, scorecards and documents. Generate stable pseudonyms within the dataset scope, retain useful distributions, and replace free text and attachments deliberately. Masking visible PDF text is insufficient if metadata, embedded content or object keys still identify people. Prefer synthetic documents for common journeys and safe generated edge cases for rejection, withdrawal, accommodations and delayed provider responses.

Calendar fixtures preserve busy/free patterns, timezone boundaries and conflicts while removing titles, attendees and real provider identities. Shift dates coherently or use a controlled test clock. Email, calendar, signatures and HRIS use isolated sinks or approved test tenants. The connector boundary enforces this even if a bad fixture contains a real address.

Publish a dataset manifest containing schema versions, source watermark/consistency declaration, sanitizer digest, generation seed, object manifest, integrity results, forbidden-field checks and retention. Independent database snapshots do not become globally consistent merely because they share a label; disclose best-effort boundaries and validate the relationships required by the tests.

For D1, materialize a new database from a sanitized export/import path; Time Travel restores in place and is not a public branch/fork primitive. [S12] Export/import constraints must be checked for the selected schema. [S13] For PostgreSQL, Turso or other providers, use native branching only when its qualified adapter supplies the required semantics. Otherwise restore/copy a safe baseline. R2/S3 previews use independent buckets or tightly scoped manifests/overlays over immutable sanitized objects, with isolated writes and explicit deletion behavior.

Seed DOs through application-owned import protocols. Never replay production outboxes, OAuth grants, invitation identifiers or active offer operations. New environment identities, empty effect queues and test clock settings are part of the seed contract. DO recovery/PITR must not be described as a universal clone operation. [S14]

Each preview has a lease, ownership inventory, retention class, consumers and cleanup plan. Preview failure leaves the environment unready; it cannot fall back to production bindings. Teardown drains consumers, revokes credentials, cancels safe test effects and deletes only owned resources. Failed cleanup remains visible. A staging branch is a new environment manifest derived from an immutable approved baseline, not a mutable alias whose contents can drift unnoticed.

## 12. People, Atlas, Verify, Flightdeck and the ADLC

![Agent development lifecycle and full-system delivery](./09-delivery.png)

The ecosystem has explicit product authority. The agent development lifecycle supplies authorized intent, change scope and acceptance criteria, then consumes evidence to continue, revise or stop work. It does not gain deployment authority merely by producing code or requesting an MCP tool.

| Product | Owns | Boundary |
|---|---|---|
| Hire | Candidate identity, per-job applications, recruiting decisions and operational journeys | A candidate is not automatically an employee-directory record |
| People | Employee directory, reporting lines, groups and membership governance | Supplies canonical identities and membership references; never silently authorizes a release |
| Atlas | Engineering catalog, system blueprints, dependencies and accountable ownership | References versioned SystemSpec and release identities; does not own plan/apply or artifacts |
| Verify | System checks, execution evidence and pass/fail/inconclusive verdicts | Supplies evidence to Flightdeck; does not mutate deployment state to enforce a verdict |
| Flightdeck | Artifacts, typed desired state, compiler, plans, native state/reconciliation, environments, drift, rollout and recovery | Sole delivery command authority for the resource domains transferred to it |
| Worksample | Interview and assessment experience | Recruiting evidence remains scoped separately from software-release verification |

Atlas's blueprint describes catalog context and references the executable `SystemSpec`. Flightdeck validates and compiles the pinned specification into a desired-state graph and immutable release artifacts. This keeps engineering ownership discoverable in Atlas while making delivery behavior, approval and recovery coherent within Flightdeck. Catalog owner references resolve to People identities/groups; a command still requires a current authorized actor and the relevant approval policy.

| Contract | Producer and consumer | Required binding |
|---|---|---|
| Change intent / acceptance contract | ADLC → Atlas, Flightdeck, Verify | Requirement revision, owner, authorized scope, measurable acceptance |
| Identity and membership reference | People → authorized ecosystem consumers | Canonical person/group IDs, source revision and audience; no resumes, candidate evaluation or implied deployment permission |
| System blueprint / SystemSpec reference | Atlas → Flightdeck, Verify | Components, dependencies, accountable owners, bindings, API schemas and pinned desired-state revision |
| Release artifact manifest / native plan | Flightdeck → review UI, authorized agent, Verify | Executable digests, compiler/toolchain version, source provenance, dependency receipts, policy and expected state versions |
| Environment manifest | Flightdeck → Verify | Actual resource IDs, URLs, dataset generation, fidelity, exposure and effect sinks |
| Evidence bundle / verdict | Verify → Flightdeck, ADLC | Composition digest, test versions, observations, freshness, coverage and result |
| Release / recovery receipt | Flightdeck → Atlas, ADLC | Applied artifact/plan identities, native or bridge receipts, observed traffic, state lineage, gates, drift and recovery outcome |

Services may come from a monorepo or several repositories. Resolve changed roots and dependency closure against an explicit system graph. Shared libraries and schema changes can affect services whose directories were untouched. Build once and promote immutable outputs; do not regenerate deployment bytes after approval. Component candidates and the complete system release are separate identities.

Flightdeck release artifacts include Worker bundles, OCI references, Kubernetes manifests, native desired-state graphs and plans, migration-bridge assemblies/plans, dataset manifests and evidence references. `ArtifactDO` owns admission metadata, digest/provenance relationships, retention references and accepted release membership; large objects live in protected, content-addressed R2 or a qualified OCI/blob backend. Build jobs cannot alter an approved artifact in place. Verify owns the verification evidence contract, which Flightdeck consumes by immutable identity rather than editing its verdict. A Git or Cloudflare Artifacts integration is a source adapter qualified against documented repository semantics, not the release-state authority. Larger-repository support, proprietary branching behavior or a product called Flagship is not an assumed dependency.

The shared prototype URLs carry nonsensitive context such as `system`, `environment`, `release` and, where relevant, evidence, manifest and dataset references. They do not convey authorization or synchronize data. Unknown or mismatched context must not be presented as verified evidence. Production products exchange signed/scoped contracts and durable events through authenticated APIs. Their authorization boundaries remain separate even when installed into one account.

## 13. Flightdeck native delivery, compiler and migration bridges

![Compiler inputs, deployment owners and observed evidence](./10-adapters.png)

### 13.1 The intended replacement boundary

Flightdeck owns the delivery engine as well as its workflow. The steady-state native path is `SystemSpec → compiler → immutable artifacts → plan → approved operation → provider APIs → observed state`. Atlantis, Terraform/OpenTofu and cdk8s are not required for a domain that has completed native migration. This is a product and implementation target, not a claim that the current prototype already implements an engine. Atlantis already has coordination, API and realtime-log capabilities. [S15], [S16] Replacing Terraform also requires configuration semantics, dependency evaluation, state lineage, planning, drift and failure recovery; a provider RPC wrapper alone does not supply them. [S17]

The first qualified native targets should be the Cloudflare resources used by the platform and a bounded Kubernetes resource set. Expand coverage against a published resource/capability matrix. A provider being named in the architecture is not a promise that every resource type, migration, traffic feature or rollback is available.

### 13.2 Typed desired state and the SystemSpec compiler

`SystemSpec` is the primary authoring contract. It describes component identities, dependency/output references, desired resources, build inputs, bindings, environment overlays, state domains, data-seed requirements, exposure, rollout policies, verification contracts and deletion/recovery constraints. Effect Schema validates the versioned input. The Flightdeck compiler replaces the primary frontend role otherwise served by cdk8s: it lowers the typed specification into a deterministic resource graph and provider-specific desired objects, including Kubernetes manifests when needed.

Compilation runs without deployment credentials. Pin compiler, schema and resource-model versions; normalize values; reject invalid references and dependency cycles; record which outputs are unresolved until observation. Arbitrary network reads, ambient time or uncontrolled tool execution cannot silently alter an approved graph. User-supplied generators run as isolated build steps, and their exact output is admitted as an artifact. Resource secrets remain references resolved by an authorized broker at execution time, not plaintext embedded in plans or UI event streams.

Existing cdk8s output is an import/interoperability input during migration. cdk8s generates manifests rather than deploying them. [S18] Importing generated manifests does not automatically reproduce the semantics of arbitrary cdk8s code or take ownership from Helm, Argo, Flux or another controller. The native specification and observed ownership contract must be accepted before that frontend or controller is retired.

### 13.3 Durable delivery authorities

| Authority | Owns | Correctness boundary |
|---|---|---|
| `FlightPlanDO` / `FlightRunDO` | Immutable flight-plan revisions; pinned runs, leg attempts, clearance decisions/consumption and committed events | A flight plan is distinct from an infrastructure plan. Consumption and next-leg intent share the run transaction; a retry gets a new attempt |
| `ArtifactDO` | Immutable artifact admission, digests, provenance, release references and retention decisions | R2/OCI stores bytes; the DO records accepted identity. Mutable tags cannot substitute for approved digests |
| `PlanDO` | Desired graph revision, refreshed observations, diff, actions, replacements/deletions, policy and approval binding | Material artifact, input, dependency, policy or state changes invalidate the approved plan |
| `StateDomainDO` | Resource identities, ownership mode, native state lineage, versioned checkpoints, locks/fencing, drift and transfer status | One declared writer for each resource or explicitly partitioned field set; uncertain effects prevent unsafe takeover |
| `OperationDO` | Intent, step IDs, attempts, native/bridge receipts, known/unknown outcomes, compensation and recovery decisions | Persist before mutation; deduplicate receipts and reconcile ambiguity rather than inventing success or blindly replaying effects |
| `EnvironmentDO` | Actual environment composition, isolated resource inventory, dataset references, leases and cleanup | Failed provisioning or teardown stays visible; an unavailable preview cannot fall back to production |
| `ReleaseDO` | Artifact set, eligibility, observed cohorts, metric windows, promotion/hold and recovery state | Apply success, readiness, system verification and rollout acceptance are distinct receipts |

Large state snapshots and retained history use encrypted/restricted R2 objects with integrity-checked references; compact decisions, versions and outboxes stay with the authoritative DO. D1 remains a query projection. Native state is a Flightdeck model, not a renamed Terraform state file. A bridge-owned domain retains the original engine's state and locking semantics until handover; Flightdeck records that fact rather than pretending a normalized summary replaces the engine state.

Effect services implement admission, compiler/planner composition, policies and provider operations. Effect scopes bound resources to an invocation; fibers and generic retry schedules are not durable orchestration. Workflows checkpoint progression, while DO journals retain authoritative decisions and operation receipts. Typed failures distinguish validation/conflict, retryable read, definitive provider rejection, partial completion and unknown mutation outcomes. An automatic retry of an unknown create/apply is prohibited until the adapter has established a safe reconciliation path.

### 13.4 Native provider paths and explicit bridges

| Target | Intended Flightdeck-native path | Migration/interoperability boundary |
|---|---|---|
| Cloudflare | Provider APIs for qualified Workers versions, bindings and resources; explicit migration and routing operations | Wrangler and Alchemy programs remain pinned bridges until their resource/state ownership is transferred |
| Kubernetes / cdk8s | SystemSpec compiler produces desired objects; native observer/reconciler uses a declared field manager and resource inventory | Existing cdk8s manifests, Helm releases and GitOps configurations can be admitted as bridge inputs. Suspend or relinquish the old writer before native reconciliation |
| Terraform / OpenTofu | Replace HCL-driven graph, plan and state authority with accepted SystemSpec, native models and resource reconcilers | Run exact qualified engine artifacts with native backend locks/recovery until per-domain import and handover are accepted; no automatic universal HCL translation |
| AWS / CDK | Native AWS API adapters for qualified resources; a CloudFormation stack can itself be an explicitly managed provider resource | Preserve stack/child ownership, assets and operation receipts. CDK assemblies or custom resources require semantic migration rather than an assumed equivalent API call |
| Alchemy / Pulumi | Import accepted desired intent into supported SystemSpec resource types | Preserve program dependencies, secrets, state, preview/update and partial-failure semantics while bridge-owned |
| Helm | Native Kubernetes resources plus explicitly modeled lifecycle operations after qualification | Rendering chart YAML alone does not replace hooks, release history, values/schema handling or lifecycle behavior. Keep the Helm owner until those responsibilities are transferred [S19] |
| Vercel / other hosted platforms | Native provider API adapter for qualified deployment, environment, domain/alias and observation operations | Declare actual promotion, traffic split and recovery capabilities; do not advertise a universal blue/green primitive |
| Customer deployment type | Versioned resource schema and qualified native plan/read/apply/observe/delete/recover contract | A pinned CLI or engine may serve as a bridge. Missing capabilities remain explicit rather than fabricated by a uniform UI |

Native Flightdeck ownership does not replace a cloud service's internal controller. For example, Flightdeck can own a Kubernetes Deployment's declared fields while Kubernetes owns generated Pods, or own a CloudFormation stack resource while CloudFormation owns its children. The inventory records those relationships. A native resource adapter must define canonical identity, observed normalization, unknown/computed fields, update versus replacement, delete preconditions, readiness, import and recovery semantics. External drift produces a recorded diff; correction uses the applicable policy and approval, never an unreviewed blanket overwrite.

### 13.5 Go/Rust services and execution placement

| Implementation | Proposed responsibility | Placement |
|---|---|---|
| TypeScript Effect | Command/MCP admission, compiler orchestration, plan policy, resource adapters, rollout gates and event contracts | Workers; authoritative DOs; checkpointed Workflows |
| Go executor and observer | Scoped SDK/API work for private endpoints, native CLI bridges, process isolation, provider rate limits, signed job receipts, cancellation and recovery | Qualified Container/Sandbox jobs or customer-network runners; not a subprocess inside an ordinary Worker |
| Rust libraries or compute jobs | Canonical encoding/hashing, graph validation, resource-model/diff kernels when justified, streaming artifact and sanitized-data transformations | Pure Wasm-compatible kernels where suitable, or isolated native jobs for heavy work; never an independent state authority |

Public, bounded API operations can run directly from Workers. Private-network access, toolchains and heavier execution use the qualified Go path. Do not send deployment credentials to untrusted compiler/generator jobs. Separate the credential broker and approval/signature material from the tool workspace. A language choice does not by itself establish an isolation or durability guarantee.

The executor must persist job intent and recovery evidence outside an ephemeral process before it can report a mutation as safely recoverable. Container disks can be ephemeral. [S20] A recovery spool must survive the specifically supported host/process failures, with encrypted remote checkpoints and a documented failure policy. Bridge jobs must capture engine-native emergency state: OpenTofu can write recovery state locally after a failed remote-state write. [S21] If the spool or provider outcome is uncertain, quarantine the state domain rather than rescheduling an unobserved apply from scratch.

### 13.6 Planning, handover and recovery invariants

Approvals bind actor, action, environment, executable digest, compiler/engine/toolchain, inputs, dependency receipts, expected state/observation versions, destructive-change summary and policy. Recheck preconditions immediately before the relevant mutation. Cloud APIs do not provide a global snapshot or transaction; when drift or a new dependency value changes the plan materially, stop and produce a new approval artifact. A checksum alone cannot prove semantic equivalence or current authorization.

Persist intent before mutation. Lost acknowledgements become unknown outcomes until reconciliation proves success, failure or partial completion. Lease generations fence Flightdeck writes, but cannot cancel an already-issued provider call. Expired leases therefore do not automatically free a state domain for another writer. Cancel, observe and reconcile the previous operation before takeover; retain checkpoints and human recovery paths when the provider cannot disambiguate the outcome.

Transfer ownership per bounded resource domain: inventory and observe existing resources; pin/export the old configuration and state; pause the old writer and settle in-flight work; import native identities/state; produce an explainable no-op or approved-difference plan; verify dependent references; then accept the transfer receipt and remove the old writer's authority. Detaching old management must not destroy the resource. Preserve immutable lineage and recovery evidence. Failure before the transfer leaves the old owner authoritative; ambiguity during transfer blocks both from making new mutations until resolved.

For Kubernetes, API submission, field ownership, controller reconciliation, resource readiness and full-system verification remain separate observations. For every provider, traffic recovery is separate from data migration and external effects. A return to earlier code cannot erase a sent calendar invitation, reverse an irreversible schema migration or silently restore an old state file over new resources. These correctness contracts are the work required to make full replacement real.

### 13.7 Flight plans, legs, and clearance

Flightdeck organizes delivery as an immutable `FlightPlanRevision`, a pinned `FlightRun`, and separately recorded `LegAttempt` executions. Source, build, release, preview, deploy, verify, observe and publish are typed leg kinds. A validated DAG supports conditional branches, dependency fan-out/fan-in and bounded concurrency. The graph's flight plan is distinct from an exact infrastructure diff approved for a deployment leg.

Clearance belongs to the destination transition and names its predecessor legs. `auto` grants only on complete eligible evidence; `manual` also requires current authorized reviewers; `hybrid` allows policy-approved low-risk changes and requires reviewers for the declared higher-risk class. Failed, stale, missing or unknown mandatory evidence cannot be turned into a pass by a reviewer. Exact approval binds plan/run/attempt identities, immutable artifacts, target/config/data generation, policy, expected state versions and complete evidence windows. Consumption and next-leg intent share the FlightRunDO's local transactional boundary; state-domain acquisition and provider mutation remain durable follow-on operations.

A retry creates a new attempt and invalidates dependent clearance. Workflow events wake orchestration, which re-reads the run authority before progressing. Workflows' retryable steps and saga rollback support do not make external provider effects exactly once; Flightdeck retains explicit intent, unknown-outcome reconciliation and scoped recovery. [S7], [S28], [S29] The current Effect v4 Workflow module is marked unstable, so its adoption requires an explicit persistence and recovery owner. [S30]

A regional failure restores that region's recorded checkpoint; it does not rewind the plan into a previous region. Publication is a distinct leg with potentially irreversible external effects. Dataflare is the separate analytics/telemetry system and can supply evidence to Flightdeck. The earlier analytics product named `gmackie/flightdeck` was renamed Dataflare; the delivery product now uses Flightdeck.

The [complete Flightdeck flight-plan specification](./flightdeck-flight-plans.md) expands the record model, approval protocol, adapter contract, preview/data lifecycle, MCP and mobile/tablet behavior. The three additional diagrams cover [execution ownership](./11-flight-plan.png), [clearance](./12-clearance.png) and [regional recovery](./13-regional-recovery.png).

## 14. Progressive rollout, metrics and recovery

Use staged traffic or blue/green environments only where the adapter can control and observe them. Keep the stable and candidate artifact identities explicit. Validate preview journeys, then a pre-promotion environment, then bounded exposure and post-promotion observation. Kubernetes deployments can delegate traffic and analysis to established rollout controllers; the application does not need Kubernetes to use the same evidence contract.

For an adapter with verified weighted routing, an initial policy might progress through 5%, 25%, 50% and full exposure, requiring complete gate windows at each step. A blue/green path instead verifies the candidate environment before a controlled switch and keeps the previous compatible deployment available during observation. The adapter must report the actual routing state; requesting a weight or switch is not evidence that it took effect. Neither strategy publishes two independent authorities for the same live business records.

Multi-Worker ATS operations need version compatibility. Route an operation consistently where required, propagate the release/contract identity, and ensure old/new versions agree on commands, events and storage schemas. A DO namespace is not a disposable per-request database. Blue/green code routing does not safely fork live bookings, offers or seats. Production uses one declared state authority with compatible readers/writers unless a separately designed migration changes that authority.

The following numbers are **illustrative starting policies**, to be calibrated against customer load and provider behavior. They are not Cloudflare guarantees or production SLO commitments.

| Gate | Example evidence requirement | Pass / fail / inconclusive |
|---|---|---|
| Access and data isolation | All declared negative-access and preview-egress probes complete | Pass only with complete evidence; any confirmed unauthorized exposure fails; incomplete tests are inconclusive |
| Reservation and seat consistency | Check every synthetic booking/offer receipt plus sampled production invariants | Any confirmed duplicate capacity/seat consumption fails; missing participant receipts are inconclusive |
| Application error rate | Three 5-minute windows, at least 200 eligible requests each | Pass below 1% and no more than 0.5 percentage-point regression; confirmed breach fails; insufficient samples do not pass |
| Command acknowledgement | At least 200 measured accepted commands; stable comparison cohort | Example p95 ≤800 ms and ≤1.2× baseline; invalid comparison or stale input is inconclusive |
| Calendar completion | At least 30 qualified booking operations; provider outcomes separated | Example p95 ≤30 s and no unknown outcome older than 2 minutes; insufficient qualified traffic is inconclusive |
| Delivery backlog | Complete queue/outbox observations, each ≤60 seconds old | Example oldest actionable outbox item ≤60 s; missing observations pause promotion |

Synthetic transactions use test installations and cannot spam real candidates. Declare whether a gate uses synthetic, production or both populations; do not combine them into misleading sample counts. Provider outages remain part of user-visible health even when distinguished for diagnosis. No observed security violation is not proof of isolation; negative tests and capability checks provide separate evidence.

Gate evaluation records artifact/environment/cohort, window, minimum samples, thresholds, baseline, source freshness and termination reason. Missing, stale, interrupted or underpowered evidence is `inconclusive`. Only a complete pass promotes. Failures trigger the policy's bounded action; inconclusive results normally hold and request diagnosis, with an explicit timeout policy.

These example thresholds are operational budget gates, not statistical proof that a release caused a regression. Where automated comparison needs that stronger conclusion, specify the estimator, confidence/sequential-testing method and required power. Small customer cohorts may need longer observation and additional representative synthetic journeys rather than weakened sample requirements.

Cloudflare's managed OpenTelemetry export covers logs and traces, not Workers infrastructure/custom metrics. [S22] The initial metrics path uses redacted domain events and bounded counter/histogram batches, queue consumers and durable measurement windows, plus qualified provider/monitoring adapters. Declare dropped batches and coverage gaps. Restricted raw evidence stays in R2; D1 serves summaries. At larger scale, a customer metrics backend can replace storage without changing verdict semantics.

Recovery is independently observed. Traffic rollback does not undo database writes, invitations, signatures or provisioning. Use backward-compatible migrations, explicit compensations and manual review for irreversible business effects. Confirm stable traffic, compatible state, recovering backlog and restored journeys before declaring recovery complete. Hiring funnel outcomes and candidate judgments never become automatic infrastructure rollback metrics.

## 15. Mobile, tablet, diagnostics and MCP

The mobile site prioritizes an actionable inbox: booking conflicts, blocked approvals, evidence needing attention and releases awaiting decisions. Each card exposes the owner, exact object/release, state, age and reason. Decisions open a reviewable snapshot; a stale snapshot prompts refresh instead of applying an action to unseen changes. Tablet supports split views for schedules and operations; desktop adds topology, traces, dependency receipts, dataset lineage and detailed metrics.

Animate actual activity states—pending reservations, running checks and progressing rollouts—without inventing success. Show disconnected/replaying/stale states and respect reduced-motion preferences. A quiet screen can mean healthy, idle or missing telemetry; those must look different.

The built-in MCP server exposes the same authorized commands and schemas: list assigned tasks, propose slots, confirm a proposal, inspect a booking, submit one's permitted scorecard, inspect offer prerequisites and request reconciliation. Deployment tools separately inspect environments, request verification, review a release and request an authorized pause/recovery. Agent identity cannot inherit an omnipotent system actor.

Long operations return durable operation IDs and evidence resources. Retries preserve idempotency; tools cannot bypass approval by restating an action in natural language. Use the realtime/replay API for continuity instead of assuming an HTTP MCP request remains alive. The current Effect request-scoped MCP integration is a useful implementation candidate whose stability and subscription limitations require qualification. [S23]

Publish authentication metadata compatible with the chosen MCP transport. Issue audience-scoped agent credentials and independently authorize each tool/resource access; copied browser cookies or a cross-product administrative token are not the integration contract. Approval and signature material remain outside model-visible tool results unless a specific authorized operation requires them.

## 16. Implementation, migration and replacement acceptance

**Phase 1: foundations and installation.** Establish tenant/environment identity, aggregate command envelopes, Effect composition, outbox/replay, protected documents, installation manifests and connector operation receipts. Deliver a complete synthetic application/booking journey. Test crashes between intent, effect and receipt before expanding product breadth.

**Phase 2: operational recruiting core.** Implement requisitions/approvals, multiapplication candidate hub, scheduling pools and conflict recovery, interview sessions and private scorecards. Add import/export and administration. Pilot one real team with explicit source-of-truth boundaries and supervised integration reconciliation.

**Phase 3: offers, assessments and onboarding.** Add budget-bound seats, versioned offers, signature reconciliation, controlled assessment execution and HRIS/provisioning receipts. Exercise expired/superseded offers, delayed webhooks, concurrent seat consumption and unavailable providers.

**Phase 4: native full-system delivery.** Connect People ownership identities, Atlas blueprint references, Flightdeck artifacts/plans/previews and Verify evidence. Implement the typed SystemSpec compiler, ArtifactDO, PlanDO, StateDomainDO and OperationDO contracts; qualify the first native Cloudflare resource models and a bounded Kubernetes path. Publish sanitized baselines and exact release manifests. Existing cdk8s/Helm/Terraform and other engine bridges provide migration coverage while their domains remain explicitly legacy-owned. Establish pass/fail/inconclusive gates and recovery drills before enabling unattended promotion.

**Phase 5: authority transfer and ecosystem expansion.** Complete ATS workflow/record migration and, independently, transfer qualified delivery domains from legacy tools into Flightdeck-native authority. Exercise compiler equivalence, import/no-op plans, state-lineage continuity, interruption recovery and retirement of the old writer. Expand native resource coverage and optional bridges according to real customer requirements. A functioning bridge is useful migration support, but does not by itself satisfy native engine replacement.

ATS migration begins with inventory: IDs, stage mappings, consent/retention rules, documents, active interviews, offers and integration identities. Import a trial dataset with reconciliation totals and quarantine ambiguous identity matches. Preserve historical provenance without replaying notifications. Reconcile active bookings against external event IDs; do not create replacement invitations simply because the ATS changed.

Cut over by bounded cohort or requisition. Pause writes for that scope, drain/reconcile in-flight actions, import the final delta and transfer authority. Avoid independent dual writes. Keep the previous system available for authorized historical lookup until retention/export acceptance is complete. Recovery planning includes what can be reversed and which external effects already exist.

Acceptance requires reconciled record counts and references; successful candidate/staff journeys; denied-access tests; no duplicate invitations, offers or provisioning; observable recovery after interruption; approved retention/export behavior; trained operators; and documented ownership. Passing these criteria—not reaching a feature-count target—defines full replacement.

**Delivery replacement acceptance is separately observable.** A migrated system must meet the following checks:

1. The pinned SystemSpec compiles to reproducible desired-state and artifact digests, with a documented resource/capability scope and rejected unsupported inputs.
2. Planning, diff, refresh, state lineage, locking, drift detection and recovery operate through Flightdeck's native services. No Terraform/OpenTofu/CDK/cdk8s/Alchemy/Helm executable or legacy state backend is required for the domains declared native; explicitly delegated provider controllers remain visible.
3. Every resource or field set has one accepted owner and a transfer receipt where migrated. The former controller cannot continue writing after handover, and read-only legacy history is retained as required.
4. Approvals and verification evidence bind the exact plan, artifacts, dependency observations, state versions and policy. Changed material inputs, insufficient metrics or stale evidence block promotion.
5. Fault injection covers a provider success followed by lost acknowledgement, partial multi-resource apply, stale-runner takeover, interrupted state persistence, lost outbox wakeup, expired credentials and recovery after host loss. Unknown outcomes remain blocked until reconciled.
6. Full-system previews enforce binding/data/side-effect isolation; deployment and teardown preserve owned-resource inventory and surface orphaned resources or failed cleanup.
7. Rollout gates observe actual allocation and complete metric windows. Reverting traffic does not claim to reverse data or external effects; recovery obtains new evidence.
8. Operators can export/restore Flightdeck state and artifact provenance, rotate credentials and recover the delivery control plane without relying on the release currently failing. Self-hosted Flightdeck upgrades have an independently accessible bootstrap/recovery path.

The current static sites demonstrate navigation, artifacts and operation states, metrics, candidate journeys and local workflow behavior. They do not yet provide these durable backends, provider mutation APIs, a production SystemSpec compiler, authenticated cross-product receipts or a complete native plan/apply engine. Implementation readiness must be assessed against the acceptance checks, not inferred from an interactive screen.

## 17. Scale, cost and operational constraints

Cost is driven by application requests/CPU, DO contention and storage, workflow steps, queue traffic, D1 reads/writes, R2 documents/recordings/evidence, observability retention, optional native execution and external provider charges. Estimate from measured journeys: operations per application and booking, notifications per transition, document bytes, preview hours and concurrent assessments. Do not price from page views alone.

Apply per-tenant limits to preview count, dataset size, assessment concurrency, connector rate and artifact retention. Share immutable sanitized baselines where permitted; isolate writes. Keep transcripts and raw traces on shorter, deliberate retention than essential business audit. Workflows' operational retention is not the long-term audit store. [S24]

Hot schedules and heavily contested seats require bounded admission and clear conflict responses. Avoid fan-out across every person's DO for directory or calendar screens; query indexed projections, then validate proposed writes against current authority. Rebuild projections in batches, monitor lag and expose stale reads. Provider rate limits need per-installation budgets and fair queues so one bulk import cannot starve live bookings.

Define recovery objectives per data class, export/restore procedures, credential rotation and connector outage ownership. Rehearse isolation failure, missing metrics, provider timeout after success, stale runner takeover, lost outbox wakeup and corrupted projection recovery. Backups without a tested restoration and authority-transfer procedure are not a recovery plan.

## 18. Cloudflare requirements and optional future accelerators

| Product boundary | Required now | Useful future improvement, not an assumed dependency |
|---|---|---|
| Workers | Explicit bindings, authenticated service calls, deployment identity and compatible rollout configuration | Richer automatic full-system preview binding and compositional rollout support |
| Durable Objects | Aggregate transactions, journals, outboxes, ownership and application-controlled import/recovery | Portable branch/clone primitives with explicit identity, alarm, credential and side-effect semantics |
| D1 | Independent preview databases, indexed projections, migration and export/import qualification | Native branch/fork semantics suitable for large sanitized baselines |
| R2 / artifact storage | Immutable manifests, digests, access controls, retention and recovery evidence | Efficient safe overlays, provenance exchange and verified artifact replication |
| Cloudflare Artifacts / repository provider | Qualified Git snapshots, commit identity, monorepo dependency inputs and external artifact references; enforce current repository and push limits | Higher qualified limits and repository operations where documented and tested |
| Containers/Sandbox | Optional isolated native execution with proven recovery-storage behavior | Faster pools and stronger portable execution/credential controls |

Current Cloudflare Preview isolation has boundaries: a service binding targets the deployed Worker rather than another Preview, and a preview is not automatically an isolated copy of every dependency. [S25] Explicitly deploy and bind a complete environment graph when that is required. D1 Time Travel restores the existing database, while DO SQLite PITR restores an individual object's state; neither is the portable, sanitized whole-system branching contract required here. [S12], [S14]

Cloudflare Artifacts is a useful optional Git substrate, but its published limits currently specify 1 GB for repositories created on or after September 29, 2026, 10 GB for older repositories, 64 MiB per push and 32 MiB per file. [S27] Do not promise larger-monorepo hosting on the basis of an assumed roadmap. Detect size and object-count constraints during onboarding, retain a connector to the customer's existing source host, and store large immutable build outputs in the qualified blob/OCI backend. Monorepo dependency discovery and full-system environment composition belong to the platform independently of the source host.

Installation and adapter conformance tests must verify the actual behavior used by each customer. Provider-neutral contracts allow future platform improvements without making today's product contingent on an unannounced roadmap. Flagship is an unqualified optional integration until its product/API contract and the customer's need are established.

## Source appendix

Sources support specific current-product statements; aggregate design, service boundaries, workflow protocols and numerical gates above are proposal decisions. Consult current limits and selected versions again during implementation. Each source is summarized narrowly rather than reproduced.

| Ref | Primary source | Relevance |
|---|---|---|
| S1 | [Effect 4.0 release](https://effect.website/blog/releases/effect/40) | Released core and stability distinctions |
| S2 | [Google Calendar event creation](https://developers.google.com/workspace/calendar/api/guides/create-events) | Caller-generated event identities |
| S3 | [Microsoft Graph event creation](https://learn.microsoft.com/en-us/graph/api/user-post-events?view=graph-rest-1.0) | Event creation and transaction identity |
| S4 | [Cloudflare Sandbox security](https://developers.cloudflare.com/sandbox/concepts/security/) | Native execution trust boundaries |
| S5 | [Effect services](https://effect.website/docs/v4/requirements-management/services) | Service composition |
| S6 | [Effect Layers](https://effect.website/docs/v4/requirements-management/layers) and [Schema conversion](https://effect.website/docs/v4/schema/json-schema) | Dependency composition and wire schema limits |
| S7 | [Cloudflare Workflows rules](https://developers.cloudflare.com/workflows/build/rules-of-workflows/) | Retryable steps and idempotency |
| S8 | [Cloudflare Queues delivery guarantees](https://developers.cloudflare.com/queues/reference/delivery-guarantees/) | At-least-once delivery |
| S9 | [Access OTP](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/) and [JWT validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) | Authentication and identity verification |
| S10 | [DO WebSocket guidance](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) | Hibernation and reconnect considerations |
| S11 | [Cloudflare API token creation](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) | Installation permissions |
| S12 | [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) | Restore semantics and branching distinction |
| S13 | [D1 import/export](https://developers.cloudflare.com/d1/best-practices/import-export-data/) | Baseline materialization constraints |
| S14 | [DO SQLite storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) | Storage and PITR boundary |
| S15 | [Atlantis API workflows](https://www.runatlantis.io/docs/using-atlantis.html) | Existing orchestration capabilities |
| S16 | [Atlantis realtime logs](https://www.runatlantis.io/docs/streaming-logs) | Existing streaming capabilities |
| S17 | [Terraform Core and plugins](https://developer.hashicorp.com/terraform/plugin/how-terraform-works) | Engine versus provider responsibilities |
| S18 | [cdk8s overview](https://cdk8s.io/docs/latest/) | Manifest synthesis versus deployment |
| S19 | [Helm hooks](https://helm.sh/docs/topics/charts_hooks/) | Native lifecycle semantics |
| S20 | [Cloudflare Containers FAQ](https://developers.cloudflare.com/containers/faq/) | Native runtime and persistence constraints |
| S21 | [OpenTofu state backends](https://opentofu.org/docs/language/state/backends/) | Backend failure and emergency state recovery |
| S22 | [Workers OpenTelemetry export](https://developers.cloudflare.com/workers/observability/opentelemetry-export/) | Logs/traces versus metrics export |
| S23 | [Effect MCP API](https://effect.website/docs/v4/api/effect/ai/McpServer) | Request-scoped MCP implementation candidate |
| S24 | [Cloudflare Workflows limits](https://developers.cloudflare.com/workflows/reference/limits/) | Runtime and retained execution constraints |
| S25 | [Workers Preview resources](https://developers.cloudflare.com/workers/previews/resources/) | Preview isolation boundaries |
| S26 | [Access one-time PIN](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/) | Candidate email authentication option |
| S27 | [Cloudflare Artifacts limits](https://developers.cloudflare.com/artifacts/platform/limits/) | Current repository, push and file-size constraints |
| S28 | [Workflows retries and rollback](https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/) | Saga compensation and its failure/retry behavior |
| S29 | [Workflows events](https://developers.cloudflare.com/workflows/build/events-and-parameters/) | Durable waits and events, used as wakeups rather than approval authority |
| S30 | [Effect v4 Workflow](https://effect.website/docs/v4/api/effect/workflow/Workflow) | Unstable module and explicit durable-execution ownership |

[S1]: https://effect.website/blog/releases/effect/40
[S2]: https://developers.google.com/workspace/calendar/api/guides/create-events
[S3]: https://learn.microsoft.com/en-us/graph/api/user-post-events?view=graph-rest-1.0
[S4]: https://developers.cloudflare.com/sandbox/concepts/security/
[S5]: https://effect.website/docs/v4/requirements-management/services
[S6]: https://effect.website/docs/v4/schema/json-schema
[S7]: https://developers.cloudflare.com/workflows/build/rules-of-workflows/
[S8]: https://developers.cloudflare.com/queues/reference/delivery-guarantees/
[S9]: https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
[S10]: https://developers.cloudflare.com/durable-objects/best-practices/websockets/
[S11]: https://developers.cloudflare.com/fundamentals/api/get-started/create-token/
[S12]: https://developers.cloudflare.com/d1/reference/time-travel/
[S13]: https://developers.cloudflare.com/d1/best-practices/import-export-data/
[S14]: https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
[S15]: https://www.runatlantis.io/docs/using-atlantis.html
[S16]: https://www.runatlantis.io/docs/streaming-logs
[S17]: https://developer.hashicorp.com/terraform/plugin/how-terraform-works
[S18]: https://cdk8s.io/docs/latest/
[S19]: https://helm.sh/docs/topics/charts_hooks/
[S20]: https://developers.cloudflare.com/containers/faq/
[S21]: https://opentofu.org/docs/language/state/backends/
[S22]: https://developers.cloudflare.com/workers/observability/opentelemetry-export/
[S23]: https://effect.website/docs/v4/api/effect/ai/McpServer
[S24]: https://developers.cloudflare.com/workflows/reference/limits/
[S25]: https://developers.cloudflare.com/workers/previews/resources/
[S26]: https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/
[S27]: https://developers.cloudflare.com/artifacts/platform/limits/

[S28]: https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/
[S29]: https://developers.cloudflare.com/workflows/build/events-and-parameters/
[S30]: https://effect.website/docs/v4/api/effect/workflow/Workflow
