# Runway: adopting the existing Hetzner CI fleet

Status: implemented planning contracts plus a staged runtime adoption plan. Updated December 10, 2026. No nodes were enrolled, jobs dispatched, services restarted, caches pruned, credentials rotated, tunnels changed or deployment authority transferred by this work.

## Decision

Support the existing Hetzner hosts as a Runway private fleet while retaining Tailscale for their current private connectivity and administration. Start with an authenticated outbound agent/broker contract, drawing on the existing ForgeGraph agent's HTTPS polling and WebSocket transport. A narrow HTTPS gateway through `cloudflared` and Workers VPC is an optional additional transport. Adopting CI capacity does not require replacing the network or the production deployment agent.

Transfer scheduling authority for an explicit capacity partition independently of transport. Preserve warm caches, toolchain knowledge and existing work, but qualify execution isolation and durable cancellation before new Runway jobs are admitted. Forgejo Actions, native ForgeGraph CI and deployment target ownership require separate mappings and handoffs.

This plan extends [Build providers](2026-12-10-runway-build-providers.md) and [ForgeGraph deployment replacement](2026-12-10-runway-forgegraph-replacement.md). It does not turn existing runners into Bazel REAPI workers by changing a label.

## Evidence and authority

The read-only audit inspected the private GitHub mirror of ForgeGraph, on `effect4-migration`, at source revision `10187f4`. Its repository instructions identify **Forgejo as authoritative and GitHub as a mirror**. The deployment records returned by the ForgeGraph connector identified a different revision; that revision was unavailable in the inspected mirror. These are pinned source observations, not an attestation of the deployed implementation. Reconcile the authoritative source and running agent versions before writing an adapter against them. [Source authority][fg-authority]

The exposed connector did not provide live node/runner inventory. The operations guide's fleet snapshot is dated August 17, 2026. Its lane and capacity constraints are inputs to revalidate, not a current fleet count, health reading or scheduling grant. This document deliberately contains no private machine names, network addresses, node identifiers or deployed revision identifier. [Dated operations constraints][fg-operations]

| Evidence available | What it establishes | What it does not establish |
| --- | --- | --- |
| Pinned mirror source | Agent transport, CI contracts and configured execution behavior at that revision | Production source parity, installed versions or runtime success |
| Dated runner operations guide | Intended separation of general, database and production work | Current free slots, hardware inventory or current job limits |
| Existing provider registration | Reviewed static routing, scope and capability declarations | A reachable agent, enforced isolation or available capacity |
| Read-only adoption preview | Deterministic requirements, blockers and pending migration stages | Enrollment, drain completion, scheduler handoff or dispatch permission |

## What is implemented now

