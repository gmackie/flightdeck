# Runway build providers and private fleet architecture

Research checked against current Cloudflare documentation and the Cloudflare OpenAPI schema on 2026-12-10. This document distinguishes verified platform behavior from proposed Runway design. No Cloudflare resources were provisioned or modified during this research.

## Decision

Runway should own the deployment lifecycle and offer two build providers: Cloudflare Workers Builds for supported managed Worker projects, and a private fleet for Bazel, large builds, custom toolchains, native platform builds, and Source-native repositories. Both produce immutable candidate artifacts and evidence. A separate Runway deployment adapter owns activation, traffic changes, health evaluation, rollback, and completion. A green build alone never proves that a release is healthy.

Use one BuildDO per logical build with append-only attempts, provider IDs, command acknowledgements, and event cursors. Use a separate target/deployment coordinator to serialize production mutations and reconcile observed provider state. Cloudflare Tunnel supplies connectivity to the private fleet; Runway supplies scheduling, leases, isolation, retries, and release policy.

## Verified provider capabilities

| Area | Cloudflare Workers Builds | Private fleet through Cloudflare Tunnel |
| --- | --- | --- |
| Intended fit | Managed Worker and web application CI | Bazel, Rust/Go/Python/TypeScript monorepos, large compilation jobs, specialized hardware, native OS toolchains |
| Source | Documented integrations: Cloudflare Artifacts, hosted GitHub, hosted GitLab, Cursor Origin; custom/self-hosted Git is not a documented direct integration | Runway-controlled Source export or clone at an exact revision, including private SCM |
| Start at immutable revision | REST accepts `commit_hash` with a configured trigger or Worker tag | Fleet job envelope includes immutable source revision and content digest |
| Compute envelope | 20-minute build timeout; 8 GB RAM and 20 GB disk; 2 vCPU free / 4 vCPU paid; account concurrency 1 free / 6 paid | Capacity and limits set by the selected pool; advertise them before scheduling |
| Cache | Documented package-manager/framework cache, 10 GB per project, eviction after seven days without reads | Persistent local toolchain/source caches, regional Bazel CAS/action cache, content-addressed durable artifacts |
| Events/logs | Queue event subscriptions; cursor-paginated logs; REST state lookup | Signed or mutually authenticated callbacks with sequence replay, plus gateway state lookup |
| Cancellation | Provider cancel API followed by state reconciliation | Cooperative cancellation followed by bounded process-tree termination and lease fencing |
| Build/deploy coupling | Default deploy command changes production; must deliberately configure a candidate or isolated preview path | Build pools and deployment executors use separate credentials and capabilities |
| Heavy Bazel / arbitrary remote execution | Not a documented Bazel REAPI service; install/toolchain/cache support must be qualified within managed limits | Primary target for Bazel remote actions and sustained workloads |
| Native macOS / Windows | No documented managed native pool in Workers Builds | Dedicated private pools can supply these platforms |

