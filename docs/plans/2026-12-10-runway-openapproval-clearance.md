# Runway clearance gates with OpenApproval

Status: Runway request/read APIs, admission checks, private bridge client, execution-claim handling and result outbox are implemented in source. The OpenApproval companion implements a private Worker entrypoint and SQLite Durable Object lifecycle. Production policy, identity, Verify and human-assurance adapters remain unqualified and unconnected. The UI is synthetic, with live operations disabled. No production approval, credential operation or deployment is activated by this change. Research and source review: December 10, 2026.

This extends the [flight-manifest plan](2026-12-10-runway-flight-manifests.md), [secure intake contract](2026-12-10-runway-secret-intake.md) and [Cloudflare secret lifecycle](2026-12-10-runway-cloudflare-secrets.md).

## Product contract and ownership

Every clearance should answer: **what operation, on which exact inputs, under which policy, supported by which evidence, for how long, and used for which outcome?** Automated policy and manual review use the same approval system of record. Automation produces a recorded decision; a human review supplies independently verified approval evidence. Neither path silently starts deployment.

Runway presents the next useful action: request clearance, inspect missing evidence, open the review page, resume a pending request, or reconcile execution. Agents use the same service as the UI. Existing authorization carries forward within its scope; a pending human review should not create repeated requests or generic approval prompts.

| System | Fact it owns |
| --- | --- |
| Source | Immutable repository, candidate and source identities; accepted-source evidence through its qualified contracts. |
| Verify | Exact checks, evidence and current verification verdict. An approval cannot manufacture a passing verdict. |
| OpenApproval | Durable request, automatic decision or independent human quorum, policy identity, expiry, revocation and execution claim. |
| Nathan / People | Authenticated identity, delegation and canonical person/group facts, through qualified integrations. |
| Gatekeeper | Current permission for the actor to perform the operation on the registered resource. |
| Runway | Flight version, exact execution subject, local clearance consumption, environment ownership, operation intent and observed result. |
| Alchemy / executor | Qualified provider execution and native observations for the approved operation. It cannot issue its own clearance. |

The private authority adapter independently resolves current policy, Verify evidence, reviewer eligibility and human assurance. Caller-supplied `approved`, group membership or assurance flags never establish these facts. Code ownership and application ownership from Create/Atlas inform policy; they do not automatically confer approval authority.

## Action gate matrix

The concrete v1 adapter authorizes the existing `flightdeck.leg.dispatch` action. That historical wire name is retained for compatibility; the product is Runway. Secret and richer manifest mutations need their own versioned subjects and qualified execution paths.

| Operation | Required subject and evidence | Delivery status |
| --- | --- | --- |
| Deploy an environment leg | Existing flight subject, artifact, configuration, environment epoch, predecessors, current Verify and authorization. | Implemented v1 request/admission/claim path; live providers still require qualification. |
| Promote a flight manifest | Exact composition, target leg, binding snapshot, concrete Alchemy plan and state preconditions. | Existing artifact/manifest references can participate in v1; detailed manifest-plan admission remains future integration. |
| Provision a credential | Approved requirement, supply method, source reference for supported transfer, destination, consumer, scope template, lifetime, custody operation and ownership epoch. | Future custody authorization adapter; current intake API remains metadata planning. Human entry uses an isolated authenticated surface; agent requests use provider-side mint/store or references. |
| Use a secret-backed capability | Exact brokered action, consumer, reference, scope and use lifetime. | Future operation-specific use grant. Possessing a reference grants no authority. |
| Bind a secret generation | Exact environment mapping change, consumer, generation reference and observed runtime compatibility. | Future binding clearance; successful intake does not authorize binding. |
| Rotate a credential | Old/new mappings, compatibility window, consumer checks, rollback/revocation obligations. | Future staged rotation integration. Values and value hashes stay outside approval records. |
| Revoke a credential or binding | Exact target, affected consumers, emergency policy and observed revocation outcome. | Future provider revocation integration. Revoking approval is already a distinct bridge operation. |
| Roll back or repair deployment | Exact recovery plan, retained artifact, current state, schema/data compatibility and evidence. | Can be represented only by a qualified explicit leg; general recovery planning/execution remains future work. |

