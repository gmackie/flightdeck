# Flightdeck: deprecating Atlantis, Terraform and OpenTofu with verifiable guarantees

**Status:** proposed architecture and qualification requirements; no production retirement is authorized by this document.

**Research date:** December 6, 2026, America/Detroit.

**Implementation baseline:** main [`d0184d4`](https://github.com/gmackie/flightdeck/commit/d0184d4c36ded0e426714ed8bb8d67f8a2e76636); draft [PR #69](https://github.com/gmackie/flightdeck/pull/69) at [`08e8c2d`](https://github.com/gmackie/flightdeck/commit/08e8c2d23377120e9fc04f940b1da3bf3d1c995a).

**Companions:** [replacement gap analysis](2026-12-06-flightdeck-replacement-gap-analysis.md), [machine-readable qualification ledger](flightdeck-deprecation-qualification.json), [prototype control contract](../prototypes/flightdeck/docs/control-store-contract.md).

**Direction update:** the [OpenTofu replacement decision](2026-12-06-flightdeck-opentofu-replacement.md) makes a Flightdeck-owned, initially OpenTofu-derived Go engine the primary deliverable. Legacy CLI runners are optional migration/reference tools. The two retirement tracks below describe distinct proof obligations, not a mandatory bridge-first build sequence.

## 1. Decision and boundaries

Build a Flightdeck-owned resource engine and authoritative delivery controller. Flightdeck will own planning, provider coordination, state, apply/observation and recovery, initially reusing a provenance-preserving OpenTofu semantic core. Retire the incumbent engine for each resource family only after lifecycle, state, migration and failure-recovery qualification. Native development and new-target qualification do not require first deploying a wrapper around an upstream CLI.

These are separate accomplishments:

| Retirement claim | What Flightdeck must replace | What may remain |
| --- | --- | --- |
| Atlantis retired for a target | SCM selection, workflow scheduling, review reservations, exact plan handoff, approval and policy enforcement, runner access, operational evidence | Existing Terraform/OpenTofu binary, providers, HCL, modules, backend and backend lock |
| Terraform/OpenTofu product and CLI replaced | Flightdeck ships and maintains its own qualified engine and interfaces | Audited derived code and separately qualified provider plugins; upstream executables are optional migration/reference tools |
| Native lifecycle management qualified | Planning, resource graph, identity, persistent state, provider behavior, refresh, import, replacement, deletion, recovery | Supported provider processes or native API adapters, each under an explicit capability profile |
| Existing HCL runs unchanged | Language evaluation, modules, instance addressing, provider aliases, validations and supported language features, in addition to lifecycle semantics | An intentionally supported HCL frontend |
| Full-system delivery qualified | Preview isolation and data safety, actual integration tests, rollout observations, traffic changes and recovery | Specialized deployment controllers behind declared ownership boundaries |

**Recommendation:** preserve the derived core's supported HCL semantics and add Effect authoring through a qualified configuration/intent boundary. Configuration, provider, state and saved-plan compatibility have separate profiles. Replacing Terraform with an unmodified OpenTofu executable is a possible migration step, but does not complete this product goal. Calling a CLI from a Worker, producing a JSON diff, or displaying a provider logo does not establish engine replacement.

A **flight plan** is the reusable pipeline definition; a **flight** is one run; a **flight leg** is a stage. A sealed **resource change plan** is the executable set of infrastructure decisions for a particular target and state revision. Clearance between legs references the relevant change plan and evidence. These objects need separate identities in the API and UI so an approval of a pipeline definition cannot be mistaken for approval of every future change.

Retirement is scoped to a target and capability profile. A claim must name the engine, adapter/provider version and digest, resource types, operations, account/region constraints, ownership mode, evidence and limitations. There is no meaningful organization-wide completion percentage until the actual inventory is known.

All requirements below are proposed unless the implementation audit explicitly identifies working code. The ledger contains **28 unqualified gates**, with empty qualification evidence; existing unit or prototype tests are not silently promoted into production certification.

## 2. What is actually implemented

Main contains the interactive prototype and existing analytics/lifecycle applications. It does not contain the delivery backend in PR #69. The prototype simulates changes, provider qualification, recovery, metrics and MCP interactions locally. Main's separate lifecycle MCP server serves analytics/process investigation; it is not the delivery control plane. [I1][I2]

The draft backend has useful foundations: immutable flight DAG revisions, subject-bound clearance, distinct reviewers and freshness, optimistic concurrency, idempotent commands, SQLite DO persistence, durable intent, an outbox and a private executor protocol. HTTP and eleven MCP tools use one Effect `DeliveryService`. [I3][I4][I5]

| Area | Evidence in the pinned draft | Missing for retirement |
| --- | --- | --- |
| Plans and clearance | Exact flight/leg/attempt subjects and predecessor evidence; required verification for deployment/publish legs | A trusted environment-policy catalog establishing minimum checks, quorum, allowed execution capabilities and exceptions |
| Authority | Authenticated calls and workspace-level policy resource mapping | Environment/action/resource boundaries and canonical physical ownership across workspace aliases |
| Execution | Durable claim before initial executor POST; later readback of the same operation | A real isolated executor, provider credentials, durable provider effects and qualified real-account behavior |
| State | Flight, approval and operation state | Infrastructure resource state, diff/planner, private provider state, import/move/replace/delete semantics |
| Artifacts | Digest-shaped references and receipt validation | Verified object bytes, provenance, signing policy, confidentiality, retention and restore |
| Recovery | Unknown effects hold; retry can follow confirmed no-effect failure | A supported path to repair an effectful failed operation and release its retained authority |
| Automation | An `auto` clearance mode removes manual reviewer requirements | Automatic ready-leg evaluation and dispatch under policy; a readiness controller is still needed |
| Scheduling and events | Polling and transactional outbox | Fair due-time scheduling, independent event delivery, bounded history, pagination and authenticated push subscriptions |

The current pump selects the oldest twenty unresolved operations and polls them sequentially before processing outbox events. Twenty indefinitely unresolved operations can starve the next operation; slow readback can delay event delivery. Run records and cached responses also need explicit size and retention bounds. These are code-path findings, not load-test results. [I6]

PR #69's `delivery`, `check` and `pack-smoke` checks passed at the audited head. Its workerd integration test exercises actual SQLite DO persistence and restart, but identity, policy, Verify and the executor are fixtures. It does not establish provider mutation safety, real credential isolation or production recovery. The draft Wrangler configuration has two DO namespaces and no D1 or R2 binding. [I7][I8]

## 3. Compare against the configured baseline

The migration wizard must capture the installed Atlantis and engine versions, effective central configuration, repository overrides, VCS protections, hooks, providers, backends and permissions. Current documentation is a research baseline; older installations and custom workflows can behave differently.

| Existing behavior | Consequence for Flightdeck |
| --- | --- |
| Atlantis reserves a repository directory/workspace for a PR. Terraform backend locking is a separate control. Current Atlantis also fails closed if its global apply-lock check cannot reach its backend. [A1] | Preserve review reservation, state locking and emergency stop as separate authorities. |
| Atlantis hashes built-in saved plans and rejects a modified artifact. All-custom `run` planning does not receive that protection; older unhashed plans retain legacy behavior. [A2] | Mandatory executable-artifact integrity must cover every qualified adapter, with explicit exceptions for unqualified workflows. |
| Current experimental Atlantis API apply first plans, then applies eligible projects; one project's pre-apply error need not prevent other eligible plans. [A3] | `create_plan` and `dispatch_reviewed_plan` are different commands. A convenience API cannot silently replace reviewed decisions. |
| `approved`, `mergeable`, `undiverged` and policy requirements are configurable. State removal currently must satisfy both apply and import requirements. [A4] | Import effective requirements, including administrative operations, rather than assuming a universal approval rule. |
| Repository workflows can execute code. Central Atlantis configuration controls permitted overrides. A malicious provider or external data source can execute during planning. [A5][A6] | The proposed change cannot authorize its own runner, credentials, policy relaxation or secret access. Planning needs isolation too. |
| Atlantis has monorepo project selection, dependency/order controls and optional policy checks. [A7][A8][A9] | Preserve affected-project discovery and targeted-command dependency semantics; do not regress them behind a better UI. |
| Terraform's backend lock depends on backend support and configuration. Partial apply does not automatically undo completed changes. [T1][T2] | Explicitly qualify locking and recovery; do not promise transactions across providers. |

Terraform's provider lockfile does not lock remote module selections. Sensitive-value redaction does not remove those values from plans or state. OpenTofu encryption does not prevent replay of an older authentic plan or state snapshot. Integrity, secrecy and freshness therefore require different controls. [T3][T4][T5]

Terraform already offers an MCP server for registry and HCP Terraform/Terraform Enterprise interactions. The competitive claim should be an integrated, provider-independent delivery and recovery experience, with stronger visible evidence, not merely MCP availability. HCP/Terraform Enterprise features should be inventoried separately if a customer uses them; CLI replacement does not automatically replace a managed platform's policy, registry or run services. [T6]

## 4. The assurance contract

### 4.1 One execution subject, two kinds of evidence

An immutable execution envelope binds:

- Tenant, system, environment and canonical target/ownership identity.
- State lineage/revision, ownership generation and relevant remote preconditions.
- Exact source and merge tree, build recipe, compiler/engine, adapter/provider binaries and module/dependency closure.
- Executable saved-plan or native change-set digest and its schema version.
- A redacted review representation generated from that executable artifact, with its own digest.
- Plan-significant input/secret-version references, never raw secret material in the public envelope.
- Artifact identities, accepted specification and Verify evidence subjects.
- Trusted policy revision, clearance scope, quorum/exception requirements and expiry.

The plan service seals the executable artifact before deriving the review representation. The clearance service approves that sealed subject. At dispatch, the authority rechecks current permissions, ownership, state and relevant observation freshness. A mismatch yields a structured stale/denied result and a new review path. There is no silent replacement plan.

That rule allows legitimate refinement: Terraform providers can plan again during apply as previously unknown dependency values become known. A native engine must enforce consistency with the approved known values and typed unknown constraints, rather than banning every apply-time planning call. [T7][T8]

Separate **entry evidence** from **ongoing rollout evidence**. Entry evidence authorizes a defined change. Live metric samples determine whether to advance, hold or recover under the approved rollout policy. Rehashing every sample into a reusable plan identity would make the model unusable; treating old samples as indefinitely valid would make it unsafe.

### 4.2 Distinct authorities

Authentication identifies an actor. Authorization permits a specific action on a target. Source approval accepts code. A policy decision establishes admissibility or a scoped exception. Clearance approves an execution subject. A dispatch capability authorizes one bounded operation.

Auto-clearance produces an auditable decision with a policy revision and evidence. It is not an absent decision. Agent recommendations can explain risk or propose checks; they do not create authority. An MCP argument such as `approved: true`, a model-authored policy result, or a user-supplied actor ID is never accepted as proof.

Use Nathan for identity/group context, Gatekeeper for scoped authorization and OpenApproval for independent human approval evidence. The server resolves current evidence from these systems. An accepted specification in Atlas or Source is immutable evidence only after the configured acceptance authority has established it. Confluence can supply catalog/document content; being documentation does not make that content an approval authority.

### 4.3 Three separate locks

| Control | Identity and purpose | Does not establish |
| --- | --- | --- |
| Review reservation | Repository/project/workspace and change proposal | Exclusive cloud ownership |
| State lock | Canonical backend and state cell | Absence of another state file or controller managing the same object |
| Mutation ownership | Provider account/location and physical scope, generation, active operation | Provider-side fencing unless the provider or credential boundary enforces it |

The registry must detect aliases across repositories, workspaces and environments. Resource scopes can be hierarchical: an account-wide configuration mutation can conflict with a narrower resource operation. Canonicalization and overlap arbitration use an authoritative conflict domain independent of caller-selected workspace or state-cell IDs. A registry DO can serialize claims for a canonical provider-account or cluster domain, including parent/child scopes and provisional names before a provider assigns an object ID; D1 discovery cannot arbitrate them. Two separate state cells racing claims must reach the same authority. Different installations sharing a target need a shared enforced broker or proven disjoint capabilities; an installation-local lock cannot qualify that collision away.

The adapter declares its write set and conflict domain. Each qualification profile identifies which restrictions are enforced by provider IAM, conditional APIs, a mutation gateway or the trusted executor, and which depend on trusted provider behavior. A sealed plan plus a broadly scoped credential does not prevent a compromised provider from issuing other permitted calls. Test an unplanned operation inside the otherwise permitted account/namespace. A profile requiring unenforceable exact write restrictions remains unsupported at that assurance level. Dynamically discovered writes outside the approved scope require a new plan.

A DO epoch alone cannot stop an already issued HTTP request or a rogue process holding independent cloud credentials. Use provider compare-and-set or request idempotency where supported, short-lived scoped capabilities where available, and explicit single-writer operational controls elsewhere. An ownership handoff waits for ambiguous prior effects to be reconciled. A negative read alone may not prove that an earlier request still in flight cannot commit. R2 itself documents this distinction. [C2]

An unchanged backend state revision also does not prove unchanged cloud resources. A bridge adapter reports observation coverage and the remaining time-of-check race; only a qualified remote precondition or enforced writer boundary supports a stronger claim. Never label an unobservable field as verified.

### 4.4 Policy is administered separately from changes

Production policy selects mandatory checks, allowed recipes/providers, credential scope, reviewer separation, deletion protections, permitted time windows, telemetry coverage, exception rules and budget limits. Repository intent can propose stricter conditions. Relaxing the governing policy requires a separate authorized change to the trusted policy catalog.

Policy results are `pass`, `deny`, `exception`, `error`, `not_evaluated`, `stale` or `expired`; they are not one boolean. Exceptions bind particular findings and targets, an authorized issuer, reason and expiry. Required evidence that is skipped, unavailable or malformed cannot become a pass. Current source membership and authorization must be checked again before dispatch, including for automatic advancement and queued operations.

## 5. Cloudflare-native architecture

The following is the proposed architecture, not the current Wrangler deployment.

```mermaid
flowchart TD
  subgraph Entry[Entry and evidence]
    UI[Mobile and web cockpit]
    MCP[MCP server]
    SCM[Source and SCM events]
    EV[Verify and Dataflare]
  end
  API[Effect command and query services]
  POLICY[Nathan, Gatekeeper and OpenApproval]
  subgraph Authority[Durable authority]
    FL[Flight coordinator DO]
    REG[Canonical ownership registry DO]
    TARGET[Target and state authority DO]
    JOURNAL[Operation journal and outbox]
  end
  BROKER[Credential and capability broker]
  RUNNER[Isolated Go engine job]
  ENGINE[Flightdeck-owned resource engine]
  PROVIDER[Qualified provider host and adapters]
  CLOUD[Provider APIs and external controllers]
  BLOB[R2 plans, artifacts and checkpoints]
  PROJ[D1 fleet projections]
  HUB[Authorized realtime hub]
  UI --> API
  MCP --> API
  SCM --> API
  EV --> API
  API --> POLICY
  API --> FL
  FL --> REG
  REG --> TARGET
  TARGET --> JOURNAL
  TARGET --> BROKER
  BROKER --> RUNNER
  RUNNER --> ENGINE
  ENGINE --> PROVIDER
  PROVIDER --> CLOUD
  RUNNER --> TARGET
  RUNNER --> BLOB
  TARGET --> BLOB
  JOURNAL --> PROJ
  JOURNAL --> HUB
  HUB --> UI
  PROJ --> API
```

Cloudflare DO storage is transactional and strongly consistent within an object. It is suitable for admission, current ownership and operation journals. It does not provide a distributed transaction across multiple DOs, R2 and provider APIs. [C1]

Choose a state cell as the unit that owns a conditional state revision and writer admission. A flight spanning cells collects bounded reservation receipts and advances a saga. Each cell revalidates its own dispatch. Cross-cell failure is represented as partial completion and recovery; there is no global all-or-nothing apply claim. Avoid a global singleton DO. Partition by real ownership domains while retaining tenant-scoped policy and fair quotas.

| Boundary | Initial implementation | Responsibility |
| --- | --- | --- |
| `delivery-api` | Effect/TypeScript Worker | Shared schemas, authenticated UI/API/MCP commands, evidence resolution and typed failures |
| `flight-authority` | SQLite DO | Flight revisions, clearances, dependency admission and durable high-level outcomes |
| `ownership-registry` | SQLite DO per canonical conflict domain | Cross-cell and hierarchical scope claims, alias resolution and controller transfer |
| `target-authority` | SQLite DO | Canonical ownership, state revision, write-set reservation, operation journal and conditional commits |
| `artifact-service` | Worker plus R2 | Immutable-addressed plans/manifests/state/log segments, byte verification, confidentiality and retention |
| `credential-broker` | Worker plus provider-specific identity integrations | Capability issuance and revocation policy; no user/agent access to broad provider credentials |
| `flightdeck-executor` | Go in an isolated container/VM or customer runner | Flightdeck engine/provider process isolation, job identity, network controls, durable effect/readback protocol and streamed logs; optional legacy jobs are explicitly labeled |
| `qualification-worker` | Go test runner plus Effect evidence service | Real-account scenarios, crash/fault injection and signed/versioned qualification results |
| `resource-engine` | Flightdeck-owned Go core derived from pinned OpenTofu; Rust only at separately justified boundaries | Preserved typed evaluation, resource graph, provider consistency and state migration behind a new machine interface |
| `projection-and-events` | Workers, Queues, D1 and realtime DOs | Rebuildable fleet views, authorized subscriptions, replay and lag reporting |

The first systems-language investment is the Flightdeck-owned Go engine and its isolated provider host. Reuse the stable semantic implementation while porting backend freshness, locking and persistence obligations into the new facade. A direct core call alone does not inherit the surrounding CLI/backend safeguards. Rust remains a candidate for a measured planner/codec boundary after qualification. All engine implementations use versioned commands and receipts, not an independent route to overwrite authoritative tables.

A customer install should offer a declared runner location: a qualified Cloudflare execution product where its isolation/network/persistence capabilities fit, or a customer VM/Kubernetes runner. Cloudflare-native control does not require pretending every existing deployment tool runs inside a Worker. Outbound runner polling can avoid opening inbound access, but it still requires authenticated jobs, bounded leases and replay protection.

### 5.1 Artifact and state commit protocol

For a native state commit, establish a durable upload/reference pin, upload encrypted, content-addressed bytes, then verify the object and checksum through a direct authenticated storage path. Conditionally commit the new pointer, state revision and operation receipt inside the state authority transaction. Reference management must retain the object from verification through pointer commit and its required recovery lifetime; garbage collection cannot race a pending pin. Failed conditional commits leave blobs eligible for later reclamation only after active pins and retained references are resolved. A committed pointer must never refer to a planned-but-unverified upload. Ambiguous storage operations use their qualified conditional-write/readback semantics. [C2]

R2 supports retention rules that prevent overwrites/deletion while active, but administrative control over those rules remains a separate trust boundary. Content-addressed names and bucket locks do not independently prove tamper-proof audit against a compromised account administrator. Use independent custody or an external digest witness when that threat is in scope. Do not serve sensitive plans/state through a public cached domain. [C2][C3]

For an **optional legacy migration profile**, the existing backend remains authoritative. Flightdeck stores corresponding plans, receipts and checkpoint references without introducing a second state writer. A runner must securely capture emergency state if persistence fails, and enter recovery before another operation proceeds. Terraform documents this local recovery-file behavior. Native profiles need the equivalent recovery obligation through their qualified state-manager contract; legacy-runner implementation is not their prerequisite. [T9]

D1 holds inventory, search, dashboards and qualification projections. Those views can lag and must show their watermark. Mutation admission reads the authority, not a green tile in a projection. Queues are at-least-once, so projectors and subscribers deduplicate by event ID and aggregate sequence. [C4]

### 5.2 Failure model

```mermaid
stateDiagram-v2
  [*] --> Planned
  Planned --> Cleared: admissible subject
  Cleared --> Admitted: fresh authority and preconditions
  Admitted --> Submitted: durable intent
  Submitted --> Observing: acknowledged
  Submitted --> Unknown: response lost
  Unknown --> Observing: effect found
  Unknown --> FailedNoEffect: no effect proven
  Observing --> StateCommitted: durable result
  Observing --> PartialStateRecorded: some effects succeeded
  Observing --> StatePersistenceBlocked: checkpoint failed
  PartialStateRecorded --> RecoveryRequired: residual work
  StatePersistenceBlocked --> RecoveryRequired: emergency state retained
  StateCommitted --> Monitoring: convergence verified
  Monitoring --> Succeeded: health gates pass
  Monitoring --> Held: insufficient evidence
  Monitoring --> RecoveryRequired: rollback policy
  Held --> Monitoring: valid evidence
  RecoveryRequired --> RecoveryPlanned: current state observed
  RecoveryPlanned --> Admitted: separate recovery clearance
  FailedNoEffect --> Planned: reviewed retry
```

The journal records intent, request issuance, provider acknowledgment, observed effects and state persistence separately. Before retrying an ambiguous create, the adapter must use an operation lookup, a safe idempotency key, a qualified observation procedure or manual reconciliation. An exit code, timed-out lease or process kill does not prove absence of effects.

Persist successful partial results even when a later resource fails. If checkpoint persistence fails, retain encrypted emergency state and available effect receipts, quarantine the affected scope, and reconstruct any unresolved result through provider readback. Recovery admission requires the relevant partial state to be reconciled; it cannot simply retry the original plan from the old checkpoint.

Cancellation has explicit stages: stop future dispatch, request interruption, observe outstanding effects, reconcile state. A cancelled MCP task or closed browser does not revoke an already accepted provider request. The original flight remains failed or cancelled even if a distinct recovery operation later succeeds. Current Atlantis cancellation similarly does not interrupt the already-running process. [A10]

### 5.3 Customer installation and bootstrap

The assisted wizard first inventories the account, existing controllers, required runner capabilities, data location and identity policy. It then produces a reviewable installation plan with the exact Worker/DO/D1/R2/Queue resources, credential permissions, external runner requirements, retention, encryption-key custody and recurring resource costs. Do not grant broad administrator access merely because an adapter is enabled.

Install the control plane with an explicit initial owner and default-deny access, bind Nathan/Gatekeeper/OpenApproval or the customer's qualified equivalents, provision restricted artifact storage, enroll a runner, and run a disposable qualification flight. Production targets remain pending until their permissions and applicable gates are established. The current hosted prototype's owner-only policy is preserved.

The installer and control-plane updater need their own signed/versioned release and migration path. Keep a separately authenticated recovery authority so a broken Flightdeck release cannot be the only mechanism permitted to repair Flightdeck. Scope that authority narrowly and audit its use. Rehearse upgrade interruption, key rotation and restoration before enabling unattended control-plane updates.

## 6. Security and validation work required

The relevant threats are a malicious change author, compromised provider or build dependency, compromised runner, overprivileged operator, cross-tenant reference, external controller, forged/replayed event, prompt injection in logs/docs, and restoration of stale authority.

SCM ingress verifies provider-supported webhook authentication before accepting an event, binds it to the configured installation and immutable repository identity, and deduplicates delivery IDs. Events trigger resolution of current source and actor facts through the trusted integration; payload-supplied approvals and permissions are not authority. Normalize and constrain repository/ref/path selectors before checkout. Replayed or reordered events cannot resurrect old plans or clearances, and a later loss of actor permission is enforced at admission. Authentic delivery alone is not authorization to deploy. [A11]

| Surface | Required control | Qualification attack |
| --- | --- | --- |
| Planning | Ephemeral isolated filesystem/process boundary; trusted provider/module pins; restricted egress and metadata access | Malicious provider/external source attempts credential theft, SSRF, path traversal and cross-project reads |
| Credentials | Distinct plan/apply capability profiles; scoped target/action; bounded lifetime; provider limits documented | Read-only plan credentials attempt exfiltration; old runner continues after ownership change |
| Artifact review | Review generated from sealed bytes; independent raw-data ACL; renderer escaping and redaction | Reviewed diff differs from executable artifact; log/plan content attempts markup or tool-instruction injection |
| Policy | Trusted administrative revision and server-resolved evidence | PR changes its own required checks, approval mode or permitted runner |
| Admission | Current actor/delegation, target, state, ownership, evidence and policy checks | Approval reused after source change, group revocation, timeout or state revision advance |
| Extension hooks | Declared filesystem/network/secret/write capabilities and qualified recipe | Custom shell workflow escapes the default adapter's exact-plan contract |
| Audit | Durable receipts and ordered events; restricted retention changes; independent witness where required | Lost event, duplicate event, history truncation or account-admin tampering |
| Recovery | Separate permissions for unlock, detach, destroy, state restore and ownership transfer | Routine retry attempts force-unlock or imports an object already owned elsewhere |

Read-only cloud credentials can still disclose customer data. Least privilege must therefore constrain which data can be read and where output/network traffic can go, not only mutation APIs. Logs, JSON plans, exported state and exception messages all need the same sensitive-data classification. Masking the browser renderer is insufficient.

Secrets have three distinct properties: **redacted but persisted**, **encrypted**, and **not persisted**. Explicitly model supported ephemeral/write-only inputs and ensure they do not leak into events, idempotency caches, diagnostics or MCP output. Reissued credentials may vary without changing a plan only inside the approved capability; a plan-significant secret version change invalidates the subject. [T4]

Break-glass is a narrowly scoped emergency operation with independent authentication, expiry, reason and audit. It is not a generic `force: true` parameter. A global stop prevents new mutations when authoritative policy or locking is unavailable; read-only diagnostics remain available where safe. Long-running operations require an adapter-specific safe checkpoint/cancellation policy, not a promise of immediate cloud-wide revocation.

## 7. What replacing Terraform's engine entails

The flight-leg DAG answers which deployment stage can run. The resource graph answers which concrete read/create/update/delete or replacement action can safely occur. They are different structures.

```mermaid
flowchart TD
  INPUT[Effect intent or supported frontend]
  SCHEMA[Versioned schemas and typed values]
  OBS[Observed resources and prior state]
  PROVIDER[Qualified provider planning]
  PLAN[Sealed resource change plan]
  GRAPH[Resource operation graph]
  EXEC[Isolated execution and readback]
  STATE[Conditional state commit]
  RECOVERY[Reconciliation and recovery]
  INPUT --> SCHEMA
  SCHEMA --> PROVIDER
  OBS --> PROVIDER
  PROVIDER --> PLAN
  PLAN --> GRAPH
  GRAPH --> EXEC
  EXEC --> STATE
  EXEC --> RECOVERY
  RECOVERY --> OBS
  STATE --> OBS
```

| Native capability | Required behavior and decisive proof |
| --- | --- |
| Typed values | Distinguish null, typed unknowns and known non-null values; defaulted/computed describe schema or provenance and can overlap those states. Sensitivity is separate metadata. Resolve generated IDs consistently and require provider-compatible final resource state to contain no unknown values. [T7] |
| Provider planning | Preserve defaults, plan modifiers, replacement paths and diagnostics. Reject a provider changing a known approved value during apply; record any effects already incurred. [T8] |
| Resource graph | Include provider configuration, reads, dependencies, replacement creation and destruction order. Bound concurrency and provider/account rate budgets separately. [T10] |
| Lifecycle | Keep old and new physical instances through interrupted replacement. Support declared ignored fields and external ownership. Persistent Flightdeck deletion protection is a separate policy, stronger than configuration-local `prevent_destroy`. [T11] |
| Complete state | Preserve logical/physical identity, lineage/revision, provider package address and configuration/alias, resource identity data and its schema version, resource schema version, private bytes, dependencies, tainted and deposed instances. A visible inventory is not a backup; adoption cannot silently rebind an identity to another provider account. [T12][T13][T19] |
| Schema evolution | Qualify supported upgrade paths, including skipped versions; stop before destructive work on unsupported state. [T14] |
| Adoption and refactoring | No-op import, rename/move, detach without destruction and cross-cell transfer are planned administrative operations. Interrupt a transfer and recover with one owner. [T15][T16] |
| Drift | Separate observation, accepting observed state and restoring declared intent. Publish freshness, field coverage, unreadable properties and API errors. No drift detected is scoped evidence, not omniscience. [T7][T17] |
| Validation | Preserve severity/timing: warning, plan blocker, apply precondition, downstream blocker and rollout gate. Terraform `check` warnings are not automatically blocking production gates. [T18] |
| Protocol compatibility | Pin a released capability profile, provider binary and schema set. Explicitly reject unsupported functions, ephemeral resources, moves, identities, actions or state-store behavior. Current protocol source is a scope inventory, not proof all releases support every RPC. [T19] |
| Partial effects | Journal each effect and state commit; recover after lost responses, provider crashes, failed persistence and interrupted replacement. Successful earlier effects remain real. [T2][T9] |
| Encryption and restore | Recover keys and complete state, but separately reject stale authority and old-plan replay. A decryptable snapshot is not permission to make it current. [T5] |

A provider host implementing a gRPC handshake is not sufficient. The compatibility manifest must cover resource types and each operation, not just protocol version. Legacy provider quirks should have an explicit limited profile; weakening every adapter's consistency rules would make qualification meaningless.

Preserving state for a compatible provider host differs from converting it to a different native API adapter. The latter requires a qualified identity/state conversion. Archive the original opaque private data for recovery; do not assume a new adapter can interpret it. Pin and review provider/engine distributions and licenses before shipping a compatibility profile.

Native adoption does not require converting every HCL feature first. Start with a small Cloudflare Worker/version/route/binding family, including import and no-op adoption, before expanding to destructive or data-bearing resources. That proposed family still needs a capability spike: actual API preconditions, operation lookup, route ownership, propagation and deletion behavior must be documented and exercised.

## 8. Deployment ecosystem ownership

These are proposed adapter contracts. They require individual qualification and are not current support claims.

| Path | Flightdeck should own | Authority that remains explicit |
| --- | --- | --- |
| Terraform/OpenTofu bridge | Exact engine/config/plan execution, policy, runner, evidence and target admission | Existing engine resource semantics and backend lock/state |
| Native Cloudflare/Wrangler | Exact versions, binding topology, target ownership, observation and rollout policy | Qualified Cloudflare API behavior; Wrangler execution is pinned where used |
| Alchemy | Pinned synthesis/execution recipe and declared state/ownership mode | Either Alchemy's lifecycle state or Flightdeck's native lifecycle, chosen per scope |
| AWS CDK | Pinned synthesis, template digest, stack change review and delivery gates | CloudFormation stack ownership when using that path |
| cdk8s | Pinned synthesis and manifest digest; selected Kubernetes apply path | cdk8s is the authoring/synthesis path, not proof of reconciliation ownership |
| Kubernetes native | Approved manifests, field/namespace ownership, rollout observations and recovery | API field ownership and the selected controller's reconciliation contract |
| Helm release | Pinned chart/values and release action evidence | Helm release state and supported upgrade/recovery behavior |
| Helm render-only | Pinned rendered manifests | Selected Kubernetes controller owns apply; this is a different mode from Helm release ownership |
| Argo CD-managed | Desired revision and handoff plus external sync/health evidence | Argo remains the mutator until a separately qualified transfer |
| Vercel | Deployment artifact/source identity, environment, promotion and readiness | Provider deployment and alias/traffic APIs |

Do not stack Terraform, Helm, Argo and a native Flightdeck reconciler as independent writers of the same objects. A Flightdeck flight may orchestrate several owners, but each scope has one declared mutator and a testable handoff. Removing one controller does not remove the resource; deletion and detachment need different commands.

Synthesis and reconciliation need different evidence. cdk8s emits Kubernetes manifests; CDK synthesis produces a cloud assembly including CloudFormation templates; local Helm rendering does not perform the cluster's server-side validity checks. Successful synthesis therefore qualifies an artifact-producing step, while apply/readiness/recovery need the selected controller's separate evidence. [D1][D2][D3]

## 9. UI: make the guarantees understandable

The existing charcoal/deep-sky-blue cockpit remains the visual direction. The next product work should bind it to authoritative contracts. Animation represents actual operation transitions, stream arrival or metric windows. Stale data stops looking live. Reduced-motion and screen-reader status updates receive equivalent information.

### 9.1 Home and mobile decisions

The home page remains a dashboard of flights and flight plans across systems. The top stack contains actionable decisions: a clearance awaiting the current actor, a failed required Verify check, telemetry insufficient to advance a canary, an ambiguous provider effect, an ownership conflict or a preview nearing expiry.

Each item carries the system/target, exact candidate revision, current leg, blocking reason, evidence age, responsible actor/team and the permitted next action. Healthy fleet rows are compact. Do not equate dozens of green service tiles with a healthy deployment if a required dependency or shared data migration is unresolved.

The mobile decision flow is: **understand the change → inspect required evidence → choose a permitted action → receive a durable receipt**. Show replacement/deletion and data-loss consequences before clearance. A user can progressively inspect full evidence on mobile; using a desktop does not itself grant additional permission. The UI must explain when eligibility changes while a review is open.

### 9.2 Diagnostic pages

| Page | Required content | Useful action |
| --- | --- | --- |
| Change review | Plan identity, source closure, resource changes and reasons, unknowns, replacements, ignored/unobservable fields, policy, expiry, secret-access boundary | Request clearance, accept authorized exception, regenerate stale plan |
| Execution | Dependency readiness, active resource operations, write scope, lease/credential status, provider request/readback/state commit, retry budget and throttling | Stop new dispatch, inspect effect, request qualified interruption |
| Health monitor | Candidate versus baseline, sample counts, coverage, thresholds, evaluation window, ingestion lag and decision history | Hold or advance under policy; link to Dataflare diagnostics |
| Recovery | Partial effects, current observations, retained baseline, schema/data compatibility, proposed repair and its own clearance | Reconcile, forward repair, restore traffic, adopt residual resource |
| Ownership and drift | Current controller, backend/state identity, canonical aliases, fields owned externally, drift observation coverage | Accept observed change, restore intent, plan transfer or detach |
| Qualification | Resource/operation/version matrix, evidence runs, limitations, expired qualifications and unresolved blockers | Run qualification or scope a supported path |
| Migration | Imported baseline, unsupported hooks, current writer, drain progress, state/credential handoff, exit evidence | Advance a qualified cutover step |
| Security and audit | Trusted policy revisions, actor/delegation decisions, credential capability receipts, redacted artifact access and exceptional actions | Investigate a denial or request a separate privileged operation |

A failed CI item links to the exact Verify run, test failures and artifact/source subject. Build and deployment records link to segmented logs and immutable manifests. Dataflare links include the deployment, environment, service and relevant time range. Avoid a generic link that loses the incident context.

### 9.3 Example decision card

An illustrative card can say: “Candidate Hub / production EU / leg 4 of 6. Canary held: latency above the proposed threshold for two windows; traffic remains at 5%. Build and integration checks passed for plan `pln_…`; telemetry is 8 seconds old. Actions: inspect Dataflare, continue hold, request traffic restoration.”

These are demonstration values, not recommended universal thresholds. The real card uses the policy's query, comparator, minimum samples, baseline selection, missing-data behavior, duration and freshness budget. `NaN`, timeout, missing series or low traffic yields an inconclusive/held result unless a separately approved policy says otherwise. Approval of a deploy cannot manufacture telemetry.

Traffic restoration, code rollback, schema reversal and data restore are separate actions. A successful route switch may restore availability without undoing a data migration. Recovery must also update or quarantine the desired generation, so an active reconciler does not immediately redeploy the failed candidate.

## 10. MCP: a first-class operations interface

### 10.1 Shared commands and structured outcomes

UI, MCP, scheduler and webhook handlers all enter the same Effect command service. A mutation carries a bounded domain request, expected revision, idempotency key and server-minted plan/clearance/operation references. Actor identity, current time, required policy and trusted evidence are resolved server-side.

Proposed domain tools:

| Tool family | Purpose |
| --- | --- |
| `flightdeck_inventory`, `flightdeck_target_get` | Scoped systems, state ownership and available capability profiles |
| `flightdeck_plan_create`, `flightdeck_plan_get`, `flightdeck_plan_diff` | Produce and inspect a sealed plan with redacted structured changes |
| `flightdeck_clearance_request`, `flightdeck_clearance_get` | Obtain an authoritative approval or automatic-policy decision path |
| `flightdeck_plan_dispatch` | Execute an eligible exact plan; no arbitrary shell arguments |
| `flightdeck_operation_get`, `flightdeck_operation_list` | Durable operation status, bounded pagination, effect/readback detail |
| `flightdeck_dispatch_stop`, `flightdeck_operation_cancel` | Stop admission or request supported cancellation with truthful effect status |
| `flightdeck_recovery_plan`, `flightdeck_drift_observe` | Create a reviewable recovery/observation operation |
| `flightdeck_migration_assess`, `flightdeck_qualification_get` | Read blockers and qualification evidence for a bounded target |

This is a proposed tool surface, not the eleven existing delivery tools. Human approval should resolve through an authenticated approval interaction. It must not become a general model-callable `approve_as_user` shortcut. A service principal can auto-clear only within its expressly granted policy scope.

Example **proposed domain response**, not an MCP wire envelope:

```json
{
  "status": "blocked",
  "code": "CLEARANCE_SUBJECT_STALE",
  "planId": "pln_example",
  "expectedRevision": 41,
  "currentRevision": 42,
  "changedSubjects": ["state.revision", "policy.revision"],
  "operationCreated": false,
  "nextActions": ["flightdeck_plan_create"],
  "evidenceRefs": ["flightdeck://example/plans/pln_example/eligibility"]
}
```

Return bounded summaries and resource links for diffs, log segments and receipts. Enforce authorization on each referenced resource. Do not push raw state, entire build logs, secret-bearing JSON plans or another tenant's existence into an agent's context. Tool metadata and returned log/document content are untrusted data; they cannot amend authority.

### 10.2 Protocol profile and interoperability

The official current specification resolves to **2026-07-28**. It uses self-contained stateless requests and per-request capabilities, with optional discovery. Implement a pinned conformance profile rather than assuming SDK version implies tested protocol support. [M1]

The current Tasks extension uses `tasks/get`, `tasks/update` and `tasks/cancel`; results and input requests are returned with task state, and notifications can flow through `subscriptions/listen`. It does not define `tasks/list` or `tasks/result`. Flightdeck's domain operation listing is a separate scoped tool. Negotiate the extension per request and provide ordinary operation-handle responses for clients without it. [M2][M3]

An MCP task tracks a tool request. A Flightdeck operation tracks durable infrastructure work. Their retention and cancellation are not interchangeable. A task can complete with a tool-level error, so `task.status == completed` cannot drive a green deployment indicator. Audit and recovery survive task expiry and client disconnection. [M2]

PR #69 uses SDK 2.4.0, configures `legacy: "stateless"`, and tests protocol **2025-11-25**. Its delivery server has not demonstrated the current Tasks/subscription profile. Main's separate lifecycle MCP documents the newer profile, but it is a different service. Support an intentionally isolated legacy adapter if required; do not mix old experimental task method names into the new contract. [I9][I2]

### 10.3 Authentication and interactive review

The draft currently expects a Nathan bearer and a second Gatekeeper authorization token. General MCP client onboarding should move to a standards-based protected-resource boundary: audience-bound tokens, authorization-server discovery, request-by-request validation, least scopes and server-side policy evaluation. Provider credentials are separately brokered; do not forward arbitrary client tokens to upstream clouds. [I10][M4][M5]

An MCP App can embed the same plan diff, clearance status, rollout chart and recovery review inside a host. Its host sandbox and consent affordances do not replace server-side permission or clearance checks. Support a regular link/resource fallback. Elicitation collects requested input; an answer saying “yes” is not evidence of an independently required approver. [M6]

Subscription delivery is a notification path, not mutation authority. Use per-aggregate sequence IDs, snapshot watermarks, gap detection and bounded replay. Reauthorize subscriptions and reads after membership changes. An unauthorized task ID, resource URI or event cursor must not disclose whether another tenant's object exists.

## 11. Acceptance gates and evidence

The [JSON ledger](flightdeck-deprecation-qualification.json) is requirements data. It is not executable authorization policy and cannot be used to enable production. Every qualification remains `unqualified` until the required evidence is attached and evaluated by the configured authority.

### Atlantis/control-plane track

| Gate | Required demonstration |
| --- | --- |
| A01 | Installed workflow, source selection and dependency behavior are inventoried; shared-module and targeted-project cases match the accepted baseline. |
| A02 | Trusted policy cannot be weakened by the change it governs; tenant/environment/action permissions and reviewer separation hold. |
| A03 | Different workspaces/aliases targeting the same physical scope cannot acquire conflicting mutation authority. |
| A04 | Swapped plan/artifact/provider/module bytes or changed significant inputs invalidate execution. |
| A05 | Malicious planning/build code cannot cross the declared filesystem, credential, secret or egress boundary. |
| A06 | Lock/authorization outages, global stop, expired clearance and revocation block new dispatch; stale writers cannot be assumed dead. |
| A07 | Lost acknowledgments, duplicate commands and cancellation lead to reconciliation with no blind effect replay. |
| A08 | Remote state-persistence failure retains recoverable emergency state and blocks unsafe successors. |
| A09 | An effectful failed operation can be repaired and authority released through supported commands, without database edits. |
| A10 | Accepted specification, source, build, policy and test evidence refer to the exact execution subject; provenance is verified. |
| A11 | Twenty indefinitely unresolved operations do not starve unrelated work or event delivery; storage/history growth is bounded. |
| A12 | Import, detach, destroy, unlock and state restore have explicit permission and stale-plan invalidation. |
| A13 | Equivalent UI/MCP/API actors receive equivalent permissions, denials and transitions; protocol/auth conformance is tested. |
| A14 | For health-gated delivery, missing/stale/invalid telemetry holds advancement; failed recovery remains visible. |
| A15 | Customer installation, upgrade, backup/key recovery, restore quarantine and evidence retention are rehearsed. |
| A16 | The selected target transfers under a single-writer runbook and has a recorded exit certificate. |

A14 and parts of the other gates extend beyond historical Atlantis guarantees. Qualification must identify applicable baseline requirements and product extensions rather than treating every desired feature as competitor parity.

### Native-engine track

Engine exit requires all applicable A gates plus E01–E12: typed values; provider planning consistency; resource graph; complete state and schema migration; adoption/move/detach; observation/drift; lifecycle/replacement; protocol capabilities; partial-effect recovery; encryption/replay/restore; real-account lifecycle tests; and safe engine cutover/unsupported-feature refusal.

Evidence progresses through schema/unit checks, state-machine/concurrency tests, workerd integration, isolated runner tests, real provider accounts, destructive fault injection, and an observed customer-target cutover. Passing an earlier level does not imply a later level. Seed traceable test secrets and inspect every output path. Compare recorded provider calls and resulting resources, not only process exit status.

A qualification record needs the exact manifest digest, infrastructure account/region class, command scope, test code revision, runner image, policy version, scenario results, observations, retained artifacts, issuer and expiration/invalidation conditions. Any change to the supported semantics must identify which evidence is reused and which is rerun. Do not use a green logo or a handwritten `passed` field as a credential.

## 12. Migration and operational runbook

```mermaid
flowchart TD
  INV[Inventory installed baseline]
  SHADOW[Isolated shadow evaluation]
  COMPARE{Requirements and plans match}
  FIX[Resolve unsupported semantics]
  DRAIN[Freeze and reconcile old writer]
  HANDOFF[Transfer target authority]
  BRIDGE[Flightdeck with existing engine]
  QUAL[Qualify selected destination profile]
  NATIVE[Native single-writer adoption]
  EXIT[Scoped retirement certificate]
  INV --> QUAL
  QUAL --> SHADOW
  SHADOW --> COMPARE
  COMPARE -->|No| FIX
  FIX --> SHADOW
  COMPARE -->|Yes| DRAIN
  DRAIN --> HANDOFF
  HANDOFF -->|Qualified native profile| NATIVE
  HANDOFF -->|Optional migration profile| BRIDGE
  BRIDGE --> EXIT
  BRIDGE -->|Later qualified transfer| NATIVE
  NATIVE --> EXIT
```

This diagram describes an incumbent migration. New empty targets qualify the native profile and establish ownership directly, without creating a legacy installation or performing an incumbent drain.

1. **Inventory.** Record projects, workspaces, state identities, physical scopes, versions, workflows, modules, credentials, requirements, custom commands, scheduled actions, locks and manual/external writers. Unsupported hooks are visible blockers.
2. **Shadow under isolation.** Compare project selection, plans, dependencies and policies using constrained planning. Planning can execute code and may interact with backend locks; it is not presumed side-effect-free. Keep the old controller as the sole mutation authority.
3. **Qualify the selected destination profile.** Prove exact native plan execution, current permissions, state/readback and recovery. Include every enabled administrative path. Where an optional legacy profile is selected, qualify that path explicitly; it does not establish native engine completion. New empty targets establish native ownership directly without an incumbent drain/transfer.
4. **Freeze and drain.** Block new old-controller mutations from comments, API clients, schedules and hooks. Wait for running operations and reconcile ambiguous ones. Preserve current state, emergency state, plans and evidence. Never force-unlock a potentially active writer merely to continue the wizard.
5. **Complete the selected handoff before activation.** Revoke/remove the incumbent's target capability and reconcile propagation/in-flight effects. For a native destination, complete the two-sided detachment/adoption subprocedure in step 8 while both writers remain paused. Verify destination and remaining-source plans, invalidate incumbent saved plans, then commit the ownership handoff. Enable mutation only for a freshly reviewed Flightdeck plan under the new generation, with a no-op adoption baseline or explicitly approved differences.
6. **Canary the selected engine/controller.** Execute a bounded change and observe provider state, receipts, health/evidence and recovery. Retire each incumbent layer for that target only after its applicable gates pass.
7. **Reverse a controller transfer only when compatible.** Stop Flightdeck admission, drain/reconcile effects and remove its writer capability before any ownership transfer back. Resume from latest valid state and observations only when the destination engine/state profile accepts them. Reverting to an incumbent engine requires a qualified reverse conversion; otherwise use the documented forward-repair path. Restoring an old state snapshot is not infrastructure rollback.
8. **Native-adoption subprocedure used in step 5.** Prepare a two-sided transfer manifest mapping source addresses/identities to destination addresses: source configuration/ownership detachment without destruction and destination identity/state adoption. Keep the target reserved and both writers paused until the transfer journal proves both sides consistent, the destination no-op baseline passes, and the remaining legacy plan and outputs are verified. Removing old state while leaving active old configuration can recreate a resource; importing the destination while the old owner still controls it creates dual ownership. Interrupt and recover each handoff checkpoint. Keep remaining resources on their explicit incumbent/bridge owner and handle cross-boundary dependencies. A reverse engine transfer is supported only when current state can be faithfully converted back; otherwise publish forward repair as the available recovery path.
9. **Retire the instance/engine only when inventory closes.** Remove or reassign residual credentials, webhooks and schedules. Account for every state location and preserve unexplained/orphaned state in restricted quarantine until its resources, owner and retention disposition are established. Delete state only through a separately authorized operation with recovery evidence. Rehearse recovery after the old service is gone.

A restored control plane starts in quarantine. An old DO snapshot, state serial or encrypted plan cannot establish current ownership against surviving runners/controllers. A new installation generation must be recognized by an independent, non-restored authority, or all previous writer credentials must be quiesced/revoked and their effects reconciled before resumption. Incrementing an epoch in a restored database is insufficient. The recovery procedure inventories pending provider operations, restores keys and data, reconciles current resources, and only then permits new dispatch.

## 13. Full-system previews and rollout qualification

The initial reference system should include Candidate Hub's frontend/API, scheduling Worker, a DO-backed behavior, isolated data and controlled outbound integrations. Atlas catalogs the system and topology; Verify runs real behavioral and contract checks; Dataflare provides rollout observations. Flightdeck creates the environment and binding graph, supplies data recipes, executes the tests, manages traffic and tears the environment down.

A useful preview qualification proves two Workers call the intended branch of each other; data access cannot fall through into production; sensitive records and object contents become a reproducible prod-shaped dataset; external side effects are redirected or explicitly allowed; background work/DO state has a declared reset or replay contract; and expiry cleanup cannot delete shared production resources. Data classification, sanitization lineage, schema compatibility and test coverage belong in the environment manifest.

D1 branching, DO snapshots and cross-Worker preview routing remain provider-capability questions to qualify against the current products and account. They are not substitutes for the ownership, plan/state or credential work above. If a provider cannot supply native branching/snapshot semantics, an explicit export-transform-import, replay or test-fixture strategy must publish its limits. A fixture is useful evidence only for the behaviors it actually covers.

Full-system emulation also needs negative tests: misbound service, stale schema, failed background task, expired secret, unavailable dependency, insufficient traffic and cleanup races. A pretty topology cannot prove the system ran. Evidence should link actual requests/traces, Verify scenarios and environment manifests to the candidate version.

## 14. Build sequence and scope decisions

| Slice | Deliverable | Exit evidence |
| --- | --- | --- |
| 0. Source baseline and contracts | Pinned derived-core source/dependencies/licenses, independent reference engine, qualification manifest and trusted policy subjects | Reproducible inputs, explicit provenance and no unsupported behavior silently classified as supported |
| 1. Native planning and authority | Flightdeck Go facade over stable core, ported guard ledger, canonical ownership and governed policy | Supported planning equivalence plus independent value/graph invariants; alias and authority tests |
| 2. Native apply and state | Isolated providers, qualified state manager, verified R2 checkpoints, credential broker, partial-state and effect recovery | One native resource graph completes exact apply/readback and survives lost response, crash and persistence failure |
| 3. UI/MCP vertical slice | Real change review, clearance, execution/recovery, capability profiles and realtime replay | Both surfaces act on the same records and reject identical invalid mutations |
| 4. Native target adoption | No-op import, two-sided incumbent detachment/adoption, state compatibility and rollback/repair boundary | Applicable A and E gates pass for a declared resource family and each retired incumbent layer |
| Optional migration path | Bounded upstream CLI adapter for named incumbents; separate read-only oracle environment | Explicit scope, ownership and exit criteria; no automatic fallback and no dependency for new native targets |
| 5. Full-system preview and rollout | Candidate Hub branch, sanitized data, Verify scenarios, Dataflare metric gates and safe cleanup | Reproducible preview and health-driven promotion/recovery under injected faults |
| 6. Ecosystem expansion | Qualified Kubernetes/cdk8s/Helm, Alchemy, CDK and Vercel paths | Per-operation manifests and ownership-transfer evidence, not a count of adapters |

Do not assign a delivery date before slices 0–2 resolve extraction, credential and resource-state assumptions. Estimate subsequent work from observed compatibility gaps and a named team. The immediate engine milestone is a reproducible Flightdeck-owned planning binary with independent comparison evidence, followed by a native apply that preserves partial effects and recovers correctly. Authority hardening proceeds in parallel. Existing-engine adapters are optional migration/test infrastructure, not the product destination or mandatory first release.

Proposed operational objectives must be made measurable before rollout: admission availability and latency, event lag/freshness, per-tenant fairness, maximum retained operation size, recovery time/data loss tolerance, and credential revocation behavior. Set numeric targets during capacity and provider qualification, not by implying the prototype has measured them. Overload should hold new mutations with a clear reason while preserving recovery and observation capacity.

The owner-only hosted Site policy remains separate from repository access. This document and requirements ledger add no credentials, live provider execution, policy grants or access changes.

## Sources and implementation evidence

Primary documentation was reviewed on the research date. URLs without a version are moving references; customer qualification must pin installed releases and their effective semantics.

### Pinned implementation

- [I1] [Main README and prototype boundary](https://github.com/gmackie/flightdeck/blob/d0184d4c36ded0e426714ed8bb8d67f8a2e76636/README.md).
- [I2] [Separate lifecycle MCP service](https://github.com/gmackie/flightdeck/blob/d0184d4c36ded0e426714ed8bb8d67f8a2e76636/apps/lifecycle-mcp/README.md).
- [I3] [Flight plan validation](https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/packages/delivery/src/plan.ts).
- [I4] [Clearance and operation runtime](https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/packages/delivery/src/runtime.ts).
- [I5] [Shared Effect service](https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/packages/delivery/src/service.ts).
- [I6] [DO pump](https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/src/objects.ts) and [SQLite store](https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/packages/delivery/src/store.ts).
- [I7] [Integration fixture](https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/test/worker.integration.ts) and [passing delivery job](https://github.com/gmackie/flightdeck/actions/runs/47727236275/job/146328208052).
- [I8] [Draft deployment configuration](https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/wrangler.jsonc).
- [I9] [Delivery MCP implementation](https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/src/mcp.ts), [protocol tests](https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/test/protocols.test.ts) and [dependencies](https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/package.json).
- [I10] [Provider/auth boundary](https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/src/providers.ts) and [executor obligations](https://github.com/gmackie/flightdeck/blob/08e8c2d23377120e9fc04f940b1da3bf3d1c995a/apps/delivery/docs/executor-contract.md).

### Atlantis

- [A1] [Locking](https://www.runatlantis.io/docs/locking).
- [A2] [Custom workflows and plan integrity](https://www.runatlantis.io/docs/custom-workflows#plan-file-integrity).
- [A3] [Experimental API semantics](https://www.runatlantis.io/docs/api-endpoints).
- [A4] [Command requirements](https://www.runatlantis.io/docs/command-requirements).
- [A5] [Planning and execution threats](https://www.runatlantis.io/docs/security).
- [A6] [Central repository configuration](https://www.runatlantis.io/docs/server-side-repo-config).
- [A7] [Project discovery](https://www.runatlantis.io/docs/autoplanning).
- [A8] [Project configuration and dependencies](https://www.runatlantis.io/docs/repo-level-atlantis-yaml).
- [A9] [Policy checks](https://www.runatlantis.io/docs/policy-checking).
- [A10] [Apply, cancellation and administrative commands](https://www.runatlantis.io/docs/using-atlantis).
- [A11] [Webhook authentication](https://www.runatlantis.io/docs/webhook-secrets).

### Terraform and OpenTofu

- [T1] [Backend-dependent locking](https://developer.hashicorp.com/terraform/language/state/locking).
- [T2] [Apply behavior and failures](https://developer.hashicorp.com/terraform/cli/commands/apply).
- [T3] [Provider dependency lockfile](https://developer.hashicorp.com/terraform/language/files/dependency-lock).
- [T4] [Sensitive, ephemeral and write-only data](https://developer.hashicorp.com/terraform/language/manage-sensitive-data).
- [T5] [OpenTofu encryption and replay limits](https://opentofu.org/docs/language/state/encryption/).
- [T6] [Terraform MCP server](https://developer.hashicorp.com/terraform/mcp-server) and [tool reference](https://developer.hashicorp.com/terraform/mcp-server/reference).
- [T7] [Resource instance lifecycle](https://github.com/hashicorp/terraform/blob/main/docs/resource-instance-change-lifecycle.md).
- [T8] [Provider plan modification](https://developer.hashicorp.com/terraform/plugin/framework/resources/plan-modification).
- [T9] [Backend persistence and emergency state](https://developer.hashicorp.com/terraform/language/state/backends).
- [T10] [Dependency graph](https://developer.hashicorp.com/terraform/internals/graph).
- [T11] [Lifecycle rules](https://developer.hashicorp.com/terraform/language/meta-arguments/lifecycle).
- [T12] [State lineage and serial checks](https://developer.hashicorp.com/terraform/cli/commands/state/push).
- [T13] [Provider-private state](https://developer.hashicorp.com/terraform/plugin/framework/resources/private-state).
- [T14] [State schema upgrades](https://developer.hashicorp.com/terraform/plugin/framework/resources/state-upgrade).
- [T15] [Provider-assisted state moves](https://developer.hashicorp.com/terraform/plugin/framework/resources/state-move).
- [T16] [Remove management without destruction](https://developer.hashicorp.com/terraform/language/state/remove).
- [T17] [Plan and refresh modes](https://developer.hashicorp.com/terraform/cli/commands/plan).
- [T18] [Validation timing and severity](https://developer.hashicorp.com/terraform/language/validate).
- [T19] [Provider protocol source](https://github.com/hashicorp/terraform/blob/main/docs/plugin-protocol/tfplugin6.proto).

### Cloudflare and MCP

- [C1] [DO storage](https://developers.cloudflare.com/durable-objects/best-practices/access-durable-objects-storage/).
- [C2] [R2 consistency, conditions and ambiguous writes](https://developers.cloudflare.com/r2/reference/consistency/).
- [C3] [R2 bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/).
- [C4] [Queue delivery guarantees](https://developers.cloudflare.com/queues/reference/delivery-guarantees/).
- [M1] [MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28).
- [M2] [Current Tasks extension](https://tasks.extensions.modelcontextprotocol.io/specification/2026-07-28/tasks).
- [M3] [Subscriptions](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/subscriptions).
- [M4] [Authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
- [M5] [Security guidance](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices).
- [M6] [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview).

### Synthesis boundaries

- [D1] [cdk8s synthesis](https://cdk8s.io/docs/latest/cli/synth/).
- [D2] [CDK synthesis](https://docs.aws.amazon.com/cdk/v2/guide/ref-cli-cmd-synth.html).
- [D3] [Helm local rendering](https://helm.sh/docs/helm/helm_template/).
