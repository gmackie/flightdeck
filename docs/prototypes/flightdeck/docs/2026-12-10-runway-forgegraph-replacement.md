# Runway: replacing ForgeGraph deployment orchestration

Status: implementation foundation and staged migration design. Updated December 10, 2026.

Runway is the canonical name of the deployment product previously called Flightdeck and Branchline. Its owner-private design workspace is https://runway.comfygait128.chatgpt.site. Flight Plans, Flight Legs and Clearance remain the product vocabulary. This plan supersedes earlier naming and makes replacement of ForgeGraph's deployment responsibilities an explicit objective.

## Product outcome

An engineer or agent selects an immutable Source candidate, sees the effective build and release plan, and follows one durable flight through build, verification, candidate deployment, promotion and health observation. The same authorized operations are available in the responsive UI, REST and MCP. Runway owns deployment state, artifact identity, target ownership, release policy, preview lifecycle, operator recovery and audit history.

Two execution providers are first-class:

1. **Cloudflare Workers Builds** for supported Worker/web workloads with a connected repository and a reviewed candidate-only build profile.
2. **A private fleet, including the existing Hetzner CI nodes**, for native Source acquisition, Bazel and larger monorepos, custom toolchains, persistent caches, Linux/ARM, macOS, Windows and specialized hardware where a qualified pool exists. Retain Tailscale and start Hetzner adoption through an authenticated outbound agent; Cloudflare Tunnel is an optional gateway transport.

Build-provider choice and deployment destination are independent. A private builder may produce a Worker candidate. A managed build may supply an immutable candidate consumed by Runway's deployment authority. Neither choice creates approval, verification or a health observation.

The scope of the ForgeGraph replacement is deployment orchestration and its build/executor dependencies. Source is the source authority, Verify is the evidence authority, Nathan/Gatekeeper supply identity and policy, OpenApproval supplies independently issued human receipts when policy requires them, and Dataflare supplies operational observations. Existing analytics packages in this monorepo retain their separate migration path.

## Implemented in this increment

| Surface | Implemented behavior | Boundary |
| --- | --- | --- |
| Hosted workspace | Runway brand, new URL, responsive execution-provider planner, migration rehearsal, architecture and downloads | Design data is labeled; no provider is represented as connected without observations |
| Provider planning | Workspace/project/source-scoped registrations, immutable source/configuration digests, capability and resource checks | Client requests cannot supply registrations, endpoints or credentials |
| Managed adapter | Start by pinned commit; current trigger fingerprint check; provider state, logs and cancellation clients | Not connected to production dispatch; needs qualified configuration and durable admission |
| Private-fleet adapter | HTTPS/JSON client, operation identity, lease/epoch, bound pool/node/slot allocation, receipt validation and cancellation | No live broker, node agent, capacity authority or fleet dispatch is installed by these contracts |
| Fleet profile and adoption preview | Server-owned hosting/network/transport/protocol/owner/lane/driver/isolation/toolchain/pool profile; deterministic pending stages and static checks | Inventory is `not-connected`; static declarations do not prove readiness, reserve capacity or transfer authority |
| Migration inspection | Already-parsed ForgeGraph configuration becomes a deterministic target inventory, mapping blockers and configuration digests | Never executes imported commands or transfers controller ownership |
| Ownership transfer planning | Fresh target observation, fencing epoch, bound proof references, ordered forward/reverse handshake | Produces reviewable plans only; proof-authority resolution and external mutation are separate work |
| REST/MCP | Authorized provider catalog, build planning, fleet adoption preview and ForgeGraph target import preview | These endpoints create no builds, deployments, node enrollments, ownership transfers or clearances |
| Existing delivery authority | Durable plans, clearance, attempts, target locking, executor bridge, receipt readback, outbox and audit | Existing production prerequisites and explicit unavailable capabilities remain enforced |