Sources: [Build limits](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/), [Git integration](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/), [Build image](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/), [Build caching](https://developers.cloudflare.com/workers/ci-cd/builds/build-caching/).

The paid price currently documented is 6,000 included build minutes per month, then $0.005 per minute; the free plan includes 3,000 minutes. Treat pricing and limits as observed provider capabilities, not permanent application constants. The documentation does not list Bazel as preinstalled or its caches as automatically retained. A small Bazel build might work after an explicit bootstrap, but that is a qualification task, not a supported-provider guarantee.

The adapter expresses memory and disk requests in integer MiB. Its conservative managed profile limits are **7,629 MiB RAM** and **19,073 MiB disk**, each below the documented decimal 8 GB and 20 GB ceiling. A trusted registration must explicitly declare the qualified account plan: free supports at most two vCPU, paid at most four. The UI should keep the provider's documented GB units rather than relabel them GiB.

## Cloudflare managed adapter

### Implemented planning and adapter boundary

The standalone TypeScript adapter implementation is intentionally not connected to live dispatch. `planBuild` accepts a server-owned provider registration and a scoped request. The plan contains a pinned source revision/tree digest, reviewed configuration digest, capability requirements, and a separate `registrationDigest` computed from the actual routing, source, capability, review, and mirror-authorization fields. The final `planDigest` covers that fingerprint too. Credential values are excluded. Reusing a declared configuration digest cannot conceal a changed account, Worker, trigger, reviewed trigger digest, gateway origin, source, or capacity profile.

Adapters snapshot the registration when created. A new build must pass current admission checks, including a destination-specific unexpired Source mirror authorization. Once admitted, read/log/cancel instead validate the immutable original registration snapshot and operation identity, with a current machine credential; expiry of the admission grant must not strand a build. Runway persistence must therefore retain the original registration revision for each attempt, even after the registry publishes a renewed authorization or replacement endpoint.

Provider states are decoded as literal strings from explicit enumerations. Arrays, objects, prototype names, and unfamiliar outcomes become `outcome_unknown` and cannot imply successful verification or promotion. Transport bounds response size, rejects redirects, strips known credentials from logs, and does not retry an ambiguous mutation acknowledgement. These are local adapter and contract guarantees; live capability qualification, BuildDO persistence, fleet scheduling, artifact evidence, Verify, and production promotion remain separate work.

### Verified REST operations

All paths below are relative to `https://api.cloudflare.com/client/v4`.

| Operation | Method and path | Important contract |
| --- | --- | --- |
| Start by trigger | `POST /accounts/{account_id}/builds/triggers/{trigger_uuid}/builds` | JSON `{ "commit_hash": "<full pinned commit>" }`; branch is an alternative but should not be Runway's production identity |
| Start by Worker | `POST /accounts/{account_id}/builds/workers/{external_script_id}/builds` | `external_script_id` is the stable Worker tag, not its display name |
| Observe build | `GET /accounts/{account_id}/builds/builds/{build_uuid}` | Returns lifecycle, outcome, timestamps, source metadata, and trigger settings |
| Cancel | `PUT /accounts/{account_id}/builds/builds/{build_uuid}/cancel` | Follow acknowledgement with observation; cancellation is not proof of rollback |
| Read logs | `GET /accounts/{account_id}/builds/builds/{build_uuid}/logs?cursor=...` | Result includes `cursor`, `lines` as timestamp/message pairs, and `truncated` |
| List Worker builds | `GET /accounts/{account_id}/builds/workers/{external_script_id}/builds` | Paginated with `page`/`per_page`; use for reconciliation, not as an assumed idempotency key |
| Inspect triggers | `GET /accounts/{account_id}/builds/workers/{external_script_id}/triggers` | Read the selected trigger and fingerprint its relevant configuration |
| Provider retry | `POST /accounts/{account_id}/builds/workers/{script_tag}/builds/{build_uuid}/retry` | New attempt; configuration at retry time can differ from the original |

Start/cancel/retry require `Workers CI Write`. Reads accept `Workers CI Read` or other documented stronger permissions. Do not put Cloudflare credentials in UI state, MCP arguments, logs, or artifact manifests. [Builds API](https://developers.cloudflare.com/api/builds/) and [start-by-trigger API](https://developers.cloudflare.com/api/builds/triggers/methods/create-build/).

The inspected API uses lifecycle `queued`, `initializing`, `running`, `stopped`; outcomes are `success`, `fail`, `skipped`, `cancelled`, or `terminated`. Keep provider values alongside Runway's normalized state. Unknown values should produce an inspectable unsupported/reconciling condition, never an inferred success.

No client idempotency key was documented in the inspected start request. Runway must record command intent before sending, retain provider acknowledgements, and use `outcome_unknown` after an ambiguous timeout. Do not blindly issue the same start again. Reconciliation must avoid matching a different build just because its commit is identical.

### Events should wake reconciliation

Workers Builds publishes Queue events named `cf.workersBuilds.worker.build.started`, `.failed`, `.canceled`, and `.succeeded`. Subscribe an ingestion Worker and route each event to the correct BuildDO. Deduplicate and retain the original event; fetch the provider build before a material lifecycle transition. Event examples and REST use different spellings and lifecycle shapes, so they need separate decoders. Use bounded polling for missed events and log pagination, not a browser timer as the source of truth. [Build event subscriptions](https://developers.cloudflare.com/workers/ci-cd/builds/event-subscriptions/).

### Candidate creation and promotion

Workers Builds runs a build command and then a deploy command; its default is `wrangler deploy`. Configure the registered Runway provider profile to create an undeployed Worker version or an isolated preview/staging candidate. Fingerprint source mapping, commands, root directory, toolchain versions, relevant variables, secret references/versions, cache policy, and permitted target before dispatch. Build retries use current settings, so drift invalidates an old plan. Build-time variables and runtime variables are separate. [Build configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/).

For an existing Wrangler project, `wrangler versions upload` creates a new Worker version without activating it; promotion is a separate deployment operation. Runway should capture the immutable Worker version ID, code/artifact digest, configuration digest, source revision, and Verify evidence references. A preview URL is a convenience link, not an artifact identity. [Gradual deployments](https://developers.cloudflare.com/workers/versions-and-deployments/gradual-deployments/).

An upload-only command is a workflow constraint, not a security boundary if build code holds a token that can deploy production. Untrusted pull-request code must not receive production-capable credentials. Prefer an isolated builder account/target and an artifact exchange, or a trusted uploader that receives one candidate only. Keep production mutation credentials in Runway's deployment service. This is a proposed Runway security design.

Worker versions include code, assets, bindings, and compatibility settings. They do not snapshot D1, KV, R2, or Durable Object data. Version retention is finite; preserve source/artifacts needed for recovery separately. [Versions and deployments](https://developers.cloudflare.com/workers/versions-and-deployments/).

For traffic promotion, the Workers deployment API is `POST /accounts/{account_id}/workers/scripts/{script_name}/deployments` with percentage strategy and immutable version IDs. Percentages must sum to 100. A Runway target lock and expected-current-deployment check should fence concurrent changes; external dashboard mutations must invalidate a stale plan. Verify the observed deployment after writing it.

Do not apply the Worker-version recipe blindly to Containers or data migrations. `versions upload` does not update container images. Container deployment and image rollout are not atomic, and the Worker can activate before image rollout completes. Container rollout must therefore be a separate adapter with image digest, mixed-version compatibility, progress observation, and failure recovery. [Container rollouts](https://developers.cloudflare.com/containers/configuration/rollouts/).

Worker rollback changes code routing; it does not reverse associated storage changes. Durable Object class lifecycle changes and removed bindings may prevent rollback. Every release needs a declared data-compatibility strategy, and irreversible migrations must not be advertised as automatically reversible. [Rollback limitations](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/).

## Source integration

The initial managed provider can target existing hosted GitHub repositories while Source remains the revision and approval authority. Check that the Cloudflare-connected repository resolves to the same immutable revision and expected content. For a repository held only in Source, route to the private fleet unless a deliberate source mirror is configured. A mirror must have an explicit destination, retention policy, and access boundary; copying private source is not an incidental setup step.

Cloudflare Artifacts provides Git-compatible storage and now has a documented Workers Builds integration. Its integration currently uses `main` as the production branch, and pushes can automatically build/deploy. It is an optional future bridge after account availability and source ownership are verified, not a reason to silently duplicate Source. [Artifacts integration](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/artifacts-integration/).

## Private fleet topology

Recommended control path:

```mermaid
flowchart TD
    API["Runway API and MCP"] --> Build["BuildDO"]
    Build --> VPC["Workers VPC service"]
    VPC --> Tunnel["Stable cloudflared connectors"]
    Tunnel --> Gateway["Fleet gateway and scheduler"]
    Gateway --> Linux["Linux build pool"]
    Gateway --> Native["Native build pools"]
    Linux --> Artifacts["CAS and immutable artifacts"]
    Native --> Artifacts
    Artifacts --> Verify["Verify evidence"]
    Verify --> Release["Runway deployment coordinator"]
```

This is a proposed architecture, not a claim that these resources are deployed.

Workers VPC Service bindings connect a Worker to a registered private host and port through Cloudflare Tunnel using `binding.fetch()`. Prefer a narrow HTTP service binding over a broad network binding. The service supports origin TLS verification, a custom CA, and a client certificate for mTLS. The request URL's hostname is not a routing escape hatch: the service configuration fixes the destination. Workers VPC is currently beta. [VPC Services](https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/) and [binding API](https://developers.cloudflare.com/workers-vpc/api/).

Use stable, replicated `cloudflared` connectors beside a fleet gateway. VPC requires a supported connector version and QUIC connectivity; current docs specify `cloudflared` 2025.7.0 or later and outbound UDP 7844. Tunnel replicas provide high availability, do not distribute jobs, and are not recommended as an autoscaling worker mechanism. Autoscale build executors behind the gateway and drain them before removal. [Tunnel configuration](https://developers.cloudflare.com/workers-vpc/configuration/tunnel/).

The fallback is an HTTPS gateway behind a public Tunnel hostname and an Access Service Auth policy, with the service token stored only in Runway secrets. Access uses `CF-Access-Client-Id` and `CF-Access-Client-Secret` headers. This is an alternative when VPC is unavailable, not a prerequisite for private VPC routing. Job-level authorization still belongs to the gateway. [Access service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/).

### Bazel transport boundary

Keep the Runway-to-fleet control API HTTPS/JSON. Keep Bazel REAPI/gRPC and high-volume action data on the fleet's private data plane, or connect authorized clients with the supported private-subnet route. Cloudflare documents gRPC for private Tunnel subnet routing, but not for public Tunnel hostnames. Access through the public reverse proxy does not protect gRPC traffic. Do not present an Access-protected public Tunnel as a drop-in Bazel REAPI service. [Tunnel gRPC](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/use-cases/grpc/) and [gRPC proxy limitations](https://developers.cloudflare.com/network/grpc-connections/).

VPC Network `connect()` currently supports plaintext TCP only. It is not a shortcut for TLS gRPC from a Worker. Use HTTPS `fetch()` for the fleet gateway; validate other protocols independently. [VPC Networks](https://developers.cloudflare.com/workers-vpc/configuration/vpc-networks/).

## Proposed fleet contract

Separate a registered provider's capabilities from a user's build request. A build must not choose an arbitrary callback URL, tunnel, command, image, or secret. Resolve a versioned profile into a signed plan containing:

- Tenant, project, BuildDO ID, attempt ID, immutable source revision and export digest.
- Pool ID and capability requirements: OS, architecture, CPU/RAM/disk, toolchain/image digest, isolation class, network policy, timeout.
- Artifact destinations and write scopes; evidence contract; cache trust domain; cost/concurrency ceilings.
- Lease ID, monotonically increasing fencing epoch, expiry, and a command idempotency key.

The gateway durably accepts a command and returns an operation ID quickly. BuildDO tracks the operation and renews bounded leases; it must not hold a single HTTP request open for a whole build. Repeated commands with the same idempotency key return the same operation. A new attempt has a new key and epoch. Late callbacks from expired or superseded leases cannot publish artifacts or mark success.

Suggested endpoints are `POST /v1/jobs`, `GET /v1/jobs/{id}`, `GET /v1/jobs/{id}/events?after=...`, `POST /v1/jobs/{id}/cancel`, and health/capability endpoints. These are Runway-owned contracts, not Cloudflare APIs. Use signed job grants with a narrow audience, project/attempt binding, and expiry, in addition to tunnel identity and origin mTLS. Persist events with sequence numbers and make replay deterministic.

Executors use isolated per-attempt workspaces. Untrusted source cannot access gateway credentials, production tokens, another tenant's writable cache, or the host container daemon. Build pools publish evidence/artifacts; a separate trusted executor applies an already-approved deployment plan. Treat cache writes and artifact attestations as claims requiring trust checks, not authority supplied by the source code being built.

## Qualification and ForgeGraph cutover

Runway can replace ForgeGraph deployment ownership per application after it can import and reconcile app/repository mapping, environments, build recipes, deployment targets, current versions, secrets by reference, release history, approval rules, health signals, domains, and rollback procedures. This is a migration acceptance list; it is not a verified enumeration of ForgeGraph internals.

Use a reversible sequence: inventory/import, read-only shadow observation, candidate build parity, staging deployment, rollback drill, one production target cutover, then expansion. At cutover, explicitly disable ForgeGraph's deploy trigger for that target and make Runway its only writer. Retain ForgeGraph history for audit. Do not let both systems race to mutate the same target.

The UI and MCP should expose provider choice, actual connection state, source/config digests, build attempts, provider operation IDs, queued/running/unknown/cancelling states, artifact identity, verification evidence, target drift, rollout progress, and recovery action. Sample data remains visibly labeled. Build start and production promotion are separate operations with separately scoped authorization.

Required tests before declaring a provider production-ready include: immutable source mismatch; drifted trigger; ambiguous start acknowledgement; duplicate event; out-of-order event; provider enum extension; cancellation race; expired fleet lease; forged callback; artifact digest mismatch; tenant cache isolation; denied production mutation from untrusted build; deployment observed-state mismatch; lost tunnel; partial container rollout; and a real staging rollback drill.

## Implementation order

1. Land the Runway name, provider catalog, capability-aware plans, migration inventory, and accurate disconnected UI.
2. Implement managed Builds dispatch/observation/log/cancel and event-driven reconciliation behind registered provider configuration.
3. Implement fleet gateway contracts and a single Linux pool through a narrow VPC Service; qualify Bazel cache and artifact transfer.
4. Add independent Worker promotion and health gates, then container/native-target adapters where required.
5. Cut over one customer-zero application only after staging and rollback evidence establishes parity; expand by target class.

Open deployment configuration required from the actual environment: Cloudflare account and Worker/trigger IDs, supported source connection, least-privilege credentials, gateway/pool identity, Tunnel/VPC service binding, artifact storage, Verify endpoint, target health policy, and the exact ForgeGraph target selected for cutover. No such live wiring was assumed by this research.