These are separate approvals. Permission to provision access does not grant permission to use it; permission to bind access does not authorize deployment. Recovery needs current authority even when it restores an earlier artifact. A manual reviewer cannot waive the subject's mandatory Verify checks; any future exception mechanism requires its own explicit policy and implementation.

The [protected credential intake contract](2026-12-10-runway-protected-credential-intake.md) is host-independent. Credential bytes bypass ordinary model/tool transcripts and OpenApproval records; clients receive safe references and status. Provisioning, use, binding and deployment retain separate decisions even when the UI presents one continuous workflow. No particular editor or agent host is required, and no live secret provider is enabled.

## Immutable subject and registered policy

The existing `ClearanceSubject` remains schema version 1. It binds workspace, run, plan revision, leg and attempt, adapter revision, specification, candidate, artifact, configuration digest, environment/fencing epoch, predecessor receipts, required checks and clearance policy. Historical subjects are not rewritten. The [runtime](../../packages/delivery/src/runtime.ts) and [OpenApproval contract](../../packages/delivery/src/openapproval.ts) maintain that boundary.

The new envelope separately binds requester, flight initiator, OpenApproval policy ID/revision and the canonical digest of the resolved Verify verdict. When a leg has no verdict requirement, the digest covers canonical `null`. Digests use `sha256:` and 64 lowercase hexadecimal characters. Canonicalization sorts object keys bytewise and preserves array order.

OpenApproval derives `rwc_<digest>` from the complete immutable intent. Transport command IDs and changing local flight versions are excluded. Repeating the same pending intent retains its request and original expiry. Changed inputs, evidence, requester or policy do not inherit a decision. Expired or rejected intent is never silently renewed.

`RUNWAY_CLEARANCE_POLICIES` maps an exact workspace, plan ID, plan revision and leg to a pinned OpenApproval policy. Clients cannot select a weaker policy. All new application-level grant and dispatch admission, including automatic legs, requires this registry and the new authority. Legacy records remain readable; the old generic reviewer-receipt route is not a fallback for new admission.

The [synthetic registry example](../examples/runway-clearance-policies.json) contains metadata only. Its placeholder digests do not register a real policy. `OPEN_APPROVAL_CLEARANCE` selects the named private bridge, while `OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN` is supplied through secure server configuration; neither the token nor secret values belong in a manifest or approval request.

The leg's existing `policyRevision` still identifies its Verify policy where checks are required. The OpenApproval registration is a separate policy identity. Both are compared through their respective contracts; using the same informal policy name is insufficient.

## Automatic decisions and independent human review

An automatic request becomes approved only when the private authority reports a current permit for the exact operation. Its record contains policy and evidence identity without fabricated human votes. A policy may require human review even for an automatic leg; it cannot weaken an explicit manual quorum.

Manual requests remain pending until the required distinct, eligible canonical people approve. OpenApproval revalidates recorded approvals on subsequent reads and execution claims. Duplicate approval IDs, duplicate people and duplicate actor identities cannot occupy multiple quorum positions. The requester and flight initiator are excluded. The production authority must additionally resolve aliases, linked accounts, beneficiaries and accountable humans behind delegated agents.

Runway's current Nathan MCP grant context identifies an agent principal, including browser-acquired grants. An issuer/subject pair is not proof of an independently authenticated human or an action-bound verification ceremony. Runway therefore exposes no public or MCP human-approve command. The private `decide` operation requires a `reviewAuthorizationRef` resolved independently against the exact request and assurance requirement. That private reference is not persisted or echoed in receipts.

The production authority and protected human review application are not supplied by this increment. Synthetic test authority responses exercise the lifecycle; they cannot qualify real group membership, human independence or strong verification. The existing Nathan group bridge does not become a deployment approval service merely by changing labels.

## REST, MCP and private transport

