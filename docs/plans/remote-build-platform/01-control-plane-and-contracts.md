# Control plane, identities, and integration contracts

**Status:** proposed production contracts, December 7, 2026. **Baseline:** the schema-1 implementation in [PR 76](https://github.com/gmackie/flightdeck/pull/76) and [executor-v1](../../../apps/delivery/docs/executor-contract.md) remain the compatibility starting point. Names ending in `V2` below describe future schemas; they are not accepted by the existing gateway.

Read this with the [overview](README.md), [data plane](02-source-cache-and-runners.md), and [MCP/experience chapter](03-agents-mcp-and-experience.md). The Source [shared-execution contract](https://github.com/gmackie/source/blob/main/docs/architecture/verify-flightdeck-execution.md) and [approval integration](https://github.com/gmackie/source/blob/main/docs/architecture/open-approval-integration.md) define the cross-product authority model. Historical deployment inventories in those documents do not override current capability observations.

## 1. Invariants

1. A BuildDO owns one logical build, not a physical machine or an individual Bazel action.
2. An admitted build specification is immutable. Changed source, toolchain, result-affecting configuration, or target intent creates a new specification and normally a new logical build.
3. Retrying an eligible build appends an attempt and advances its fence; it does not rewrite earlier observations or turn a failed test into a passing first attempt.
4. A runner callback or output-publication request is authoritative only for its exact build, attempt, execution identity, current fence, and lease. The receiver checks those bindings after every asynchronous boundary. A trusted control-plane readback uses a separate fresh reconciliation claim to observe the same retained provider operation after lease expiry; it does not restore runner authority.
5. Persist state, command deduplication, event sequence, and side-effect intent before acknowledging admission. External effects are idempotent where supported and otherwise reconciled using the same provider identity.
6. Consumer cancellation revokes that consumer's interest and result eligibility. Physical cancellation revokes the owning execution's publication authority and records a stop intent after checking other consumers. Physical cleanup is a separate observed state.
7. Missing acknowledgement, expired lease, and an unavailable provider do not prove that no work happened. Unknown effects remain explicitly unknown until reconciled or resolved under a recorded operator policy.
8. Artifact bytes, their immutable manifest, execution evidence, applicability, admission, and delivery Clearance are separate records.
9. Digests identify content. They do not grant access, prove an action executed correctly, establish a current approval, or resolve mutable pointers without checking their authority.
10. A projection, MCP task, event notification, browser state, or queue message cannot mint a new execution authority.
11. A qualified shared execution retains separate consumer authorizations, budgets, deadlines, cancellations, and applicability. One consumer cannot cancel another's required work.
12. There is no distributed transaction across Source, BuildDO, runner instances, R2, Verify, and delivery. Local commits, outboxes, immutable references, conditional transitions, and reconciliation bridge those boundaries.

REAPI itself permits redundant physical executions, including parallel ones. The platform therefore promises idempotent logical admission and fenced result authority; it does not promise exactly-once physical CPU execution. Deployment and other external side effects do not belong in cacheable build actions. [REAPI execution contract](https://github.com/bazelbuild/remote-apis/blob/main/build/bazel/remote/execution/v2/remote_execution.proto)

## 2. Identity model

| Identity | Scope and owner | Why it is distinct |
| --- | --- | --- |
| `tenantId`, `workspaceId` | Trusted identity/application context | Caller arguments cannot redirect the service into another tenant |
| `workRef` | Canonical task/specification authority, exact revision, authority epoch | A source-equivalent build can still belong to different accepted work |
| `candidateId`, `candidateRevision` | Source | A candidate can combine several changes and expected target heads |
| `sourceManifestDigest` | Source's canonical complete snapshot | Git tree OIDs and byte-manifest digests are different identities |
| `buildId` | Flightdeck | Stable business identity across attempts; never just the bare spec digest |
| `buildSpecDigest` | Canonical resolved build specification | Binds source, targets, recipe, platform, plugins, and effective execution limits |
| `attemptId`, `attemptNumber` | BuildDO | Retains every admitted execution attempt and its reason |
| `executionId` | Flightdeck physical execution owner | A shared execution can serve several independently tracked builds |
| `fence`, `authorityEpoch` | Current owning coordinator | Fences stale runners and old deployment authorities |
| `runnerInstanceId`, `runnerLeaseId` | Runner instance/pool authority | A build can move between instances; an instance can be reused sequentially |
| `consumerLeaseId` | Shared-execution coordinator | Controls one subscriber's interest without conflating subscribers |
| `artifactManifestDigest`, `receiptId` | Artifact/execution authority | Binds actual persisted outputs and the producer observation |
| `requirementPlanDigest`, `applicabilityId` | Verify | Separates original execution evidence from its relevance to this subject |
| `admissionId`, `permitId` | Verify / OpenApproval respectively | Technical acceptance and purpose-bound effect authority differ |
| `flightPlanRevision`, `legId`, `operationId` | Existing delivery service | Preserve executor-v1 idempotency, attempt and Clearance semantics |
| `mcpTaskId`, `eventCursor` | Protocol adapter | Client observation handles have their own expiry and authorization |
| `traceId`, `causationId` | Observability | Correlate work without becoming identity or authorization substitutes |

All wire schemas name their digest algorithm. The current Source adapter accepts SHA-1 Git revisions and a separate SHA-256 manifest. Future Git SHA-256 support is a negotiated capability, not a regex expansion that accepts unsupported repositories.

Preserve the existing canonical encoding for schema-1 subjects and receipts. A new canonical encoding requires a versioned domain separator and cross-language fixtures; never silently reinterpret an old digest. Specify number bounds, normalized paths, binary encodings, ordered versus set-valued arrays, Unicode treatment, and omission versus explicit null. Keep integer counters within the supported encoding range. Signatures cover a named schema and retained document bytes, not a UI serialization.

## 3. Resolve immutable inputs before execution

### 3.1 Input intent and the resolved document

`BuildIntent` is a user-facing request: repository, exact source or candidate, target intent, profile, optional collectors, and permitted overrides. It is not runnable until trusted resolvers produce a complete `BuildSpecV2`.

The proposed resolved document contains:

| Group | Required contents |
| --- | --- |
| Source | Source provider identity/epoch, repository, exact commit or immutable overlay identity, Git tree identity, complete manifest root, acquisition contract version, and retention pin |
| Targets | Requested intent, explicit expanded target set or qualified target-selection plan, exclusions with reasons, graph/configuration identity, and fallback behavior |
| Engine | Bazel version and distribution digest, startup options, command, approved flags, output-base strategy |
| Recipe | Retained immutable recipe document, recipe digest, rule/module lock identities, qualified toolchain distribution, and image digest |
| Platforms | Host/execution/target architecture and platform constraints; capabilities needed by tests, linkers, browsers, and packaging |
| Dependencies | Resolved dependency-set manifest, external repository/acquisition manifests, allowed mirrors and credential classes |
| Isolation | Trust domain, filesystem policy, declared environment, egress policy, credential references by opaque version, resource class, and workspace reset rules |
| Plugins | Immutable plugin package/configuration digests, capabilities, output schemas, required/optional status |
| Evidence | Required collector revisions, expected evidence classes, test-cache/freshness policy, artifact selection rules, and retention requirements |
| Limits | Execution and publication deadlines, attempt budget, resource ceilings, and admitted compute reservation reference |
| Policy context | Retained execution-policy resolution; acceptance-policy and work references retained alongside it for per-consumer evaluation |

Resolve defaults deterministically: organization constraints, qualified recipe distribution, repository configuration, then permitted request overrides. A lower scope may specialize an allowed setting; it cannot weaken a protected floor. Retain both requested and effective values plus a reason for each constrained override.

The complete Source snapshot establishes the repository files supplied. It does not establish hermeticity of external repositories, system tools, environment values, network responses, or dynamic dependencies. Missing identity in those areas blocks reusable execution or selects a clearly restricted diagnostic lane.

### 3.2 Different digests answer different questions

The command request digest covers the immutable meaning of an idempotent request. The build-spec digest covers the complete effective build specification. A future shared-execution key covers a **qualified execution descriptor**: all result-affecting inputs and execution/trust conditions, excluding display labels and consumer-specific notification preferences.

Do not obtain a shared-execution key by casually deleting fields from BuildSpec. Define, version, and qualify the projection. A source commit is included when the command reads or embeds it. Timeout/resource changes that can affect the result need an explicit equivalence rule. Consumer deadlines can differ only when they are separate waiting interests and the physical execution envelope still satisfies the shared contract.

A new acceptance policy may require new applicability or additional checks without forcing unchanged compilation. Conversely, a new image, toolchain, undeclared dependency, secret version, platform, or result-affecting plugin can invalidate physical reuse.

### 3.3 Snapshot and workspace rules

Source may freeze a committed candidate or a retained immutable base-plus-overlay snapshot. The runner sees a complete materialization plan, not a live agent worktree. A source resolver that returns another commit, a partial snapshot, missing paths, or an unsupported mode is rejected.

Only Source mutates workspace refs and protected branches. Flightdeck holds read leases/pins for build inputs. Concurrent agents can continue preparing newer revisions while a build evaluates an earlier exact candidate. The UI explains which revision is being evaluated and which is currently being edited.

Target selection can reduce required execution once qualified. It must not be used as an unproven excuse to omit repository files needed by loading, globs, generated sources, module extensions, or tools. Unknown edges widen the work or require a full supported snapshot.

## 4. Domain commands and adapter ports

The existing ten REST/MCP operations remain supported by their schema-1 contract. Introduce new versions through capability negotiation, not by changing old argument meaning. The same domain service serves HTTP, MCP, UI actions, and trusted internal callers.

### Command envelope

A mutation includes a stable idempotency key, expected object revision when it updates existing state, schema version, correlation context, and exact referenced documents. The backend derives actor, tenant, workspace, delegation and service audience from validated credentials. Client-supplied copies are assertions to compare, never authority.

Same key and same canonical request return the original receipt. Same key with different meaning returns a conflict. Reads expose enough state to reconcile an uncertain response. Use server-generated opaque build IDs or a namespaced idempotency identity; do not leak private input hashes through global discovery endpoints.

### Required internal ports

| Port | Proposed operations | Mandatory semantics |
| --- | --- | --- |
| Source acquisition | Resolve candidate/snapshot; obtain materialization manifest; stream objects; acquire/renew/release pin | Exact requested identity, fresh authorization, complete proof, bounded streams, mode/path validation |
| Recipe registry | Resolve approved recipe/profile/plugin distribution by immutable digest; inspect revocation | Retained document matches digest; no arbitrary client image or shell substitution |
| Capacity broker | Reserve class/trust-compatible capacity; inspect reservation; commit/release | Durable reservation ID, quotas, expiry, deduplicated replay, and accounting reconciliation |
| Runner instance | Acquire exclusive lease; submit; inspect same job; observe events; revoke; inspect cleanup | Idempotent submission identity, current fence, independent stop observation, bounded progress, retained terminal readback |
| Artifact registry | Prepare upload; upload/verify parts; finalize immutable manifest; inspect; pin/release | No manifest publication before bytes are verified; readers never consume a partially committed artifact set |
| Verify evidence | Register evidence reference; resolve required claims; assess applicability; read final admission | Trusted receipt lookup, exact subject, original producer, policy/freshness/trust checks; client booleans are insufficient |
| Authorization and permits | Resolve current action decision; inspect scope/delegation; consume purpose-bound permit if required | Correct issuer/audience/tenant/operation, expected epochs, expiry and revocation |
| Delivery executor bridge | Existing execute/read-operation/read-receipt contract | Preserve exact `ClearanceSubject`, operation ID and immutable receipt revisions from executor-v1 |

These names are port responsibilities, not a claim that every matching `/v2/...` endpoint already exists. The current native Source exposes its bounded runtime through its own operations; an adapter must map that contract and the separate recipe registry correctly.

### Capabilities and readiness

Expose capability identity and revision, supported schemas, execution modes, platforms, resource limits, source limits, evidence types, qualification record, and current availability. Keep `implemented`, `configured`, `reachable`, `qualified`, and `available` separate. A provider URL or a successful health request is not proof of semantic qualification.

Admission checks the needed capability revision against the pinned recipe. Losing readiness stops new admissions and triggers reconciliation of existing leases; it does not rewrite prior receipts. Display partial readiness with actionable reasons instead of a single misleading connected badge.

## 5. Build lifecycle and durable effects

The following production model refines the current schema-1 state machine. Migration must map retained states explicitly.

| Phase | Durable meaning | Exit conditions |
| --- | --- | --- |
| `planned` | An immutable proposal and blockers exist | Exact resolution, authority and budgets permit admission |
| `admitted` | Build identity, specification, first attempt and reservation are persisted | Dispatch intent committed |
| `acquiring` | Source/recipe/dependency inputs are being verified | Complete supported input proof and usable execution lease |
| `queued` | Ready work is waiting for compatible capacity | Current reservation and scheduler grant |
| `running` | A current fenced attempt has an observed provider job | Reliable terminal process observation, cancellation, lease loss, or deadline |
| `publishing` | Process has ended; outputs/evidence are being durably registered | Verified artifact manifest and required evidence completeness |
| `terminal` | Immutable execution outcome is recorded | Further work is observation, applicability, cleanup, or an eligible explicit retry |
| `reconciling` | The external effect/result is uncertain | Readback of the same job/provider operation, or a recorded unresolved outcome policy |

Track outcomes separately: succeeded, test/build failure, infrastructure failure, cancelled, expired, and unknown. Track cleanup separately: not required, requested, confirmed, or unconfirmed. Track Verify separately: not requested, pending, accepted, rejected, expired, or revoked. These axes prevent a single color from flattening meaningful uncertainty.

An execution timeout stops new execution authority. A separate bounded publication window may allow a reliably stopped successful process to finish artifact registration. It must not let a late running result resurrect an expired attempt. Required evidence failures and optional diagnostic failures have distinct outcomes.

Reconciliation acquires a fresh control-plane claim for readback of the same retained provider operation. It can append an immutable observation/receipt revision after the original execution lease expires, preserving provider identity, attempt, execution generation, timestamps, and prior receipts. It cannot renew the old runner's write authority or automatically make a late result eligible for success or admission. If the provider identity is missing or the observed identity does not match, the effect remains unresolved. This supports executor-v1's unknown-to-observed recovery without accepting stale runner callbacks.

### Durable outbox and alarms

Within the owning object's local transaction, check the expected revision and idempotency, update state, allocate a monotonic event sequence, and append an effect intent. Claim that effect durably before external I/O. On completion, check the exact claim, generation, lease and deadline again, then commit the observation and follow-up intent.

An alarm wakes reconciliation of due work. Persist every deadline and schedule the earliest one; never let status reads extend work. Cloudflare's single-alarm and at-least-once semantics require idempotent effect handlers and explicit rescheduling. [Durable Object alarms](https://developers.cloudflare.com/durable-objects/api/alarms/)

A poison effect moves into a visible recovery state with a bounded retry policy and diagnostic context. A queue redelivery cannot mint another attempt. Projection/event delivery can be retried without replaying the runner submission.

### Cancellation and retry

For an unshared execution, cancellation first records the intent and revokes publication authority. It then requests runner termination using the existing job identity and fence. If submission was in flight, retain enough state to stop a later-discovered job. A runner keeps revocation tombstones long enough to reject delayed submission/replay.

For shared work, cancelling a consumer BuildDO revokes only that consumer's interest and eligibility to consume the result for the cancelled request. The shared-execution owner alone may advance the physical fence and terminate the job after checking remaining authorized consumers and explicitly budgeted publication, diagnostic, or cleanup operations. Supersession, consumer deadline expiry, and consumer authorization revocation follow the same distinction. Storage retention pins do not require keeping a process alive.

Retry requires a known terminal outcome, a classified retry reason, remaining attempt budget, current authorization, an eligible cleanup state, and a new fence. An uncertain side effect is reconciled before repeating it. A known test failure may be rerun for diagnostics, but the original failure remains and the rerun is labeled; it does not disappear into an aggregate green status.

Native delivery retries remain governed by its own plan/leg attempt and fresh Clearance. The convenience build retry tool cannot replace a claimed delivery operation or invent a cancel RPC that executor-v1 does not expose.

## 6. Warmup and shared execution

### Warmup is a separate resource request

The current `build_prewarm` takes a resolved build specification. Preserve that meaning. Add a separately versioned early warmup intent for the development-stage use case: a trusted recipe family, tenant/trust scope, expected use window, allowed preparation level, and budget. An optional pinned base snapshot can prepare immutable bytes; an unfinished candidate remains unknown.

The pool tracks requested versus observed readiness, expiry, recipe/image compatibility, consumer interest, and actual cost. Cancellation and expiry release interest; cleanup determines whether capacity is reusable. Warmup does not issue Verify evidence, accept a future source revision, or authorize deployment.

### Shared execution has independent consumers

After P4 qualification, a shared-execution coordinator atomically selects an applicable retained result, joins an eligible active execution, or admits a new execution generation. The action descriptor and trust boundary must match; coincidentally equal display targets are insufficient.

Each subscription includes its consumer subject, current authorization, evidence obligations, deadline, budget attribution, cancellation policy and lease. Physical results retain one original execution receipt. Consumers receive separate applicability records from Verify. Authorization changes can remove a subscriber's access without rewriting the original producer receipt or revealing another subscriber.

Do not hold all subscribers in an unbounded hot object. Cap fanout, page durable projections, shard the directory, bound event retention, and benchmark control-message amplification. A single huge shared key can still become a hot spot. Fallback to independent execution is explicit and accounted for; never claim a deduplication guarantee that has not been observed.

## 7. Artifact publication, provenance, and retention

The artifact protocol uses a prepare/upload/verify/finalize sequence. An upload grant is constrained to the build, attempt, fence, output class, maximum bytes and expiry. Content lands in staging. Finalization checks the current producer authority and validated byte digests before committing an immutable manifest and publication receipt. An artifact is addressable as complete only after that commit.

An R2 ETag is not substituted for the required content digest. Multipart uploads, partial reads, encoding and compression carry explicit byte-domain semantics. Missing or corrupted output is an integrity failure or an honest miss, never a fabricated empty artifact. Reconciliation can discover that finalization succeeded after its acknowledgement was lost.

Keep the execution receipt, source/recipe identities, actual outputs, evidence completeness, provider reference, and physical resource observations together. Diagnostics such as logs may be truncated under a declared policy; truncation and dropped events are explicit. Required evidence completeness cannot be inferred from an attractive progress bar.

Publish SLSA-compatible provenance as a versioned evidence format and use an established attestation envelope when signing is introduced. The build guest must not hold unrestricted provenance-signing authority or be able to rewrite the builder identity. A signature authenticates an assertion; it does not by itself prove hermeticity, trusted execution, or a particular SLSA level. Any level claim requires assessment of the actual build platform. [Build provenance](https://slsa.dev/spec/v1.2/build-provenance); [assessing build platforms](https://slsa.dev/spec/v1.2/assessing-build-platforms)

Retention roots include active source/build leases, unresolved outcomes, retained execution/evidence receipts, released artifact manifests, preview consumers, declared audit/legal holds, and explicit user pins. Performance-cache eviction is distinct from deleting retained release evidence. GC marks candidates, waits a safety interval, rechecks references and generations, deletes, and records physical completion. Access expiry and physical deletion are separate statuses.

## 8. Verify, approvals, and delivery

### Evidence pipeline

`ExecutionReceipt` says what a trusted execution observer recorded. `ArtifactManifest` says which persisted bytes it produced. `ApplicabilityRecord` says whether that receipt supports a consumer's exact requirements. `AdmissionDecision` says what operation is currently eligible under the selected policy and approval set. `Clearance` says whether Flightdeck's exact next delivery leg is ready under current state.

Verify may need to re-evaluate a retained result when task acceptance, policy, trust, source composition, environment, dataset, required checks, or freshness changes. Some changes require new tests; some require only new applicability; some invalidate prior evidence. Preserve the reason. A cache hit is never copied into a new approval boolean.

Test freshness is measured from the actual test execution, not the latest invocation, BEP upload, or receipt timestamp. Pin the effective test-cache policy and label cached observations. Retain original execution time and producer evidence when available; if that age/provenance cannot be established and the requirement needs fresh execution, force a qualified rerun. A newly completed invocation must not refresh an expired cached test. Bazel's default `--cache_test_results=auto` permits test-result reuse, so this requires an explicit integration rule. [Bazel test-cache option](https://bazel.build/reference/command-line-reference#flag--cache_test_results)

Native AC/CAS does not itself supply a Flightdeck producer receipt. For evidence that requires original per-action provenance, qualify a trusted cache-publication index linking namespace, action identity, result identity, writer, and original receipt. An alternative policy may explicitly trust a qualified cache authority without claiming unavailable original per-action provenance. The new invocation's evidence records cache use; it cannot claim those cached actions physically executed during that invocation. Whole-build retained-result reuse preserves its original execution receipt directly.

The live Verify reporting service currently exposes timing/count baselines and temporary evidence. Its observed budgets include 600 seconds for verification and 300 seconds for tests, whereas the build profiles allow 15–60 minutes. P0 must separate their scopes and resolve any applicable constraint explicitly. A build cannot inherit the most permissive timeout merely because another product names a larger budget.

### Approval ordering without a circular digest

For protected effects, preserve the intended chain: technical assessment of the exact subject and evidence; required OpenApproval policy/human decision set; final Verify admission bound to that set; any purpose-specific execution permit bound to the final admission; local Source or Flightdeck consumption with expected-state guards.

The earlier admission cannot include the digest of a later permit that includes the admission. Task authorization, technical assessment, source landing, release, and policy publication are different purposes. Routine effects within an approved envelope should be automated. Human attention is required only by actual policy, material scope change, missing authority, or unresolved uncertainty; a collector must not manufacture a human vote.

### Exact-candidate merge and release behavior

Source prepares an integrated candidate against expected target heads. Verify assesses that exact candidate and its ordered contributors. If target heads move, the guarded landing either still matches an explicitly qualified equivalence contract or creates a new candidate and requires the appropriate assessment. Per-package green checks on old heads do not establish integrated-main correctness.

Flightdeck consumes an immutable artifact composition and the exact accepted dependency set. Runtime environment configuration, dataset generation, migration intent, and target-state expectations remain in the delivery subject. A rebuild for a new compilation profile is a new producer; promoting the same qualified artifact preserves its digest. Rollback and compensating recovery are delivery operations with their own authority and observations.

## 9. Authorization, isolation, and trust

External clients authenticate to the intended resource/audience. Trusted internal bindings identify services but do not erase the need for an acting principal, workspace scope and current domain authorization. Credentials and signing keys are issued through a dedicated service; MCP outputs, logs and source manifests never return them.

Build code is executable untrusted input. Separate trust lanes for untrusted candidates, trusted internal builds, release-qualified builds, and any deliberately privileged packaging operation. A lane declares egress, secret access, network dependencies, output limits, cache-write permissions and retention. Reject a recipe that requests capabilities the selected runner cannot enforce.

An untrusted build cannot populate a trusted shared action cache just because it exited zero. Public dependency reuse is a distinct policy from private source reuse. A hash-known request still requires current authorization. Revocation stops future admissions and reads/subscriptions according to the defined contract; already downloaded bytes cannot be recalled, and a signed receipt remains historical evidence rather than a current grant.

For reusable runners, prevent secret-bearing filesystem state, open processes, sockets and mutable tool state from crossing an unauthorized boundary. A clean-image or qualified snapshot restore is preferable to trusting a best-effort directory deletion. The detailed Container/snapshot constraints are in the data-plane chapter.

## 10. Events, projections, and operational recovery

An authoritative event includes schema version, event ID, owner/aggregate identity, monotonic aggregate sequence, state revision, event type, observation time, producer, causation/correlation IDs, referenced input/output digests, provenance and a bounded payload. Events do not contain reusable credentials or grant access to referenced objects. A CloudEvents envelope can carry the event without replacing these domain fields. [CloudEvents specification](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md)

Persist state and event/outbox together. Consumers deduplicate by event ID, track per-aggregate sequence, and retain an applied watermark. There is no global total ordering across independent objects. A list projection includes its freshness and can direct a user to the owning build for current state. Authorization is rechecked on reads, replay and active subscriptions.

Use snapshot plus replay for reconnect. An expired or truncated cursor requires an authoritative resync rather than silently skipping history. Logs and high-frequency action progress use bounded chunk streams; lifecycle events remain low-volume authoritative transitions. Domain history, live protocol notifications, and retention/export are separate interfaces.

Recovery scans reconcile orphan reservations, stale runner leases, incomplete artifact publication, undelivered projections, unresolved external jobs, and expired pins. Operators see the exact evidence and permitted actions. Manual resolution is an audited command with expected state and a rationale; it cannot forge a successful provider receipt.

Qualification must inject restart, duplicate commands, late callbacks, missing alarms, outbox redelivery, policy revocation, corrupted blobs, partial uploads, clock skew, unavailable dependencies, quota exhaustion, and projection lag. Exercise these on actual Cloudflare resources and real runner processes before advertising the corresponding guarantees. Export and restore must preserve immutable references while fencing old authorities so recovery cannot replay a live external effect twice without reconciliation.
