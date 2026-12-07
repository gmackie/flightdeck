# Flightdeck native engine: implementation architecture

**Implementation date:** December 7, 2026. **Repository:** `gmackie/flightdeck`. **Change:** [PR #77](https://github.com/gmackie/flightdeck/pull/77). **Qualification:** development implementation; all production retirement gates remain unqualified.

This document connects the [OpenTofu replacement decision](2026-12-06-flightdeck-opentofu-replacement.md) to executable code. It describes what the native engine actually does, how its operator surfaces share authority, and how that boundary becomes the engine service within the larger Cloudflare platform. The [operator guide](../../engine/README.md) contains runnable commands. The earlier [assurance plan](2026-12-06-flightdeck-deprecation-assurance-plan.md) remains the production contract.

## 1. The delivered boundary

The native engine compiles an isolated, pinned OpenTofu stable core together with Flightdeck-owned entry points. It evaluates actual HCL, produces native saved plans, runs the native dependency graph, and persists complete state. There is no command-execution adapter hiding an upstream CLI behind a renamed binary. The separately built upstream executable belongs only to conformance.

The first executable profile permits the builtin `terraform_data` provider. That is deliberately useful for validating the engine's semantics without claiming that cloud credentials, provider RPC fencing, partial remote effects, or account recovery have been qualified. A real resource lifecycle here means actual native evaluation and stateful create/update/replace/destroy behavior. It does not mean an external service has been provisioned.

The operator receives three interfaces: a JSON CLI, an embedded responsive console, and MCP stdio. They share a single Go controller rather than reproducing approval logic in each surface. Native plan files, input values, state, and detailed diagnostics are protected artifacts. The public operation model contains resource addresses and actions, statuses, state identity, and sanitized diagnostics.

```mermaid
flowchart TD
  subgraph Surfaces["Implemented operator surfaces"]
    UI["Mobile and tablet console"]
    CLI["JSON CLI"]
    MCP["MCP stdio"]
  end
  UI --> HTTP["Loopback HTTP boundary"]
  CLI --> Authority["Local engine authority"]
  MCP --> Authority
  HTTP --> Authority
  Authority --> Gates["Plan, clearance and state checks"]
  Gates --> Core["Pinned stable Go core"]
  Core --> Builtin["Builtin terraform_data"]
  Core --> Checkpoint["Complete state checkpoints"]
  Checkpoint --> Vault["Authenticated artifact store"]
  Authority --> Vault
  Authority --> Events["Ordered retained event journal"]
  Events --> UI
```

The concrete source boundary is `engine/kernel/flightdeck/core` for the evaluator facade, `control` for authority and persistence, `transport` for HTTP/MCP, `console` for embedded assets, and `cmd/flightdeck-engine` for the process entry point. Existing analytics packages and the separate draft delivery controller are not relabeled as this implementation.

## 2. Source ownership and reproducibility

`engine/UPSTREAM.json` pins OpenTofu v1.13.11 at commit `6658f545663281227105d6de888dacedc2010bd2`, tree `0d20cfa51bb740a0ef42b5958141011f5702bfb6`, Go 1.27.4, and the upstream module, dependency files, and license. These are verified inputs, not a floating tag resolution performed on each build.

The repository keeps Flightdeck's additions as an add-only source overlay. The build assembles the complete original source tree with that overlay inside the original Go module. This preserves the core's coherent semantic dependency graph and its `internal` visibility without committing thousands of unchanged files into Flightdeck or pretending that a few copied functions constitute the engine.

The assembler checks every archived blob against the pinned tree, rejects unsafe extraction paths and source-overlay substitutions, disables Git replacement-object interpretation, refuses dirty source checkouts, and pins the Go toolchain. It retains the unmodified `go.mod` and `go.sum`, verifies the downloaded module cache, and records the resolved build information. Source identity is injected into the native executable, and startup also fingerprints the executable bytes. A saved plan from a different source manifest or executable digest cannot receive clearance or execute against the local authority. These comparisons are local integrity checks, not remote attestation against a malicious host owner.

The distribution contains the native binary, its exact assembled source, a source manifest, linked dependency notices, and checksums. New facade source has explicit MPL-2.0 headers; original covered source retains its notices. Existing independent Flightdeck packages remain under their existing licenses. [The licensing map](../../engine/LICENSES.md) describes this distinction and the corresponding-source requirement. Merely renaming or agent-editing reused code does not change its origin.

The immutable upstream reference has a separate build directory and manifest. It never receives the Flightdeck overlay and is never selected by native capability fallback. Source changes, implementation changes, reference changes, and expected conformance results can therefore be reviewed independently.

## 3. Configuration and semantic contract

Configuration is captured before evaluation. Native `.tf` and `.tofu` files and confined local modules are read into a memory filesystem, parsed there, and stored in the saved plan's configuration snapshot. Inputs come from an explicit JSON object. A later edit to the original directory cannot silently replace the program that a clearance approved.

The profile supports the stable core's typed input handling, resource dependencies, count/for-each expansion, local module relationships, output evaluation, moved addresses, lifecycle replacement ordering, normal planning, refresh-only planning, and destroy planning for the permitted builtin resource. Tests cover these operations with state assertions and action expectations. This is a declared subset; inherited code is not a blanket claim of compatibility for every upstream feature.

The capability gate rejects external providers and data sources, remote state, provisioners, external module packages, remote backend/cloud configuration, ephemeral inputs, imports/forget/remove paths, JSON configuration, and experimental runtime activation. Host filesystem functions and dynamic template evaluation are rejected before execution, including `core::` aliases. Source/module symlinks and local module escapes are rejected. Apply revalidates the saved archive, backend binding, dependency selections, supported state, configuration snapshot, resource operations, and capability profile.

These checks make sealed execution predictable within the development profile. They do not make the process an OS sandbox against a hostile same-user actor, bound every possible computational expansion in HCL, or restrict an arbitrary future provider's cloud API calls. A customer runner must add process/container isolation, resource limits, credential scope, egress policy, and a provider qualification registry before admitting external effects.

## 4. Exact plans and clearance

A public plan contains its ID, native-plan digest, mode, creation time, source-directory label, resource actions, safe diagnostics, initial state identity, engine identity, policy version, execution status, and current clearance metadata. Its encrypted record additionally stores native saved-plan bytes and detailed private diagnostics.

Clearance is issued only for an executable, unconsumed plan whose state identity, engine build, and capability policy still match. It has an unpredictable ID, exact plan digest, reason, expiration, and consumed flag. Reissuing clearance replaces the previous clearance. Expiration is checked at execution. Plans that are already used or whose state changed require a fresh plan and decision.

In this local implementation, clearance is an operator action over a private filesystem/bearer capability. It is not a signed organization identity assertion, separation-of-duties proof, or production auto-approval policy. MCP cannot grant clearance by default; an operator may launch that process with the explicit `--allow-clearance` capability. This makes the process grant visible instead of allowing an agent tool to manufacture an approval implicitly.

The Cloudflare installation must replace that local operator boundary with current Nathan/People identity, Gatekeeper action/target authorization, trusted environment policy, and OpenApproval decisions. Candidate configuration can propose a flight plan but cannot weaken environment requirements. Policy-approved automatic clearance evaluates the same exact subject as a human decision: source, configuration, artifact, native plan, state generation, provider/profile, target ownership, and required Verify evidence.

## 5. State and failure semantics

The local home contains an owner-only encryption key, authenticated plan records, immutable content-addressed state snapshots, an authenticated state head, protected recovery checkpoints, and a run marker. AES-GCM authenticates both bytes and the artifact's relative name. Substituting one valid encrypted plan at another plan path fails authentication.

State identity is the tuple of digest, lineage, serial, and generation. The controller verifies that decoded state metadata agrees with the authoritative head. A conditional commit checks the previous head, writes and syncs the next snapshot, reads and authenticates it, then atomically replaces and syncs the head. Duplicated or stale plans cannot become valid merely by retaining a matching filename or approval ID.

One OS advisory lock covers state-changing operations in one home. It is separate from plan approval and separate from the guarantees required for external writer fencing. It is not safe to copy a home to multiple active hosts and consider their independent locks a distributed authority.

The following diagram shows the operator workflow. Expired and stale clearance are derived conditions; they do not rewrite a stored plan's status. Replanning creates a new plan ID and preserves the old record.

```mermaid
stateDiagram-v2
  [*] --> Planned: Native plan captured
  Planned --> Blocked: Validation or capability refusal
  Planned --> Cleared: Exact subject approved
  Cleared --> Cleared: New clearance replaces old clearance
  Cleared --> Expired: Clearance expires
  Expired --> Cleared: New clearance approved
  Cleared --> Stale: State or build changes
  Cleared --> Applying: Lock and checks pass
  Applying --> Applied: State readback and head commit
  Applying --> Failed: Partial state committed
  Applying --> Held: Interrupted or persistence uncertain
  Held --> Recovered: Checkpoint reconciled
  Held --> Held: Missing or conflicting evidence
  Recovered --> Planned: Create new plan ID
  Failed --> Planned: Create new reconciliation plan ID
  Stale --> Planned: Create new plan ID
```

Before applying, the controller writes an initial protected checkpoint and an in-flight marker, consumes clearance, and records start. Native state hooks persist complete intermediate state. When the core returns, the controller first attempts to preserve the complete final state, including final output/check changes, then persists diagnostic metadata. A metadata write failure cannot justify dropping newer known state. A checkpoint or diagnostic failure keeps the recovery hold.

Normal completion commits the state and final plan result before removing the run marker. A failed native apply can still produce usable partial state; that state is preserved and the plan becomes consumed and failed. A lost process or uncertain persistence boundary leaves a visible hold. Restart never silently retries a plan with its previous clearance.

Recovery requires the original build and profile. It authenticates the checkpoint and run marker, verifies the current state is either the run's original base or the already-committed checkpoint generation, and commits the latest durable checkpoint if appropriate. It invalidates the old plan and clearance and records the operator reason. Missing, corrupted, incompatible, or conflicting artifacts keep the hold. Recovery does not invent a successful rollout or discard resources to make an inventory appear clean.

This recovery contract currently concerns state-only resources. Once external providers are admitted, an ambiguous provider result requires provider-specific observation and reconciliation. Canceling a process, expiring a lease, or advancing a Durable Object epoch does not prove that an old cloud writer is fenced. Traffic rollback, code rollback, schema compatibility, data restoration, and desired-state reconciliation remain different operations.

## 6. Operator UX and MCP parity

The console is built into the native binary. Its action queue prioritizes blocked, stale, expired, failed, and recovery-held plans. A detail view presents native legs, resource actions, current clearance, state identity, and an ordered stream of actual events. Known state mismatches disable execution controls and explain why a new plan is needed. The backend remains authoritative if a state transition races with the browser.

The design uses charcoal surfaces, deep sky blue focus/activity, compact typography, restrained status colors, and animation tied to real pending operations. It adapts to phone/tablet widths and has reduced-motion behavior. Completed flights remain historical; a recovered interrupted flight says that a new plan is required. Closing a request dialog does not claim to cancel an operation already submitted.

There is no fabricated cloud latency or green service-health meter. This implementation has native operation events and semantic checks; Dataflare rollout-health evidence is a separate integration. The wider Flightdeck design reference still illustrates the full-system deployment cockpit. The engine console makes its live capability subset explicit.

HTTP requires a bearer capability for every API request, exact loopback Host validation, and same-origin browser requests. No authenticated state is embedded in the static shell. A token supplied in a fragment is scrubbed from the address bar and retained only for that session. Protected diagnostic detail requires an explicit local CLI disclosure; it is absent from HTTP/MCP and normal plan/event responses.

MCP uses the same controller methods and errors. Modern `2026-07-28` requests provide their protocol version and capabilities on each request; legacy `2025-11-25` clients use initialization. Unknown or missing modern metadata fails explicitly. The implementation does not advertise unimplemented Tasks or subscriptions. Request cancellation matches decoded request IDs, not their textual escape representation, and the event API uses ordered cursors. The local process's filesystem capability supplies authority; self-reported MCP client information is never an authorization identity.

The event journal retains 4,096 entries and returns at most 1,000 per read. An expired cursor forces an explicit snapshot reload and a visible history-gap indication. This is an operational window, not an immutable long-term organizational audit service.

## 7. Cloudflare-native destination

The local controller establishes contracts that can be moved behind the Cloudflare authority without moving the Go evaluator into a Worker. The Effect service remains responsible for workflow composition, authorization, retry classification, typed errors, and cancellation propagation. The native engine runs in an isolated job process/container with bounded resources and registered capabilities.

```mermaid
flowchart TD
  subgraph Entry["Customer account entry points"]
    Web["Flightdeck web and mobile"]
    Agents["Remote MCP clients"]
    Source["SCM and Verify events"]
  end
  Web --> API["Worker: Effect delivery service"]
  Agents --> API
  Source --> API
  API --> Policy["Identity, policy and clearance"]
  Policy --> Authority["DO: flight and state authority"]
  Authority --> Ownership["Canonical target ownership registry"]
  Authority --> Dispatch["Queues and execution scheduler"]
  Dispatch --> Runner["Isolated native Go engine jobs"]
  Runner --> Provider["Qualified provider hosts and adapters"]
  Provider --> Targets["Cloud and cluster targets"]
  Runner --> R2["R2: sealed plans and state snapshots"]
  R2 --> Authority
  Authority --> Projection["D1: query and catalog projections"]
  Authority --> Stream["DO event streams and durable outbox"]
  Stream --> Web
  Stream --> Dataflare["Dataflare telemetry and rollout analysis"]
  Dataflare --> Policy
```

This diagram is the destination integration, not a claim that PR #77 deploys those Workers or Durable Objects. In particular, draft delivery PR #69 remains a separate change with its own limitations and validation.

| Service | Required role before customer execution |
| --- | --- |
| Effect Worker API/MCP | Shared action/target authorization, admission, typed operation requests, and redaction; no independent UI bypass |
| Flight/state authority DO | Serialized admission, exact clearance subject, conditional state-pointer commit, run/recovery authority, durable outbox |
| Canonical ownership registry | Cross-project aliases, account/region/physical target identity, parent-child constraints, transfer and quarantine |
| R2 | Immutable sealed plan/state/evidence objects, pinned object versions, verified upload/readback, protected pending references and retention |
| D1 | Fleet/project/environment/query projections and search; never the source of mutation authority or an alternative lock |
| Queue/scheduler | Fair bounded dispatch, recovery of delivery attempts, duplicate handling, cancellation/hold propagation; queue delivery is not mutation authorization |
| Go runner/provider host | Stable native core, complete state, provider identities/capabilities, credentials, egress and process isolation, uncertain-effect classification |
| Verify | Exact source/artifact correctness evidence, failed-CI diagnostic links, independent native conformance and signed acceptance receipts |
| Dataflare | Fresh rollout measurements, coverage and provenance, traces/log links, explicit missing/stale-data holds |
| Atlas | Systems, component dependencies, owners, environments, schemas and resource/provider capability catalog |
| People/Gatekeeper/OpenApproval | Current identity, authorization, eligible approvers, policy-owned automatic clearance, durable approval decisions |

The customer wizard must collect these bindings and trusted policy inputs, verify account scope, provision the authority/artifact/queue/projection infrastructure, validate runner reachability, run a disposable lifecycle and recovery exercise, then expose only qualified capability profiles. A successful account installation cannot silently grant every provider family. Each additional adapter or provider must state its supported plan/apply/readback/recovery contract.

## 8. Multiple systems, previews and rollout health

Flightdeck's eventual hierarchy is organization → project/system → environment → flight plan → flight → leg. A native resource plan is a leg's sealed execution artifact, not the entire release pipeline. Build artifacts, application deployment adapters, data-branch operations, health observation, publication, and recovery legs can coexist while preserving their different semantics.

The adapter boundary must support Alchemy, Wrangler, Vercel, CDK, Kubernetes, Helm, cdk8s-generated resources, and native resource execution without giving every adapter the privileges of the broadest one. cdk8s describes Kubernetes manifests; replacing its operational role requires a manifest/field-ownership contract and reconciliation behavior, not a cosmetic command substitution. A provider registry should distinguish synthesis, validation, planning, execution, readback, traffic switching, data branching, and recovery capabilities explicitly.

Full-system previews require an environment graph: branch-specific service endpoints/bindings, schema/data shape, durable state, queues, storage, outbound integration policy, secrets and identity boundaries, and Verify tests against the deployed graph. Sensitive production data must be transformed into approved production-shaped datasets with recorded provenance before entering a less-trusted environment. Database and object-store adapters must declare whether they clone, export/import, snapshot, replay, or synthesize; a named preview branch does not establish those semantics by itself.

Blue/green and canary legs need exact artifact identity, deploy/readiness observations, traffic authority, a metric baseline, a bounded analysis interval, minimum sample/coverage requirements, and an explicit hold/fail/recovery policy. Dataflare evidence must identify the flight, environment, version, interval, and query/policy revision. Missing, stale, invalid, or insufficient measurements cannot become a pass. The same health decision must appear in mobile UI, desktop diagnostics, and MCP.

During rollback, the controller must distinguish changing traffic to an already healthy artifact from applying an infrastructure recovery plan or restoring data. Desired state must be advanced or quarantined so that another reconciler does not undo recovery. A mobile operator should see the action required, its evidence, the safe recovery choices, and links to detailed Verify/Dataflare pages; desktop can expose the full dependency graph and diagnostic trail.

The local native implementation supplies the exact execution-artifact/state/clearance boundary for this larger graph. It does not supply full-system preview data branches, external traffic control, or rollout metrics. Those remain explicit integration and qualification work rather than simulated backend success.

## 9. Verification and retirement evidence

```mermaid
flowchart TD
  Pin["Reviewed source and toolchain pins"] --> Native["Flightdeck native build"]
  Pin --> Reference["Unmodified reference build"]
  Cases["Independent scenario contracts"] --> Harness["Lifecycle and refusal harness"]
  Native --> Harness
  Reference --> Harness
  Faults["Storage, approval and interruption cases"] --> Harness
  Native --> Browser["Real API phone and tablet checks"]
  Harness --> Evidence["Source-bound build and test evidence"]
  Browser --> Evidence
  Evidence --> Ledger["Production qualification review"]
  Accounts["Disposable account and recovery observations"] --> Ledger
```

Verification layers have distinct purposes. Assembler tests reject source/pin/path substitutions. Native core tests exercise HCL and state semantics. Controller tests cover exact clearance, expiration, build changes, stale state, artifact authentication, partial recovery, missing authority data, state identity, private diagnostics, and event cursors. Transport tests cover HTTP authentication/origin/host constraints, MCP versioning, strict arguments, clearance parity, framing, and request identity. Console tests cover decisions, freshness, and event behavior; browser checks exercise the real native API where a browser runtime is available.

The black-box harness drives the built executable through create, no-op, replacement, destroy, refusal, and privacy cases. The unmodified upstream binary provides an additional semantic comparison with separate state and configuration roots. It does not replace independent expectations and cannot reveal all shared upstream defects. Real account/provider acceptance and fault injection remain necessary before claiming production replacement.

All gate qualifications remain `unqualified`. Green CI is evidence that the declared implementation behaves under the tested conditions. It does not certify arbitrary providers, customer roles, backup/restore governance, cross-host ownership, distributed fencing, Cloudflare data-branch semantics, health-based production rollout, or incumbent migration. The ledger preserves those proof obligations rather than turning source existence into retirement approval.

## 10. Next implementation boundaries

The source baseline and native evaluation path are implemented. The local saved-plan/state/recovery path is a working subset of the planned native apply milestone, and the console/MCP are real operator integrations for that subset.

The next release boundary is a managed provider profile: pinned binary/schema/identity, a dedicated provider host, credential and egress controls, a complete RPC/effect journal, error and cancellation classification, full private-state preservation, and a disposable real-target lifecycle including ambiguous outcomes. An adapter cannot claim generic rollback where its underlying API cannot support it.

In parallel, the Cloudflare controller needs canonical physical ownership, trusted environment policy, queue fairness, conditional R2 pointer publication, recovery/outbox correctness, customer installation and restoration, and remote identity/MCP authorization. Only after the applicable controller and engine gates pass for an inventoried scope can an incumbent Atlantis/OpenTofu/Terraform path be retired. Greenfield targets can qualify the native path directly; they do not need a fictional legacy migration.

### Primary references

- [Pinned OpenTofu source](https://github.com/opentofu/opentofu/tree/6658f545663281227105d6de888dacedc2010bd2), including the stable `internal/tofu` context, `internal/plans/planfile`, and `internal/states/statefile` APIs.
- [OpenTofu v1.13.11 release](https://github.com/opentofu/opentofu/releases/tag/v1.13.11).
- [MCP versioning and compatibility](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning), [discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover), [tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools), and [stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio).
- [Flightdeck assurance plan and cited infrastructure sources](2026-12-06-flightdeck-deprecation-assurance-plan.md), [replacement gap analysis](2026-12-06-flightdeck-replacement-gap-analysis.md), and [qualification ledger](flightdeck-deprecation-qualification.json).