The implementation uses Cloudflare service bindings to the named `RunwayClearanceBridge`, with a dedicated machine credential. There is no public-network fallback. Service bindings support private Worker-to-Worker calls, but do not automatically propagate the caller's Access authentication context; explicit downstream authentication and authorization remain required. [Cloudflare service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)

| Public Runway surface | Behavior |
| --- | --- |
| `POST /api/v1/workspaces/:workspaceId/flights/:runId/clearance-requests` | Request/reconcile exact clearance; requires `Idempotency-Key`. Pending returns HTTP 202, current request, optional review URL and `Retry-After`. |
| `GET /api/v1/workspaces/:workspaceId/flights/:runId/clearance-requests/:requestId` | Revalidate the selected request against current leg/version/verdict inputs. |
| `runway_clearance_request` | Same request service; structured identifiers and stable `commandId`. |
| `runway_clearance_get` | Same current-state inspection service. It does not approve, grant or dispatch. |
| Existing flight command surface | Grant/dispatch takes `approvalRequestId`; trusted services resolve the decision and other proofs. |

Request permission uses `runway.clearance.request` with the existing write scope; inspection uses `runway.clearance.read` with the read scope. Gatekeeper evaluates the registered delivery resource. Decisions, actor identity and policy are not public request fields. Closed schemas and opaque errors reject injected fields, values, duplicate query parameters and malformed identifiers without reflecting them.

For example, these synthetic MCP arguments request a decision after the exact subject and Verify reference have been resolved:

```json
{
  "workspaceId": "acme",
  "runId": "flight-2048",
  "commandId": "approval-submit-2048-production-1",
  "input": {
    "legId": "production",
    "expectedVersion": 3,
    "subjectDigest": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "verdictId": "verdict-2048-production"
  }
}
```

Retry an unchanged pending submission using the same command ID and intent. Runway durably reserves its fingerprint before calling OpenApproval. Reusing that key for different intent fails. A provider response is checked against subject, identity, evidence and policy before its request ID is saved; a malformed response cannot poison the reservation with an unrelated request.

Grant/dispatch attempted while review is pending returns `approval_pending` with HTTP 409 and bounded details such as:

```json
{
  "requestId": "rwc_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "reviewUrl": null,
  "retryAfterSeconds": 15,
  "retryable": true
}
```

That pending observation is not cached as a completed flight command. After review, retry the original command only while its expected flight version and inputs remain current. A version conflict requires fresh inspection; it is not permission to substitute new inputs under the old key. MCP preserves equivalent status and retry details without claiming a background MCP task or event subscription was created.

`OPEN_APPROVAL_REVIEW_BASE_URL` is optional trusted configuration. It must be an HTTPS base ending in `/`, without credentials, query or fragment; Runway appends the encoded request ID. The destination must independently authenticate the reviewer. The ID is not a bearer capability. An absent base yields `null`; this change creates no public review page.

**Inspection limitation:** Runway's current request/get methods require fresh Verify evidence and an exact current flight binding before reaching OpenApproval. They are admission-oriented views, so expired evidence can prevent inspection through these routes. A separately authorized historical-status endpoint is future work; callers must not bypass checks or represent the current API as that archive view.

The actual private bridge exposes JSON POST methods `/v1/runway/submit`, `/read`, `/decide`, `/revoke`, `/claim-execution` and `/record-result`. Read requests carry workspace, request ID and authenticated actor; decisions/revocations/claims additionally carry their exact revision and idempotency inputs. Successful replies contain `{ ok: true, data: { request } }`. The [wire mirror](../../packages/delivery/src/openapproval-wire.ts) follows the companion's `contracts/runway-clearance.ts`. The default public OpenApproval Worker remains closed.

## Durable execution and reconciliation

OpenApproval uses one SQLite Durable Object per deterministic request. Revision check, transition, command ledger and application history commit together. External authority calls occur outside the synchronous transaction; the pre-call revision is compared before accepting the result. Runway separately coordinates local flight ownership and dispatch in its existing coordinator. Cloudflare's SQLite API provides `transactionSync()` for grouping these storage writes; it does not make remote provider effects part of that transaction. [Durable Object SQLite storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)