The separate remote Bazel work in PRs [76](https://github.com/gmackie/flightdeck/pull/76) and [78](https://github.com/gmackie/flightdeck/pull/78) supplies the BuildDO/acquisition/executor foundation. It remains a separate branch stack; this change does not silently merge it or claim its activation. Reconcile its contracts with the provider clients before durable remote-build dispatch is enabled.

## Architecture and authority

```mermaid
flowchart TD
    Source["Source candidate"] --> Runway["Runway API and MCP"]
    Runway --> Build["BuildDO and attempts"]
    Build --> Managed["Cloudflare Builds"]
    Build --> Fleet["Private fleet broker or gateway"]
    Managed --> Artifact["Immutable artifact manifest"]
    Fleet --> Artifact
    Artifact --> Verify["Verify verdict"]
    Verify --> Release["Runway target coordinator"]
    Release --> Target["Deployment target"]
    Target --> Health["Observed health"]
    Health --> Release
```

BuildDO owns one logical build, not one tunnel or ephemeral process. Attempts retain their own provider operation IDs, configuration/toolchain digests, lease epochs, logs, evidence and artifacts. A provider transition or retry creates an explicit new attempt. It never rewrites a prior attempt or silently changes execution cost, data location or trust policy.

A transport reconnect or change is different from a provider replan: reconcile the original operation before deciding whether a new attempt is safe. Pool capacity must be allocated by one shared authority across BuildDOs, legacy schedulers and transports. A per-build record alone cannot prevent two controllers from counting the same physical slot.

The target coordinator owns the physical target across every workspace and flight. A lock keyed only by a UI workspace is insufficient when two workspaces name the same Worker, host or cluster. Deployment commands bind the expected live revision and ownership epoch, record intent before I/O, and reconcile the same provider operation after an interrupted acknowledgement.

R2 stores immutable source/artifact manifests, bounded log chunks and evidence; D1 or other read projections support the UI; Durable Objects own admission, leases and target state. Queue events wake reconciliation and projection. Browser refresh timers never advance authoritative execution.

### Identity tuple

Every execution and promotion must be traceable through:

```text
workspace + project + repository authority + exact source revision + source tree digest
  + build recipe/toolchain/configuration digests + provider registration revision
  + pool/reviewed pool revision + scheduler ownership epoch + node/slot allocation
  + logical build + attempt + provider operation + lease/fencing epoch
  + artifact manifest digest + Verify subject/verdict + target identity/current epoch
```

An identifier, callback or preview URL alone is not evidence. Imported historical ForgeGraph records retain their original producer and timestamps. Runway does not reissue them as native Runway approvals or manufacturing new success receipts.

## Provider selection

| Workload/constraint | Default route | Admission requirements |
| --- | --- | --- |
| Worker/web application in a supported connected repository | Cloudflare Builds | Exact repository/commit, reviewed trigger, isolated candidate target, supported image and resource limits |
| Source-native repository without an approved managed mirror | Private fleet | Qualified Source acquisition with manifest verification |
| Bazel monorepo, large compilation or persistent remote cache | Private fleet | Hermetic toolchain, declared action platform, pool capacity, isolated cache namespace |
| macOS/iOS, Windows, ARM or accelerator requirement | Matching private pool | Real registered platform capabilities; no automatic emulation claim |
| Managed limits exceeded or trigger configuration changed | Block or propose private-fleet replan | New plan/attempt, policy and cost review; never silently reroute existing clearance |
| No qualified provider or unavailable capacity | Queued/blocked with reason | No fabricated runner, timer-driven completion or local bypass |

Current documented managed limits are summarized with official references in [Build providers](2026-12-10-runway-build-providers.md). Treat them as a dated provider profile. A workload that fits RAM and duration is not automatically supported: source integration, toolchain, isolation, artifact and promotion semantics also matter.

Cloudflare build triggers can deploy production by default. Register an upload-only candidate profile or an explicitly isolated preview/staging target. A command string check is a useful guard, not a security boundary: arbitrary build code must not possess production-capable credentials. Keep production mutation in the trusted deployment service, and review the candidate account/target and credential authority separately.

## Private fleet and existing Hetzner nodes

The [Hetzner adoption plan](2026-12-10-runway-hetzner-fleet.md) is the execution plan for preserving existing hosts, Tailscale and warm caches while transferring scheduling authority. Its audit found distinct Forgejo Actions and native ForgeGraph CI paths in a pinned GitHub mirror. Forgejo is authoritative, the deployment revision differed from the available mirror, and live node inventory was not exposed. Reconcile that source/deployment gap before relying on the observed contracts at runtime; dated operations capacity is not live capacity.

The outbound agent path is the first adoption target. The existing transport pattern still needs a durable Runway claim, lease, cancellation, terminal outbox and restart-recovery contract. A VPC gateway is an independent optional transport, not a prerequisite for adopting Hetzner nodes.

```mermaid
flowchart TD
    Control["Runway BuildDO"] --> Capacity["Pool capacity authority"]
    Capacity --> Broker["Durable fleet broker"]
    Agent["Outbound runner agent"] <--> Broker
    Broker --> VPC["Optional VPC Service"]
    VPC --> Connectors["Stable cloudflared replicas"]
    Connectors --> Gateway["Fleet gateway"]
    Agent --> Pool["Fenced executor partition"]
    Gateway --> Pool
    Pool --> Cache["Private CAS and artifacts"]
```

This is the target runtime architecture. The current increment implements planning/profile and adapter contracts; it does not connect inventory, allocate capacity or dispatch jobs.

When choosing a gateway, use a Workers VPC Service for its fixed host and port. Verify origin TLS and use an application-scoped grant; origin mTLS is an additional control where configured. A public HTTPS Tunnel hostname behind Access Service Auth is another option for the JSON control API when VPC is unavailable. Never expose arbitrary SSH, Docker sockets or host administration through a build endpoint. An ordinary Worker does not acquire tailnet membership by fetching a private hostname; use an explicit gateway bridge or outbound agent.

Tunnel connectors remain stable while build executors scale behind the gateway. Replicas improve connectivity availability; they do not schedule jobs, enforce per-tenant concurrency or replace a load balancer. The scheduler needs pool labels, queue fairness, quotas, isolation, heartbeat/lease expiry, draining, cost accounting, and bounded process-tree cancellation.

Keep Bazel REAPI/gRPC and bulk action data in the supported private network. Public Tunnel hostnames and Access reverse proxy must not be presented as a drop-in Bazel gRPC service. Use HTTPS/JSON for Runway-to-gateway control. Cloudflare's exact networking limits and references are in the provider research document.

### Separate CI paths and lanes

| Existing system or lane | Migration requirement | Initial Runway admission |
| --- | --- | --- |
| Forgejo Actions | Retain native runner/job/run IDs, all-label matching, queue ownership, per-job limits and existing work; observe without re-enqueueing | Legacy protocol observations do not admit new Runway work |
| Native ForgeGraph CI | Preserve repository/host affinity as provenance; replace it with an explicit qualified Runway allocation contract | Legacy driver/protocol remains blocked until qualified |
| General container lane | Reserve a real partition and reconcile old work before scheduler handoff | Only with the Runway owner, open admission, qualified protocol/driver/sandbox and pinned toolchain |
| Database-serial lane | Preserve serialization until per-run database isolation and a separate admission contract exist | Blocked in the current private-build planner |
| Production-host lane | Preserve deployment authority and host headroom; do not use as CI overflow | Blocked in the current private-build planner; target deployment migration remains separate |

The profile separates hosting, node network, control transport, protocol, scheduler, admission, lane, execution driver, isolation, toolchain digest, pool identity/revision and ownership epoch. Every new private build requires a profile; a lease must bind its reviewed pool and ownership epoch to the specific node/slot. Attempt lease epochs remain separate from scheduler ownership epochs. Static fields and valid lease-shaped data do not establish actual capacity or sandbox enforcement.

The fleet adoption preview always retains live-inventory, capacity, runtime qualification, recovery and handoff blockers until the missing services exist. All stages remain pending and activation/mutation flags remain false. Historical reads and cancellation use the original accepted provider snapshot and operation identity, so later admission closure does not strand existing attempts.

### Fleet admission and recovery

The future broker or gateway durably records an operation ID and request digest before starting a process. Repeating that ID with the same digest returns the same operation; a changed digest conflicts. An attempt receives a lease ID, accepted expiry and monotonically increasing attempt epoch, bound to the pool ownership epoch and physical allocation. Workers renew only their own active lease. An expired or superseded worker cannot publish artifacts, mark completion or deploy. Cache writes and artifact registration must check the applicable attempt/tenant identity. Reusing a slot still requires observed process cleanup; lease expiry or stale-job bookkeeping alone does not prove it is free.

Disconnection is an unknown outcome. The controller reads the same operation; it cannot schedule duplicate work merely because a tunnel or acknowledgement was lost. Cancellation is requested and then observed. Builds already producing side effects require explicit effect classification. Capacity or connector health never substitutes for an execution receipt.

Build processes receive read-only source access and narrowly scoped artifact upload capability. They do not receive the gateway's grants, Tunnel token, broad Cloudflare API token or deployment credentials. Separate untrusted PR pools from trusted release pools. If a build needs a secret, declare its reference and permitted operation, and prevent it from entering logs/cache/artifacts.

## ForgeGraph capability replacement map

| ForgeGraph responsibility | Runway owner | Required parity before retirement |
| --- | --- | --- |
| App/stage/target inventory and deployment config | Target registry and versioned Flight Plans | Import mapping, unsupported-field review, canonical target identity |
| Commit-triggered builds | Source event adapter plus BuildDO | Immutable candidate, dedupe, branch policy, exact build recipe |
| Build/deploy nodes | Managed provider or private pool | Capacity, isolation, grants, lease loss, draining and cancellation |
| Build logs and job progress | Attempt events/log chunks | Cursor replay, truncation, retention, secret handling |
| Worker release | Qualified Workers deploy/promotion adapter | Artifact/version identity, target fence, readback, health window, rollback compatibility |
| Systemd/host or cluster deployments | Separate fleet deployment adapter | Trusted host identity, immutable image/package, atomic release behavior and recovery |
| Pages/mobile/config-only targets | Explicit per-platform adapter | Mapping stays blocked until that target class has qualified behavior |
| Environment variables and secrets | Versioned config plus secret references | Equivalent scope/rotation, no exported secret values |
| Deployment history and audit | Imported provider records plus Runway events | Original provenance retained; no invented acceptance or reconstructed signatures |
| Health checks and rollback | Observation/recovery legs | Bounded actual measurements, data compatibility and rehearsed restoration |
| MCP and UI operations | Shared authorized command service | Tenant checks, idempotency, exact binding, event replay and honest unavailable states |

Do not delete `.forgegraph.yaml` or disable its deployment webhook during a name change. The existing configuration in this monorepo targets the legacy analytics Worker, which remains a distinct live workload. Its target can be a migration candidate only after the same qualification and ownership transfer as any other application.

## Import and target ownership transfer

The import API accepts an already-parsed configuration object. Parsing YAML is an input concern, not permission to execute its commands. Unsupported platforms and fields are visible blockers. Arbitrary script/health URLs are never fetched during inspection, and raw secrets or credential-bearing URLs are refused. Target configuration digests include inherited stage settings and health policy, not only the innermost target block.

The first output is read-only: `currentWriter: forgegraph`, `executionEnabled: false`. A migration preview cannot establish that the old writer is frozen or that the new writer has credentials.

This target migration is separate from fleet scheduling adoption. The fleet path imports runner identities, reserves a capacity partition, drains current jobs, revokes old admissions and acquires a fresh scheduler ownership epoch with executor acknowledgement. Completing that path does not change target write authority or authorize disabling a deployment webhook. The [fleet adoption stages](2026-12-10-runway-hetzner-fleet.md#executable-adoption-sequence) and the target stages below produce different evidence.

| Phase | Concrete result | Go/no-go condition |
| --- | --- | --- |
| Inventory | Imported target, source mapping, secret references, observed current revision, configuration digest | Every live target and existing controller accounted for |
| Shadow | Runway reads deployment state and computes plans without writes | Observations and identity match ForgeGraph/provider records |
| Staging | Same artifact built, verified and exercised in an isolated target | Logs, evidence, health and cancellation paths work |
| Recovery rehearsal | Previous compatible artifact restored and observed | Code/config/data recovery limits recorded and tested |
| Freeze and drain | ForgeGraph admits no new work for this target; active and unknown operations resolved | Fresh authoritative freeze/drain receipts |
| Transfer | Old automation loses write authority; next target epoch is acquired by Runway | One writer at mutation boundary, exact scope and revocation proof |
| Canary and observe | Runway promotes the exact candidate and observes health | Policy-defined traffic/health window passes |
| Retire target path | Old target-specific trigger removed or held disabled | Retained history and a tested ownership-restoration procedure |

Two forms of rollback must remain distinct. **Application rollback** restores a compatible prior artifact under the current controller. **Ownership restoration** freezes/drains Runway, revokes its authority, and grants ForgeGraph a fresh epoch with an exact target/configuration binding. A failed canary does not itself authorize both controllers to write.

The implemented ownership planner validates structured proof references and temporal ordering to prepare a review. It intentionally returns `canExecute: false`, even when the input checklist is complete. A production transfer service must resolve trusted proof authorities, verify revocation/current ownership and perform the fenced external transition. Client-supplied booleans or proof-shaped JSON cannot do that.

## API and MCP

All production-control-plane paths below require the existing Nathan/Gatekeeper authorization. Planner operations are scoped through the durable coordinator's existing workspace read authorization and create no execution operation.

| REST | Canonical MCP tool | Effect |
| --- | --- | --- |
| `GET /api/v1/workspaces/:workspaceId/execution/providers` | `runway_execution_providers` | Safe registered provider summaries |
| `POST /api/v1/workspaces/:workspaceId/execution/plan` | `runway_build_plan` | Immutable candidate-only build proposal |
| `GET /api/v1/workspaces/:workspaceId/execution/fleets/:providerId/adoption` | `runway_fleet_adoption_preview` | Read-only fleet profile, static blockers and pending adoption stages; no enrollment or handoff |
| `POST /api/v1/workspaces/:workspaceId/migration/forgegraph/inspect` | `runway_forgegraph_import_preview` | Read-only target import/mapping report |
| Existing plans/flights/commands/receipts/events routes | `runway_*` delivery tools | Existing guarded coordinator behavior |

Existing `flightdeck_*` delivery tool names remain compatibility aliases of the same handlers. Site build resources advertise `runway://`; legacy `flightdeck://` reads resolve to the same service. Protocol extensions are advertised only when implemented; an ordinary durable build/flight handle is not represented as MCP task support.

## Rename and compatibility boundaries

Runway is the UI, documentation, MCP display name and new hosted origin. Current links in Source and Verify must be updated so contextual return navigation reaches the new origin. The old `source=flightdeck` handoff token and receiver path may remain accepted compatibility contracts until both producers and receivers migrate together.

Do not rotate registered OAuth audiences, scope/action keys, Durable Object classes, namespace bindings, cache partitions, immutable artifact bytes or target IDs through text replacement. Those are identities with state and authorization attached, not branding. The existing `FLIGHTDECK_*` configuration keys and policy actions remain explicit compatibility names in this increment. Fresh installs should follow a separately reviewed identity migration before using new registered authority names.

The GitHub monorepo remains `gmackie/flightdeck` while it contains legacy analytics SDKs/workloads and Runway. It is a source location, not the deployment product's name. Moving Runway into a separate repository, or renaming the shared repository, requires a planned package/workflow/source-mirror migration. Canonical product docs and tools must not invent a `gmackie/runway` repository that does not exist.

Browser-local prototype history is origin-bound. Renaming the hosted URL does not migrate localStorage from the old hostname. Backend identities and immutable artifacts are unaffected; no automatic demo-history transfer is claimed.

## Qualification and delivery sequence

1. **Name and inspect:** publish Runway, repair peer navigation, land provider/migration plans and APIs, preserve all existing controller identities.
2. **Durable build integration:** connect provider clients to BuildDO/attempt storage; record intent before start; reconcile ambiguous acknowledgements, event duplication and cancellation races.
3. **Existing Hetzner fleet customer zero:** implement authenticated inventory and capacity ownership, then the durable outbound broker/agent contract. Retain Tailscale, reserve or drain one general lane, fence the previous scheduler and qualify Source acquisition, isolation, cancellation, cache and artifact behavior. Add VPC/Tunnel only if that transport is selected; qualify the Bazel driver independently.
4. **Managed build customer zero:** register one isolated Worker candidate profile, confirm source mapping and reviewed trigger digest, deliver events/logs/artifacts and prove no production side effect from untrusted code.
5. **Deployment and recovery:** qualify Worker promotion/readback, bounded health observation, compatible rollback and exclusive physical target ownership.
6. **Target cutover:** execute the reviewed freeze/drain/revoke/epoch handshake for one target. Expand to other platforms only after each adapter meets parity.

Acceptance evidence must cover the source/configuration/target identity on each exact candidate. Include unknown start outcome, provider status vocabulary drift, stale trigger settings, duplicate events, dropped log pages, expired leases, stale callbacks, tenant cache isolation, digest mismatches, denied production writes from a build, external target drift, interrupted promotion and recovery. Passing local contract tests is useful evidence about the implementation; it is not a production cutover receipt.

Fleet acceptance additionally requires authoritative source/deployment reconciliation, observed capacity and scratch space, physical partition accounting across both CI systems, durable terminal results, executor cleanup acknowledgement and stale-owner rejection after scheduler handoff. A successful tunnel check, static adoption preview or fresh heartbeat cannot substitute for these receipts.

## References

- [Verified Cloudflare build and private fleet research](2026-12-10-runway-build-providers.md)
- [Existing Hetzner fleet adoption, source audit and runtime acceptance plan](2026-12-10-runway-hetzner-fleet.md)
- [Delivery control plane and activation requirements](https://github.com/gmackie/flightdeck/blob/feat/runway-build-providers-and-forgegraph-migration/apps/delivery/README.md)
- [Trusted executor contract](https://github.com/gmackie/flightdeck/blob/feat/runway-build-providers-and-forgegraph-migration/apps/delivery/docs/executor-contract.md)
- [Runway native engine](../../engine/README.md)
- [Current public ForgeGraph target configuration](../../.forgegraph.yaml)
- [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/)
- [Workers VPC](https://developers.cloudflare.com/workers-vpc/)
- [Cloudflare build event subscriptions](https://developers.cloudflare.com/workers/ci-cd/builds/event-subscriptions/)