The code in [build-providers.ts](https://github.com/gmackie/flightdeck/blob/feat/runway-build-providers-and-forgegraph-migration/apps/delivery/src/build-providers.ts) supports a server-owned `FleetProfile`, includes it in the registration fingerprint, and validates it for new private-build admission. A profiled attempt's allocation binds the pool, pool revision, ownership epoch, node and slot. The accepted lease expiry participates in the attempt identity and receipt/cancellation validation; the scheduler ownership epoch is distinct from the attempt's lease epoch.

[fleet-adoption.ts](https://github.com/gmackie/flightdeck/blob/feat/runway-build-providers-and-forgegraph-migration/apps/delivery/src/fleet-adoption.ts) produces a deterministic preview from the trusted registration. It reports eight pending stages and static configuration requirements. Its evidence is explicitly `inventory: not-connected`, `nodeCount: null`, `freeSlots: null`, `currentWork: unknown` and `deployedAgentProtocol: unverified`. Its `dispatchEnabled`, `operationCreated`, `authorityTransferred`, `networkChanged` and `transferReady` flags remain false, even if every static requirement is configured.

| Surface | Contract | Effect |
| --- | --- | --- |
| REST | `GET /api/v1/workspaces/:workspaceId/execution/fleets/:providerId/adoption` | Authorized read-only preview of the selected server-owned private-fleet registration |
| MCP | `runway_fleet_adoption_preview(workspaceId, providerId)` | The same preview; accepts no caller-supplied profile, hosts, commands or credentials |
| Provider planning | Existing build-plan API and MCP | Reject new private work without the required qualified profile and scoped build requirements |
| Private adapter | Existing HTTPS/JSON client with lease allocation binding | Local protocol validation; not a deployed broker or node agent |

The increment does **not** implement a live fleet registry, inventory importer, node agent, capacity authority, durable fleet broker, live dispatch, scheduler transfer service or production isolation proof. A valid allocation object checks identity consistency; it does not reserve a real slot. Static declarations never establish live readiness. A future runtime admission transaction must consult trusted current observations and allocate capacity before dispatch.

Historical read, log, cancellation and reconciliation operations retain the original accepted registration snapshot and operation identity, using current machine credentials. Closing admission or publishing a new profile must not strand an already accepted operation. Older accepted registrations without the new profile remain a historical compatibility case; they cannot admit new work or acquire a new allocation by being relabeled.

## Current execution paths and migration consequences

The audited agent already initiates outbound HTTPS polling and a WebSocket connection. Native CI selects repository-bound work rather than advertising itself to a generic free-capacity scheduler. Its claim changes queued work to running atomically before execution. The reviewed path does not supply the complete Runway lease, cancellation, durable terminal-outbox and physical cleanup contract. The generic hub's command acceptance is also not a durable build acceptance receipt. [Agent transport and execution][fg-agent], [CI dispatch and reports][fg-web]

| Current path | Audited behavior | Runway treatment |
| --- | --- | --- |
| Forgejo Actions | `act_runner` with Docker/Podman, workflow labels, configured capacity and per-job resource caps; runner/job/run observations come from Forgejo | Import its own provider identities and queue state. Preserve label semantics and current work. Keep Forgejo queue ownership until a dedicated lane is deliberately handed off. |
| Native ForgeGraph CI | Repository-to-host affinity; `nix`, `mise` and `manifest` drivers; sequential work in the dispatcher | Import separately as `forgegraph-native`. Port the outbound transport behind `runway-fleet-v1`; implement durable attempt, lease, cancellation and recovery semantics. |
| Scheduled jobs | A separate asynchronous runner has journal/recovery behavior and different execution-user assumptions | Keep out of generic build enrollment. Recovery in this subsystem is not evidence that native CI already has the same guarantees. |
| Deployment agent | Handles deployment-specific operations and recovery independently of CI | Retain the existing writer until its target adapter, health policy, rollback and target ownership fence are proven. |

The importer must retain provider-native IDs and provenance, source collection time, freshness, completeness, queue totals and current-work observations. Runner-name matching is not immutable identity. A failed or missing snapshot must not clear previously observed work; a complete empty snapshot has a different meaning. An expired heartbeat or stale-job bookkeeping update does not prove that a process has stopped or that its slot is safe to reuse. [Reporting and identity implementation][fg-agent], [CI state implementation][fg-web], [Provider identity schema][fg-schema]

### Execution lanes

| Lane | Existing constraint to revalidate | New private-build behavior in this increment | Runtime exit condition |
| --- | --- | --- | --- |
| `general-container` | General CI still shares a physical host budget with other services and legacy work | Eligible only with the Runway protocol, Runway owner, open admission, a qualified driver, sandbox policy and pinned toolchain | A capacity partition is reserved, fenced and qualified; all per-job limits and host headroom are enforced |
| `database-serial` | The dated guide describes a serialized database-coupled lane | Blocked for new Runway build admission | A separately implemented database isolation and scheduling contract; capacity is not expanded by renaming the lane |
| `production-host` | The dated guide separates production host work from CI | Blocked for new Runway build admission | A qualified trusted deployment adapter and target handoff; this lane never becomes general CI overflow |

The guide's capacity-one database and production lanes are historical constraints to confirm, not live allocations. Preserve all-label workflow matching and per-job container limits. A runner daemon's systemd limit does not by itself constrain job containers started under another daemon. Drain before any future runner restart or configuration change. [Runner operations constraints][fg-operations]

## Server-owned profile

Hosting, networking, control protocol, scheduler authority and execution capability are independent. The implemented profile makes each explicit:

| Field | Current values or meaning | Admission significance |
| --- | --- | --- |
| `hosting` | `hetzner`, `other` | Location/provider identity; does not imply connectivity or capacity |
| `nodeNetwork` | `tailscale`, `private-network` | Existing node connectivity; can remain Tailscale with either control transport |
| `controlTransport` | `outbound-agent`, `cloudflare-vpc`, `tailnet-bridge` | Declared control path to qualify; none is a live connection assertion |
| `protocol` | `runway-fleet-v1`, `forgejo-actions`, `forgegraph-native` | New work requires `runway-fleet-v1`; legacy values describe observed or historical integrations |
| `scheduler` | `forgegraph`, `runway` | New work requires `runway`; this declaration alone cannot perform the handoff |
| `admission` | `closed`, `draining`, `open` | New work requires `open`; draining retains the current owner |
| `lane` | `general-container`, `database-serial`, `production-host` | New private builds currently require `general-container` |
| `executionDriver` | `legacy`, `container`, `bazel-driver`, `bazel-reapi` | Legacy is blocked. Bazel requests require a Bazel driver; other supported requests require the container driver. |
| `isolation` | `unqualified`, `sandboxed` | New work requires the reviewed sandbox policy; runtime enforcement still needs evidence |
| `toolchainDigest` | Reviewed digest or `null` | New work requires a pinned digest, independently of the control protocol |
| `poolId` | Stable logical capacity-partition identity | Must match the accepted lease allocation |
| `poolRevision` | Digest of reviewed pool configuration | Covers identity, capacity partition, limits, toolchain and cache policy; must match the lease |
| `ownershipEpoch` | Positive scheduler ownership fence | Must match the lease allocation; advances on ownership transfer, independently of attempt epochs |

Changing these fields changes the registration fingerprint and therefore the plan identity. A caller cannot replace an endpoint, select a different node, enable admission or claim a toolchain through build-request arguments. The server-owned registry must retain accepted revisions for historical operations.

The initial observed profile should remain legacy/closed/unqualified until its actual contracts are established. Do not prepopulate a claimed Runway owner, sandbox or open admission to make a preview appear complete. Even a fully configured future profile continues to show live-inventory and handoff blockers until the missing services provide trusted evidence.

## Target architecture and transport matrix

One BuildDO records each logical build and its append-only attempts. A separate capacity authority owns the shared pool budget and grants a fenced physical allocation. The outbound broker or optional gateway durably accepts the operation; the executor enforces that allocation and produces replayable events and terminal evidence. Source supplies the immutable candidate, Verify evaluates the exact artifact and attempt, and the deployment coordinator remains the target writer authority.

```mermaid
flowchart TD
    Build["BuildDO and attempts"] --> Capacity["Pool capacity authority"]
    Capacity --> Broker["Durable fleet broker"]
    Agent["Outbound runner agent"] <--> Broker
    Broker --> VPC["Optional VPC Service"]
    VPC --> Gateway["Private fleet gateway"]
    Agent --> Slot["Fenced executor slot"]
    Gateway --> Slot
    Slot --> Evidence["Artifact and Verify evidence"]
    Evidence --> Target["Separate target coordinator"]
```

This diagram describes the target runtime. The profile, preview and adapter contracts do not deploy these components.

| Path | Purpose and qualification | Status/decision |
| --- | --- | --- |
| Outbound agent over HTTPS polling/WebSocket | Narrow claims, heartbeats, event replay, cancellation and receipts; authenticate the node and scope its grants | First Hetzner adoption path. Reuse the existing transport pattern but implement and qualify the Runway contract. |
| Workers VPC Service → `cloudflared` → HTTPS gateway | Fixed destination and origin TLS/mTLS; gateway can reach the existing node network | Optional private ingress. Keep stable connectors separate from executor scaling. |
| Tailnet-aware gateway or broker bridge | An explicit gateway member reaches tailnet services on behalf of Runway | Optional alternative. Ordinary Worker `fetch()` does not attach the Worker to a tailnet. |
| Public Tunnel HTTPS hostname with Access Service Auth | A deliberately configured JSON control gateway with application-level authorization | Alternative only if needed and qualified; not required for Hetzner adoption or private VPC routing. |
| Tailscale mesh / qualified Hetzner private network | Existing administration, node communication and private cache/REAPI paths | Retain current topology first; evaluate any route or network change separately. |

### Cloudflare qualification

Use a narrow Workers VPC Service for a known gateway. It fixes the destination host and port and supports verified origin TLS, custom certificate authorities and client certificates. A service update replaces its configuration, so provisioning must preserve the complete TLS policy. Workers VPC is currently beta. [VPC Services][cf-vpc-services]

Current VPC documentation requires `cloudflared` 2025.7.0 or later, QUIC and outbound UDP 7844. Its connectors establish outbound connections and do not require opening public runner ports. Replicas supply connector availability; they do not schedule jobs or distribute capacity. Generic Tunnel HTTP/2 fallback is not sufficient evidence that Workers VPC is supported. [VPC Tunnel requirements][cf-tunnel]

Keep control operations bounded HTTPS/JSON. VPC Networks `connect()` currently supports plaintext TCP only; use HTTPS `fetch()` for a TLS gateway. Cloudflare documents gRPC through private Tunnel subnet routing, not public Tunnel hostnames, and Access reverse proxy is not a gRPC authorization boundary. Keep Bazel REAPI and bulk action data on separately qualified private paths. [VPC Networks][cf-vpc-networks], [gRPC limitations][cf-grpc]

### Tailscale and Hetzner qualification

Retaining Tailscale does not require installing another route-owning VPN on each node. A co-located `cloudflared` connector can reach a narrow gateway while current node routes remain intact. Test the connector's actual process/container namespace, DNS, origin certificate and gateway reachability; host networking assumptions do not establish container connectivity.

Tailscale userspace mode supplies SOCKS5/HTTP proxies that applications must deliberately use. `tsnet` can embed a tailnet member in a Go gateway. Tailscale Serve is private to the tailnet; Funnel exposes a selected service publicly. Do not treat a hostname or Funnel URL as evidence of a private bridge. [Userspace networking][ts-userspace], [tsnet][ts-tsnet], [Serve][ts-serve], [Funnel][ts-funnel]

Qualify any later WARP/Mesh, exit-node or subnet-route change separately. Tailscale documents overlapping route and VPN conflicts, including use of the CGNAT address range. Adding an outbound connector is distinct from changing a host's routing authority. [Other VPNs][ts-other-vpns]

Determine whether actual hosts are Hetzner Cloud, dedicated servers or mixed before generating network configuration. Cloud private networking documents MTU 1450; dedicated vSwitch setup documents 1400. Test representative artifact transfers and nested container MTU as well as health probes. This is a path qualification requirement, not a proposal to renumber or rebuild existing hosts. [Cloud technical details][hetzner-cloud], [Dedicated vSwitch][hetzner-vswitch], [MTU troubleshooting][hetzner-mtu]

## Execution and recovery contract to implement

The future broker must persist a command identity and request digest before acknowledging acceptance or starting a process. The same command and digest return the same operation; a different digest conflicts. The allocation binds pool, reviewed pool revision, scheduler ownership epoch, stable node/slot, attempt lease and accepted expiry. Node identity and credentials can rotate without inventing a new operation identity.

A transport reconnect or switch must reconcile the original operation. An ambiguous start acknowledgement is `outcome_unknown`, not a reason to start on a second path. Heartbeats renew only the currently owned lease. Expired or superseded work cannot register trusted artifacts or terminal success; physical cleanup still needs an acknowledgement before the slot is reused. Record cancellation intent durably, escalate to bounded process-tree termination, and reconcile cleanup and terminal evidence after agent restart.

The executor needs a durable terminal-result outbox, monotonic event cursors, bounded logs, artifact manifests and idempotent receipt handling. MCP exposes typed build intentions; it must not expose the legacy hub's general shell, secret-read or host-configuration command vocabulary. Deploy credentials and gateway grants remain outside build processes. [Legacy agent boundary being replaced][fg-agent]

Preserve warm Actions, pnpm and Nix stores where compatible, with explicit disk quotas and cache trust partitions. Do not prune or migrate caches as an incidental enrollment step. Preserve digest/toolchain/platform identity, prevent untrusted cache writes from becoming trusted release evidence, and measure actual free scratch space at admission.

The inspected native sandbox retains host networking, and its resource enforcement depends on the available runtime/cgroup path. Its current configuration is not proof of a sandbox suitable for arbitrary untrusted builds. Qualification must demonstrate per-attempt workspaces, bounded CPU/memory/processes/disk, denied host-daemon access, scoped network access and cleanup. Fail closed when required limits are unavailable. [Native sandbox implementation][fg-sandbox]

## Executable adoption sequence

These eight stages match the preview's pending stage IDs. A later execution service must produce the evidence described below; reading the preview does not run a stage.

| Stage | Work to perform | Required evidence and stop condition |
| --- | --- | --- |
| `inventory` | Add authenticated read adapters for Forgejo Actions and native CI; import their distinct identities, timestamps, completeness, queue totals and active work without re-enqueueing | Source/deployed revision reconciliation and fresh inventory. Stop on unknown ownership, incomplete current-work data or ambiguous identity. |
| `identity` | Verify stable node/slot identity, physical capacity partitions, actual driver/toolchain, per-job limits, scratch space and cache policy | Signed or trusted observations tied to a reviewed pool revision. Name matching, advertised labels and nullable capacity are insufficient. |
| `shadow` | Compare Runway observations and plans against the current owner while preserving Tailscale and existing admissions | Matching provider IDs and outcomes with provenance; no duplicate work, new capacity claim or authority change. |
| `qualify` | Implement and test the outbound broker/agent contract, or the optional scoped gateway; use an isolated test partition | Durable acceptance, restart recovery, cancellation/cleanup, terminal outbox, sandbox and artifact evidence. Stop if any required bound or receipt is unavailable. |
| `reserve` | Obtain an explicit canary partition from the current owner and account for co-located services and existing jobs | Reservation of actual CPU/memory/disk/slots; no double counting across pools, controllers or transports. |
| `drain` | Close old admissions for that partition and resolve active and unknown operations | Fresh old-owner drain and executor cleanup receipts. A stale snapshot, cancel request or lease expiry is insufficient. |
| `handoff` | Revoke old admission authority, obtain executor fencing acknowledgement, then advance the pool ownership epoch | Exactly one scheduler owns the partition. Persist the accepted revision and current owner; open Runway admissions only after acknowledgement. |
| `canary` | Run pinned, capped builds and recovery drills; compare artifacts/evidence and expand one partition at a time | Verify and operator evidence for the exact source, toolchain, pool revision, attempt and artifact. Keep restricted lanes blocked and transfer deployment targets separately. |

### Acceptance drills

| Drill | Required result |
| --- | --- |
| Lost start response, agent reconnect or transport switch | One durable operation and allocation; observe/reconcile before retrying |
| Duplicate dispatch, replayed event or terminal receipt | Idempotent behavior; changed digests and stale epochs rejected |
| Agent restart or control-plane disconnection | Current work reconciled from durable state; no new admission from stale capacity |
| Lease expiry or old controller attempts after handoff | Old authority cannot start new work or publish trusted completion; slot remains reserved until cleanup is known |
| Cancel during setup, compilation or artifact upload | Bounded termination and explicit cleanup/terminal evidence; cancellation request alone is not completion |
| Full disk, missing limit enforcement or cache trust mismatch | Admission blocked or bounded failure; no fallback to an unbounded executor |
| Concurrent Forgejo/native/Runway work on one host | Combined reservations remain within the actual partitioned host budget |
| Forged identity, wrong slot or wrong pool revision | Request or receipt rejected before it can affect authoritative state |
| Artifact or toolchain mismatch | Verification blocked; a green legacy job cannot supply a replacement native receipt |

### Rollback and expansion

Before handoff, stop the canary and leave the existing scheduler owner intact. After handoff, pause Runway admission, resolve or drain its work, revoke its admission authority, and grant a fresh ownership epoch to the restored owner after executor acknowledgement. Do not flip a configuration field and allow both controllers to resume.

Expand only by reviewed pool revision and acknowledged capacity partition. CI adoption does not revoke the deployment agent or disable existing target triggers. Target migration separately requires its own freeze/drain/revoke/epoch transition, actual deployment readback, health observation and compatible rollback under the [ForgeGraph replacement plan](2026-12-10-runway-forgegraph-replacement.md).

## Remaining implementation work

The next deliverable is a server-side inventory importer and authoritative capacity/ownership model, followed by the durable broker and node-agent contract. Then qualify one isolated general lane, prove fencing and recovery, and complete its ownership handoff. Optional Cloudflare VPC wiring can follow without changing logical build identities. Bazel driver/REAPI qualification and each deployment target adapter remain independent capabilities with their own evidence.

No live node count, available slot count, measured build performance, cost advantage or completed migration is claimed by this plan.

## References

The pinned source links below require access to the existing private mirror. They identify audited source only; authoritative Forgejo and deployed parity still need reconciliation.

[fg-authority]: https://github.com/gmackie/forgegraph/blob/10187f443b2b5abad4cf8e9ab9b850f4c7c29a2f/CLAUDE.md
[fg-operations]: https://github.com/gmackie/forgegraph/blob/10187f443b2b5abad4cf8e9ab9b850f4c7c29a2f/ops/ci-runners/README.md
[fg-agent]: https://github.com/gmackie/forgegraph/tree/10187f443b2b5abad4cf8e9ab9b850f4c7c29a2f/agent
[fg-web]: https://github.com/gmackie/forgegraph/tree/10187f443b2b5abad4cf8e9ab9b850f4c7c29a2f/apps/web/src
[fg-schema]: https://github.com/gmackie/forgegraph/tree/10187f443b2b5abad4cf8e9ab9b850f4c7c29a2f/packages/db/src/schema
[fg-sandbox]: https://github.com/gmackie/forgegraph/tree/10187f443b2b5abad4cf8e9ab9b850f4c7c29a2f/agent/internal/sandbox
[cf-vpc-services]: https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/
[cf-tunnel]: https://developers.cloudflare.com/workers-vpc/configuration/tunnel/
[cf-vpc-networks]: https://developers.cloudflare.com/workers-vpc/configuration/vpc-networks/
[cf-grpc]: https://developers.cloudflare.com/network/grpc-connections/
[ts-userspace]: https://tailscale.com/docs/concepts/userspace-networking
[ts-tsnet]: https://tailscale.com/docs/features/tsnet
[ts-serve]: https://tailscale.com/docs/features/tailscale-serve
[ts-funnel]: https://tailscale.com/docs/features/tailscale-funnel
[ts-other-vpns]: https://tailscale.com/docs/reference/faq/other-vpns
[hetzner-cloud]: https://docs.hetzner.com/cloud/technical-details/faq/
[hetzner-vswitch]: https://docs.hetzner.com/robot/dedicated-server/network/vswitch/
[hetzner-mtu]: https://docs.hetzner.com/networking/networks/troubleshooting/mtu/