The [dispatch bridge](../../apps/delivery/src/providers.ts) follows these boundaries:

1. Grant resolves current Verify/OpenApproval evidence. Dispatch resolves it again and checks fresh Gatekeeper authorization.
2. Runway atomically consumes local clearance and persists the deterministic operation intent and applicable environment lock.
3. Before executor POST, it reads OpenApproval and claims that exact operation. Stable decision, policy, evidence, authority epoch and subject must still match.
4. The issuer bounds the claim to the request expiry, current authority expiry and at most 30 seconds. A replay returns the same permit and expiry; it cannot renew execution authority.
5. After awaited authority calls, Runway rechecks local running state, operation identity and clearance/authorization expiry before sending the executor request.
6. Native result recording and the OpenApproval result-outbox entry commit atomically. The outbox settles the exact operation/permit/receipt and retries until acknowledged.

Fresh claimed permits must have no prior result or receipt. Terminal settlement acknowledgements must match the expected result and receipt. An older unknown observation cannot downgrade a settled success or failure. A timeout preserves uncertainty; it is not a reason to repeat executor POST. Existing execution is reconciled by operation identity, including after restart. A known pre-dispatch refusal records no external execution effect; an ambiguous response retains the environment fence.

Revocation before claim blocks execution. Revocation after claim may race provider dispatch: the record preserves a cancellation request and uncertain effects rather than claiming rollback. Local rechecks narrow that window but cannot create a distributed transaction. Executor-side fencing, current permit validation, cancellation and provider readback remain qualification requirements. Historical execution results may settle after expiry or policy drift under separate current reconciliation authority; this never grants permission to execute again.

The [SQL store](../../packages/delivery/src/store.ts) preserves local outcomes if OpenApproval is unavailable. A successful provider observation and an acknowledged approval-ledger settlement remain distinct facts. Neither is proof that an application is healthy or a secret consumer works; those require their own observations.

## UI, audit and future events

The clearance workspace shows operation, environment, consumer, policy, evidence, eligible reviewers, expiry and next action. Compact checkpoint rows keep Verify, OpenApproval and Runway admission separate. Its scenarios cover automated and manual paths, repeated pending submission, denial, stale inputs/policy, expiry, revocation, outage and cancellation. Manual approval with failing Verify remains blocked. The local request-detail anchor is explicitly a demonstration, and all live controls remain disabled. Current browser QA is blocked by the available preview environment; it is not claimed as verified.

OpenApproval stores append-only application history; Runway stores flight events and result-outbox records. Application-level protections are not administrator-proof audit evidence. Independent witnessing, retention controls and compliance exports need qualification.

Scoped event projection, MCP task subscriptions and notifications are planned, not implemented here. Proposed events include request pending, decision issued, review eligibility changed, clearance stale, claim acquired and result settled. Deliveries must carry metadata references, event identity and revision, support replay/deduplication, and re-resolve current authority before acting. A notification should link to the authenticated review page and explain the real blocker. Notification delivery never counts as approval, and events never transport credentials or private human-authorization references.

## Rollout and acceptance gates

The audit baseline is [OpenApproval PR #2](https://github.com/gmackie/open-approval/pull/2), pinned at `64cc8b5f8b0236e917676035957434f4fbdbd059`. Its [Worker](https://github.com/gmackie/open-approval/blob/64cc8b5f8b0236e917676035957434f4fbdbd059/src/bridge/worker.ts) implements a private Nathan group-change bridge and closed public ingress. It does not implement Runway's former generic `/api/v1/receipts/:id` assumption. The published [companion draft PR #3](https://github.com/gmackie/open-approval/pull/3), branch `feat/runway-clearance-bridge`, is stacked above that baseline at commit `790dabaaabfe86d518a3869d49db61540ce7e87d` (tree `fee0fe22581ec98021ee20737221fccebabe61ba`). Its [contract](https://github.com/gmackie/open-approval/blob/790dabaaabfe86d518a3869d49db61540ce7e87d/contracts/runway-clearance.ts), [Worker](https://github.com/gmackie/open-approval/blob/790dabaaabfe86d518a3869d49db61540ce7e87d/src/runway/worker.ts) and [integration notes](https://github.com/gmackie/open-approval/blob/790dabaaabfe86d518a3869d49db61540ce7e87d/docs/runway-clearance.md) supply the distinct Runway bridge and preserve the Nathan integration. Review both product changes together before rollout.

The real cross-repository workerd/SQLite check passes at this source checkpoint. With both checkouts' pinned dependencies installed, run from `apps/delivery`:

```sh
RUNWAY_OPENAPPROVAL_CHECKOUT=/absolute/path/to/open-approval npm run test:openapproval
```

The helper requires an absolute companion checkout, dry-builds both Workers and uses the companion's pinned Miniflare runtime. It exercises the actual private bridge with synthetic authority and executor fixtures; it establishes interoperability, not production identity or human-assurance qualification.

First qualify the production authority: exact policy registration, current Verify provenance, actor/delegation authorization, canonical person/group membership, action-bound human assurance and separate historical-reconciliation permission. Then qualify an authenticated review application and its trusted URL. Install private service bindings and separate credentials through the approved secret process; keep them outside source, command arguments and browser state. Enable one exact staging policy mapping only after the shared contracts pass.

| Acceptance area | Required evidence |
| --- | --- |
| Automatic/manual parity | Both return durable authority records; manual quorum cannot be replaced by auto mode or caller truth flags. |
| Exact identity | Changed artifact, environment epoch, verdict, policy, requester or reviewer eligibility invalidates unused clearance. |
| Human independence | Self-review, aliases, delegated beneficiaries and duplicate canonical people cannot satisfy quorum. |
| Pending/replay | Same intent retains request/expiry; conflicting key reuse fails; restarts do not duplicate requests or executor effects. |
| Races | Cancellation during authority I/O, revocation around claim, expired grants and stale local versions block or preserve uncertainty correctly. |
| Settlement | Local outcome/outbox atomicity, lost acknowledgement, late results and unknown-to-terminal progression are observed. |
| Privacy/protocol | REST/MCP parity, opaque malformed-input errors, no value-bearing approval fields and independently authenticated navigation. |
| Real consumer | One automated and one manually reviewed staging flight use a qualified executor and independent runtime observation. |

Source tests cover protocol, state-machine, SQLite and native workerd boundaries with synthetic authorities. Passing them does not certify the missing production adapters. After staging qualification, add versioned manifest-plan and secret-action subjects, suite notifications and historical inspection, then migrate a controlled ForgeGraph environment. Production ownership transfer remains a separate approved operation.

## Distribution flight leg clearance extension (proposed)

Publishing TestFlight builds, submitting App Store review, releasing App Store versions, publishing npm/UPM packages, moving OCI tags and deprecating published packages are **separate actions** from the implemented v1 `flightdeck.leg.dispatch` bridge. Do not treat the existing deployment clearance as permission to publish. Each requires a new versioned subject, exact artifact/metadata digest, registered target profile, provider namespace/version/channel, expected remote state, policy digest, actor/ownership epoch, Verify verdict, OpenApproval decision and fenced one-time operation. The first-party Runway publisher must recheck current provider state at execution and reconcile lost acknowledgements.

Policy examples: automatically clear an internal test channel only under a registered policy and current Verify result; require independently qualified manual release approval where publishing externally. Apple and npm independently enforce their own review or 2FA steps, which OpenApproval cannot impersonate. A partially published flight is retained with per-leg receipts and explicit remediation rather than falsely rolled back. See [distribution flight legs](2026-12-10-runway-distribution-flight-legs.md) for adapter and qualification details.

This extension is **documented only**. The existing private bridge and runtime do not authorize these distribution actions.
