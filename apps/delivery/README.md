# Runway delivery control plane

Runway coordinates application delivery. The existing Flightdeck analytics Worker and SDKs follow their separate Dataflare migration. The delivery application retains its existing OAuth scopes, policy action IDs, and MCP tool names so registered clients can upgrade independently.

## Atlas inventory and Forgejo

The **Catalog** tab shows the active workspace migration inventory. Search by product, Kanbanger project, repository or workload and check unresolved records. The [catalog import and verification guide](catalog-sources.md) covers Forgejo snapshot collection, pinning, delegated grants, replay and recovery. Delivery authority remains separate from inventory.

## Runner fleet / compute admission (migration in progress)

The Runway consolidation branch now includes an **isolated SQLite Durable Object** for native fleet state and operational telemetry, a conservative OS/CPU/RAM/scratch scheduler, generation/fence-bound reservations, quarantine on unreconciled expiry, and authenticated read-only REST/MCP inspection. The live UI has a **Runner Fleet** tab with real recorded host metrics and explicit empty/unavailable states, not synthetic records.

- REST: `GET /api/v1/workspaces/:workspaceId/fleet`, `/fleet/events?after=N`, `/fleet/runners/:runnerId/samples?limit=N`.
- MCP: `runway_runner_fleet`, `runway_runner_events`, `runway_runner_samples`.
- A versioned [native Flight Plan v2](../../docs/plans/2026-12-10-mobile-ci-flight-plan-v2.md) now requires CPU/RAM/disk/OS/toolchain declarations on iOS/Android build, Maestro and signing legs. **The live v1 delivery executor still cannot execute v2 legs.**
- [Compute fleet RFC and operations/qualification](../../docs/plans/2026-12-10-runway-runner-compute-fleet.md): monitoring cadence, headroom policy, SimLock host affinity, 48-hour short-range telemetry, Dataflare export, required attestation and real dispatch coupling.

**Safety:** fleet mutations are internal RPC methods only. They are not a public enrollment, heartbeat or runner management API. The trusted runner identity/attestation transport and real executor cleanup receipt verification must be delivered before wiring live Mac/Hetzner workers. Local workerd tests exercise isolated fixtures and do not prove production hardware readiness.

## Fully automated releases and governed runner operations (v2 proposal)

Runway now includes pure domain guards and unit tests for [automated TestFlight, App Store and npm publishing](../../docs/plans/2026-12-10-automated-store-and-npm-releases.md) and [Verify/OpenApproval-governed runner management](../../docs/plans/2026-12-10-runway-runner-compute-fleet.md). The typed v2 Flight Plan supports npm pack/test/publish with hosted OIDC, immutable tarballs and exact Verify evidence, plus native iOS/Android/Maestro legs.

The `runAutomatedRelease` and `runGovernedRunnerAction` helpers retrieve current trusted Verify verdicts, request OpenApproval's exact decision and one-use claim, dispatch once through a trusted executor, independently read back the actual effect and record it with OpenApproval. Missing verdicts, pending/human review, denial and uncertain provider operations fail closed. OpenApproval's production service, v2 executor adapters, native jobs and Apple/npm credentials are **not** configured/deployed; these helpers are not currently invoked by v1 REST/MCP execution. **No production or store publishing occurs from this change.**

## Registry releases beyond public npm

Runway's proposed [multi-registry release family](../../docs/plans/2026-12-10-runway-multi-registry-publishing.md) now has typed registry-pack/test/publish legs for OCI/Docker/Helm, PyPI, Cargo, Maven, NuGet, RubyGems, private npm-compatible and Unity UPM artifacts. Registry publishes require pinned connection revisions, exact artifact-set Verify evidence, OpenApproval claims and provider-specific independent readback. Secret-bearing publisher details are never accepted in Flight Plan data. Go modules require a Source-tag/proxy observation recipe, not an invented generic upload. No live publishing adapters are deployed.

## What runs

The application provides a private operations UI, an Effect 4 `HttpApi`, generated OpenAPI at `/api/openapi.json`, and official MCP SDK tools at `/mcp`. All three call the same `DeliveryService` and SQLite Durable Object commands. There is no browser-local delivery database and the live UI contains no seeded production records.

A Flight Plan is an immutable, content-addressed DAG. A flight pins the plan revision, a supplied versioned Kanbanger specification reference, exact source revisions/tree, configuration digest and an optional existing artifact. Legs require their predecessor receipts before acquiring clearance. A successful build registers one immutable artifact; promotion cannot silently replace it.

Runway reads Kanbanger's workspace-scoped shaping session summary when a flight starts, when it requests clearance, at grant and dispatch admission, and immediately before the executor POST. Use `authority: "kanbanger"`, `kind: "specification"`, the shaping session ID, and its exact numeric head revision as a decimal string. The response must belong to the project registered for the plan and contain an approved session, at least one approved requirement and zero proposed requirements. A new revision or a change in acceptance blocks execution. Retrying a committed command under the same key returns its recorded result after checking the caller's current access. An operation already submitted can still be observed and reconciled.

Clearance binds a schema-versioned subject containing the workspace, run, plan revision, leg/attempt/adapter revision, specification, candidate, artifact, configuration, target environment/fencing epoch, predecessor receipts, required checks and clearance policy. The canonical hash recursively sorts object keys, preserves array order, rejects non-JSON values and uses lowercase `sha256:<64 hex>`.

Verify supplies an immutable, current-trust-checked verdict. OpenApproval supplies the authority record for automatic decisions and distinct eligible-human quorum. Gatekeeper independently supplies a fresh resource/action decision. Every new application grant/dispatch requires an exact registered OpenApproval policy and a current authority record, including automatic legs. The former generic manual-review receipt path remains historical compatibility code and is not used for new admission. A clearance grants one specific dispatch; consuming it and recording the execution intent happen in the same SQL transaction.

For every leg with required checks, `clearance.policyRevision` is the **exact published Verify policy digest**, and `requiredChecks` must equal that policy's check set. The immutable Flight Plan revision separately binds the manual/automatic approval rule, reviewer count and maximum proof age. Publish the Verify policy before the Flight Plan, then supply its digest in the plan template. A floating policy name cannot clear a check-bearing leg.

The workspace coordinator enforces compare-and-set run versions, idempotency, per-flight concurrency and cross-flight ownership of environment targets. Its local operation claim persists before external I/O. Before the first executor `POST`, the bridge separately claims the exact execution in OpenApproval, then rechecks local running state, operation identity and proof expiry after that awaited call. After interruption, alarms perform readback of the same operation identity. Uncertain outcomes hold the flight and retain the environment lock. A missing response is never reported as success.

The state, audit event and outbox row are committed together. Event delivery is at least once, and consumers must deduplicate by event ID. The authorized event cursor API provides durable replay even when the event sink is not connected. Execution-result recording also atomically queues the exact OpenApproval settlement in a separate durable outbox. Lost acknowledgements retry that settlement; they do not repeat provider execution. Unknown outcomes and later terminal results remain distinct, and an older unknown result cannot overwrite terminal settlement.

## Repository layout

| Path                                      | Responsibility                                                                                                  |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `packages/delivery/src`                   | Domain types, canonical digest, plan validation, state machine, SQLite storage, shared command service          |
| `apps/delivery/src/http-api.ts`           | Effect 4 schemas and REST handlers; generated OpenAPI                                                           |
| `apps/delivery/src/mcp.ts`                | Official MCP SDK tools over the same commands                                                                   |
| `apps/delivery/src/objects.ts`            | Durable coordination, executor readback, outbox delivery, encrypted session storage                             |
| `apps/delivery/src/auth.ts`               | Nathan grant validation and Gatekeeper self-evaluation                                                          |
| `apps/delivery/src/oauth-bridge.ts`       | Reusable dual-resource PKCE BFF and AES-GCM session encryption                                                  |
| `apps/delivery/src/executor.ts`           | Private v1 deploy service, durable ownership, provider reconciliation and immutable receipts                    |
| `apps/delivery/src/providers.ts`          | Strict Verify/OpenApproval resolvers and trusted executor bridge                                                |
| `apps/delivery/src/openapproval.ts`       | Private clearance transport, exact policy registry, durable submissions, execution claims and result settlement |
| `packages/delivery/src/openapproval.ts`   | Authority record validation and stable admission snapshots                                                      |
| `apps/delivery/public`                    | Live, responsive operations UI                                                                                  |
| `docs/prototypes/flightdeck/dist`         | Interactive design reference included as simulated assets at build time                                         |
| `apps/delivery/docs/executor-contract.md` | Required execution service protocol and fencing obligations                                                     |

The private operations UI and sign-in support Light, Dark, and System appearance. The authenticated design reference shares that preference on the same origin and uses simulated data.

## Source and Verify qualification

The [Source → Runway → Verify handoff](docs/source-runway-verify-handoff.md) documents the exact immutable source and build-plan identities, the caller-context versus trusted-evidence boundary, and the activation gates. The existing cross-product SQLite check also covers native Source acquisition / Runway draft matching (one-off, not recurring CI). This does not enable physical builds, merges or deployments.

## Local validation

The additive package is independently installable on Node 24.22.3. This does not lower the legacy workspace's Node 26.13.1 requirement. Dependencies are pinned, with both an isolated npm lock and the existing pnpm workspace lock updated for the two new packages.

```sh
cd apps/delivery
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm run test:core
npm test
npm run build
npm run test:worker
```

`build` is `wrangler deploy --dry-run`; it uploads nothing. `test:worker` runs the built Worker in real local workerd with SQLite Durable Objects and explicit test-only Nathan, Gatekeeper, Verify and executor services. It verifies authenticated commands, exact-input clearance, one dispatch, observed receipts, event replay, persistence across runtime restart and idempotent replay without duplicate executor POSTs. It is not evidence of production provider integration.

The dependency-pinned workerd supports compatibility date `2026-11-24`; the application uses that date. The delivery workflow runs native Node tests separately from the legacy Vitest project collection. Root lint/format settings only exclude the preserved prototype and generated delivery build output.

With a neighboring Verify source checkout available, run the actual cross-product domain conformance check:

```sh
node --experimental-transform-types scripts/check-verify-contract.mjs /path/to/verify/server
```

It exercises Verify's real SQLite repository and services, then admits the issued verdict through Runway's state machine. It checks canonical digest parity, policy binding, changed-input refusal and live producer revocation. The versioned fixture in `packages/delivery/fixtures/clearance-v1.json` is explicitly test data. The check makes no production provider calls and is separate from a deployed integration test.

For the real OpenApproval bridge check, install each checkout's pinned dependencies and run from `apps/delivery` with an **absolute** path to the reviewed [companion PR 3](https://github.com/gmackie/open-approval/pull/3) checkout:

```sh
RUNWAY_OPENAPPROVAL_CHECKOUT=/absolute/path/to/open-approval npm run test:openapproval
```

The helper dry-builds both Workers and runs Runway's integration suite against the companion's real private entrypoint and SQLite Durable Object, using the companion's pinned Miniflare runtime. This cross-repository check passes at the current source checkpoint. Authority, human-assurance and executor fixtures remain synthetic; the passing test does not qualify their production replacements. The reviewed companion commit is `790dabaaabfe86d518a3869d49db61540ce7e87d`, stacked on PR 2 at `64cc8b5f8b0236e917676035957434f4fbdbd059`.

## Authentication and authorization

Browser sign-in is two sequential authorization-code flows with S256 PKCE: an application-resource Nathan grant, then a Gatekeeper PDP-resource grant. The issuer in the authorization response is `${NATHAN_ORIGIN}/mcp-oauth`; the access token issuer is the independently configured `NATHAN_ISSUER`, currently `${NATHAN_ORIGIN}/api/auth`. These are different identifiers. The current Nathan client model supports multiple independently consented resources; the shared BFF also supports a separate PDP client registration.

Login state is single-use and bound to the browser's secure cookie. OAuth responses must match the stored state and exact AS issuer. Access tokens remain in encrypted Durable Object session records, with AES-GCM additional data binding ciphertext to the random session identifier. Cookies are `__Host-`, `Secure`, `HttpOnly`, `SameSite=Lax`. Browser mutations require the exact configured `Origin`. The live UI uses a same-origin CSP. Logout deletes the local session; revoking the underlying grants is a separate Nathan operation. The bridge deliberately does not retain refresh tokens: users sign in again when the earliest grant expires.

REST/MCP automation presents:

```text
Authorization: Bearer <Nathan application-resource access token>
X-Gatekeeper-Authorization: Bearer <PDP-resource access token for the same principal>
```

Nathan's application-pinned `NathanVerifier.mcpGrant` validates the app token, current grant and current permissions on every request. Current Nathan MCP grants report `principalKind: agent`, including grants acquired by a browser client; Runway does not reinterpret these as verified human sessions or allow them to issue OpenApproval reviews.

The server constructs `principal:${encodeURIComponent(issuer)}:sub:${encodeURIComponent(subject)}` from verified identity. It calls the dedicated PDP origin over the Gatekeeper service binding with `subject.type: identity`, a fixed action name and `resource.type: gatekeeper-resource`. The resource ID comes from the deployment-controlled workspace map, never a request body. Gatekeeper itself verifies the PDP token and enforces that the requested subject is that token's verified subject. A general service token cannot impersonate a user in the body.

The current adapter uses one registered delivery policy boundary per workspace. It does **not** claim independent object-level policies for each plan/flight. Add reviewed resource mappings/PIP facts before introducing narrower visibility rules. The app also checks `flightdeck:read` or `flightdeck:write` OAuth scopes independently of the PDP decision. Only literal `decision: true` with no outstanding obligations permits work. The local dispatch authorization record is an observation of that authenticated PDP response, not a fabricated signed Gatekeeper receipt.

## Staging configuration and deployment gates

`wrangler.jsonc` targets a separate `runway-delivery-staging` Worker with new SQLite Durable Object classes. Workers.dev is enabled for staging. Preview URLs are disabled. The production environment uses only the custom domain https://runway.gmac.io and a separate runway-delivery Worker with independent SQLite namespaces and the production Nathan verifier. Both profiles enforce their own request origin, Nathan issuer and resource, and Kanbanger origin. Neither replaces the legacy `flightdeck` Worker. See [staging activation](docs/staging-deployment.md) and [production bootstrap and promotion](docs/production-promotion.md).

The repository build uses #69's tested control-plane implementation and the Runway interfaces. The configured Gatekeeper Worker still lacks its dedicated AuthZEN PDP bindings as of December 9, 2026. The following dependencies are required for live delivery:

| Setting or integration                           | Required state                                                                                                               |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `FLIGHTDECK_ORIGIN`                              | Dedicated reviewed HTTPS origin, no path or trailing slash                                                                   |
| `NATHAN_ORIGIN`, `NATHAN_ISSUER`                 | Stage-specific identity origin and exact access-token issuer                                                                 |
| `NATHAN_RESOURCE`                                | A registered Runway resource with read/write scopes and app mapping                                                          |
| `NATHAN_CLIENT_ID`                               | Registered public PKCE client with exact `${FLIGHTDECK_ORIGIN}/auth/callback` redirect                                       |
| `GATEKEEPER_RESOURCE`                            | Dedicated registered PDP audience/resource with `authzen:evaluate` scope                                                     |
| `PDP_OAUTH_CLIENT_ID`                            | Public client registered with Nathan for the PDP flow, mandatory and distinct on staging                                     |
| Gatekeeper PDP profile                           | Reviewed `AUTHZEN_PDP_*` configuration, issuer/JWKS trust, client allowlist, Nathan PIP mapping and active action policies   |
| `FLIGHTDECK_GATEKEEPER_RESOURCES`                | JSON map such as `{ "workspace-id": { "delivery": "registered-resource-id" } }`                                              |
| `SESSION_ENCRYPTION_KEY`                         | Secret containing 32 random bytes encoded as base64url                                                                       |
| `KANBANGER` / `KANBANGER_ORIGIN`                 | Trusted service binding and exact HTTPS origin for Kanbanger's workspace-scoped REST API                                     |
| `KANBANGER_READ_TOKEN`                           | Production credential with read-only access to the registered projects’ shaping summaries                                    |
| `KANBANGER_PLAN_PROJECTS`                        | Production JSON map from workspace ID and Flight Plan ID to the native Kanbanger project ID                                  |
| `KANBANGER_STAGING_READ_TOKEN`                   | Separate beta read credential for the staging Worker only                                                                    |
| `KANBANGER_STAGING_PLAN_PROJECTS`                | Staging map of beta workspaces and plans to beta Kanbanger projects                                                          |
| `RUNWAY_STAGING_ENVIRONMENT_IDS`                 | Staging JSON map from workspace ID to an array of approved sandbox target IDs                                                |
| `VERIFY` / `VERIFY_ORIGIN`                       | Deployed Verify authority exposing immutable verdict reads with current producer-trust checks                                |
| `VERIFY_NATHAN_TOKEN`, `VERIFY_GATEKEEPER_TOKEN` | Scoped machine grants for the same resolver principal in Verify and the PDP                                                  |
| `OPEN_APPROVAL_CLEARANCE`                        | Private service binding to the named `RunwayClearanceBridge`; required for every new automatic/manual admission              |
| `OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN`              | Dedicated machine credential supplied through secure configuration; never a caller or example field                          |
| `RUNWAY_CLEARANCE_POLICIES`                      | Exact workspace/plan/revision/leg-to-policy registry; missing or malformed registrations fail closed                         |
| `OPEN_APPROVAL_REVIEW_BASE_URL`                  | Optional authenticated HTTPS review base ending in `/`, without credentials, query or fragment; absent yields `null`         |
| OpenApproval production authority/human adapter  | Current policy, Verify, permission, canonical people/groups and action-bound human assurance; not supplied by this increment |
| `EXECUTOR`, `EXECUTOR_ADAPTERS`                  | Trusted execution service implementing the documented protocol, with exact adapter ID/revision/kind registry                 |
| `EVENTS`                                         | Optional trusted event sink; unacknowledged events remain durable when disconnected                                          |

The production controller maps `atlas-launch` and `runway-launch` to the Atlas and Flightdeck projects on `tasks.gmac.io`. The staging controller uses `linear-clone-beta` at `https://beta.tasks.gmac.io`. Its beta plan map and sandbox target list default to empty. Supply a separate session key per controller. Keep all production credentials off the staging Worker. Publishing a plan and accepting its specification are separate operations.

For activation, register application `flightdeck` and the exact staging `/mcp` resource with Nathan. Register the public callback `https://runway-delivery-staging.gmac.workers.dev/auth/callback` for the application and the PDP. Supply the registered client IDs, PDP audience and workspace delivery resource to the staging workflow as `RUNWAY_STAGING_NATHAN_CLIENT_ID`, `RUNWAY_STAGING_PDP_CLIENT_ID`, `RUNWAY_STAGING_PDP_AUDIENCE` and `RUNWAY_STAGING_DELIVERY_RESOURCE`. Supply the protected `GATEKEEPER_STAGING_WORKERS` output described in [staging activation](docs/staging-deployment.md). Store the reviewed five-field JSON pin in `RUNWAY_STAGING_CATALOG_PIN`. Keep the underlying inventory private. Set `RUNWAY_STAGING_SIGN_IN_READY=true` for the activated deployment and its live health check. The smoke check exercises anonymous denial and verifies the initial PKCE redirect. Qualification also requires completing both grants and reading an authorized workspace.

At the source-build checkpoint, Cloudflare inventory confirmed `nathan-stg-auth` at `nathan-stg.gmac.io` and `gatekeeper-console-dev-m6dudqv2v56h6fh2` at `gatekeeper.gmac.io`. The deployed Gatekeeper service had no dedicated `AUTHZEN_PDP_*` bindings, so that profile was disabled. The app therefore fails closed; this change does not alter existing Gatekeeper authentication. Re-check current inventory before deployment rather than assuming these observations remain current.

Register these action keys with reviewed policies: `flightdeck.list`, `flightdeck.read`, `flightdeck.plan.publish`, `flightdeck.run.start`, `flightdeck.run.grant`, `flightdeck.run.dispatch`, `flightdeck.leg.dispatch`, `flightdeck.run.hold`, `flightdeck.run.resume`, `flightdeck.run.cancel`, `flightdeck.run.retry`, `flightdeck.run.revoke`, `flightdeck.receipt.record`, `runway.clearance.request`, and `runway.clearance.read`. Clearance request uses `flightdeck:write`; clearance read uses `flightdeck:read`, both against the registered delivery resource.

The [synthetic clearance registry](../../docs/examples/runway-clearance-policies.json) shows the exact metadata shape; its placeholder digests confer no authority. A registration pins a separate OpenApproval policy ID, revision and content digest. It does not replace the leg's existing Verify policy digest. Legacy `OPEN_APPROVAL`/`OPEN_APPROVAL_ORIGIN` and generic receipt-resolver credentials do not satisfy the new bridge configuration. No production authority or protected human review application is configured by this change.

Missing configuration returns an explicit 503/401/403 and cannot fall back to a local allow rule. There is no development authentication bypass in the deployed Worker.

## API and execution behavior

The REST root is `/api/v1/workspaces/:workspaceId`. Read and publish plans under `/plans`, create/list/read flights under `/flights`, resolve a leg's subject at `/flights/:runId/legs/:legId/binding`, issue commands at `/flights/:runId/commands`, reconcile trusted receipt IDs at `/flights/:runId/receipts`, and replay events at `/flights/:runId/events?after=N`. `/status` exposes integration configuration and bounded backlog counts after authorization. All command mutations require a stable `Idempotency-Key` and an exact expected version. Reusing a key with different intent conflicts.

The matching MCP tools expose every domain operation, including status, immutable plan reads, publication, flight start/read/list, binding, commands, receipt resolution and event replay. Official SDK stateless HTTP transport handles the protocol; custom JSON-RPC dispatch is not used. Long work returns its durable flight/operation identity. Protocol-specific MCP task/subscription support is not advertised.

### OpenApproval request, inspection and admission

| Operation                     | REST route under the workspace root                 | MCP tool                   |
| ----------------------------- | --------------------------------------------------- | -------------------------- |
| Submit/reconcile clearance    | `POST /flights/:runId/clearance-requests`           | `runway_clearance_request` |
| Inspect current exact request | `GET /flights/:runId/clearance-requests/:requestId` | `runway_clearance_get`     |

Submit takes `legId`, `expectedVersion`, `subjectDigest` and, where checks require it, `verdictId`, plus the stable `Idempotency-Key`. MCP wraps these in `input` and supplies `workspaceId`, `runId` and `commandId`. GET supplies the same exact binding as query parameters; MCP read adds `requestId` within `input`. Actor identity and policy come from trusted server context. The existing schema-version-1 subject and historical `flightdeck.leg.dispatch` action remain unchanged.

Pending submission returns HTTP **202**, the current request, optional review URL and `Retry-After: 15`. Runway reserves the immutable intent before contacting OpenApproval; retrying the same key and intent retains the same request and expiry. Conflicting reuse fails. Grant/dispatch now takes `approvalRequestId`; while review is pending it returns HTTP **409** `approval_pending` with bounded `requestId`, `reviewUrl`, `retryAfterSeconds` and `retryable` details. MCP preserves these details. This pending response is not cached as a completed flight command: retry the same command after review while its expected version remains current. Changed inputs require fresh inspection, not silent replacement under the old key.

Current request/get methods require a fresh passing Verify verdict when checks are mandatory, even for status inspection. A separately authorized historical-status endpoint is not implemented. Manual approval cannot waive Verify or fresh Gatekeeper authorization. Current Nathan grants identify agents, so no public/MCP human-approve operation is exposed. The optional configured review URL is navigation metadata, never a bearer capability or evidence that a human review app exists.

The private bridge uses only `/v1/runway/submit`, `/read`, `/decide`, `/revoke`, `/claim-execution` and `/record-result` POST methods; no generic public approval API is assumed. Request approval, local clearance consumption, private execution claim and result settlement are separate durable transitions. Revocation before claim blocks execution; revocation after claim may race provider effects and requires cancellation/readback, not an implied rollback. See the [full integration plan](../../docs/plans/2026-12-10-runway-openapproval-clearance.md) and [companion contract](https://github.com/gmackie/open-approval/blob/790dabaaabfe86d518a3869d49db61540ce7e87d/contracts/runway-clearance.ts).

Cancellation stops unstarted work and continues tracking active operations until their observed outcome; it does not claim rollback. A failed operation with confirmed `effects: none` may retry as a new attempt with fresh clearance. Unknown or applied effects never gain that retry path. Successful deployment does not mark a separate observation leg healthy.

## Explicit current bounds

The delivery control plane and private v1 deploy executor use a separate [physical provider port](docs/executor-contract.md#physical-provider-port). The implementation does not include a Linux build fleet, an artifact-upload implementation, a Cloudflare provider mutation adapter, arbitrary infrastructure apply, progressive traffic shifting or a compensating database/application recovery workflow. Those must be provided by the trusted executor contract before enabling their corresponding legs. Tests use clearly identified executor fixtures.

Plans support at most 64 legs, one artifact-producing build leg, 16 concurrent legs and 10 attempts per leg. The UI/API read bounded recent lists (50 flights, 100 plan revisions); historical pagination/read-model expansion remains future work. The transactional outbox retains unacknowledged events; retention, dead-letter operations and long-term artifact/log storage are not provisioned here.

A confirmed failed operation with applied effects intentionally leaves the target fenced. This control plane has no generic safe compensation primitive and must not automatically erase that lock. Implement a reviewed recovery operation with its own exact binding and provider reconciliation before enabling workflows that require unattended recovery. Unknown outcomes, in contrast, can be resolved by authoritative readback of the existing operation.

No live build, deployment, provider health check, public Site publication or analytics migration is claimed by these local checks.

## Runway build providers and ForgeGraph migration

The canonical MCP tools now use the `runway_` prefix. Existing `flightdeck_` tool names are aliases of the same authorized handlers. Registered OAuth scope names, Gatekeeper action keys, legacy environment-variable names, event identities and Durable Object namespaces are unchanged; migrating those identities requires explicit policy/state migration rather than a branding replacement.

The authenticated API adds `GET /api/v1/workspaces/:workspaceId/execution/providers`, `POST /api/v1/workspaces/:workspaceId/execution/plan`, `GET /api/v1/workspaces/:workspaceId/execution/fleets/:providerId/adoption`, and `POST /api/v1/workspaces/:workspaceId/migration/forgegraph/inspect`. Their MCP counterparts are `runway_execution_providers`, `runway_build_plan`, `runway_fleet_adoption_preview`, and `runway_forgegraph_import_preview`. Workspace read authorization runs before each planning operation. Fleet adoption accepts only a provider ID and resolves server-owned configuration; it accepts no caller-supplied inventory or authority claims. Import accepts parsed configuration and never runs its commands.

`RUNWAY_BUILD_PROVIDERS` is an optional deployment-owned JSON array of scoped provider registrations. The types in `src/build-providers.ts` define the contract. Credentials are supplied only to server-side adapter factories, never this public planning request. Catalogs redact connection endpoints and report unqualified registrations; planning returns `dispatchEnabled: false` and creates no operation. The independent executor bridge still owns actual dispatch. A configured registration does not automatically attach a provider client to that durable bridge.

`build-providers.ts` supplies tested managed Cloudflare Builds and private fleet gateway/broker clients. `migration.ts` supplies deterministic import/ownership planning, not a mutation service. See the [full replacement plan](../../docs/plans/2026-12-10-runway-forgegraph-replacement.md), [official provider research](../../docs/plans/2026-12-10-runway-build-providers.md), and [Hetzner adoption plan](../../docs/plans/2026-12-10-runway-hetzner-fleet.md) for wiring, isolation, fencing, health, and cutover gates. No current ForgeGraph writer is disabled by this change.

### Existing Hetzner CI nodes

Retain the existing Tailscale mesh and qualify a narrow outbound agent bridge first. A Workers VPC service through `cloudflared` is an optional HTTPS control path. An ordinary Worker cannot acquire tailnet access by fetching a private name. Existing Forgejo Actions and repository-bound native ForgeGraph CI have separate provider identities and execution contracts; neither is automatically a Bazel executor.

Every **new private build** now requires a server-owned `FleetProfile`: hosting, node network, control transport, protocol, scheduler owner, admission state, workload lane, execution driver, isolation policy, toolchain digest, pool identity/revision and ownership epoch. Admission requires the Runway contract and owner, open admission, a general-container lane, qualified isolation/toolchain and the matching execution driver. The existing OS/architecture and resource ceilings still apply. All profile fields affect the registration fingerprint. A static declaration never proves live connectivity, capacity or isolation.

Profiled leases bind a physical node/slot, pool revision and scheduler ownership epoch in addition to the existing logical build/attempt, attempt epoch and expiry. Command identity and provider receipts cover that allocation and the accepted expiry. The same physical capacity must have one authority across pools and transports; a future capacity service and executor must enforce that invariant. `BuildDO` alone cannot arbitrate capacity across unrelated builds.

Persist the accepted registration and lease before dispatch. New starts must resolve the current registry; historical read/log/cancel uses the saved accepted snapshot with current credentials, even after lease expiry or a pool revision change. Profile omission is allowed only for historical reconciliation/catalog description and preserves the old fingerprint format. New builds cannot use omission as an admission bypass. Lease renewal must preserve the original acceptance record; it is a separate runtime protocol, not a fresh start.

`fleet-adoption.ts` returns deterministic read-only proposals with unknown inventory, pending stages, and false dispatch/transfer/network-change flags. Live inventory ingestion, node enrollment, capacity allocation, durable broker/agent dispatch, node-enforced fencing and production handoff remain unconnected. The current changes do not change Tailscale, restart runners, re-enqueue existing jobs or transfer deployment ownership.

## Secure secret intake

`POST /api/v1/workspaces/:workspaceId/secrets/intake/preview` and `runway_secret_intake_preview` accept only `systemId`, `environmentId`, `requirementId`, `consumerId`, `method` (`cloudflare-mint` or `protected-entry`), and `accessTtlSeconds`. The review binds the actual registered policy and environment metadata. It creates no capture session, token, secret, grant or binding. Input validation errors never echo submitted values, unexpected property names or paths. The protected-entry contract is independent of a particular editor, agent host or desktop application.

Intake-policy inspection requires the Nathan application scope `runway:secrets:read`, a workspace `secrets` resource in `FLIGHTDECK_GATEKEEPER_RESOURCES`, and Gatekeeper action `runway.secret.inspect`. Add that scope to the Nathan client/resource registration and configured requested scopes when enabling this read-only feature. Existing delivery-read/write scopes do not imply it. Existing flight-leg binding references remain deployment metadata under their prior authorization.

`RUNWAY_SECRET_POLICIES` is an optional deployment-owned array of `SecretIntakePolicy` entries. See the [synthetic policy](../../docs/examples/runway-secret-intake-policy.example.json) and [request](../../docs/examples/runway-secret-intake-request.example.json). The registry rejects unknown fields, conflicting requirements and invalid policy shapes. A policy pins workspace/system/environment revision, ownership epoch, logical requirement, consumers, methods, scope template, maximum use lifetime and short intake lifetime. Destination account/store come from `RUNWAY_ENVIRONMENTS`; callers cannot override them. New intake proposes a new generation name, never overwriting the current environment binding.

The port-driven `SecretCustody` reference engine in `packages/delivery/src/secret-custody.ts` handles transient mint/store and private-capture/store sequencing, authorization rechecks, durable claim/CAS contracts, uncertain outcomes and exact newly minted token compensation. Its ports require a real authenticated policy service, durable journal, native provider adapter and qualified isolated capture surface. They are not wired to the public API. The engine's tests use synthetic credentials and an in-memory journal; they do not qualify production durability or Cloudflare behavior. Provider-side reference transfer is planned and has no live endpoint or added method in this increment.

Read the [secure-intake product and implementation plan](../../docs/plans/2026-12-10-runway-secret-intake.md) and [protected credential intake contract](../../docs/plans/2026-12-10-runway-protected-credential-intake.md). Humans submit bytes directly through the protected surface; agents request a registered provider operation or refer to an already-authorized source reference. Values and private capture capabilities have no ordinary MCP input/output path. A generic token-returning mint call cannot establish that boundary. Password masking alone does not protect a value from an agent's DOM or screen tools, and an agent-generated script can read credentials injected into its runtime. Stored, validated, usable and bound remain distinct states.

OpenApproval provisioning, use, binding and deployment decisions are separate. The implemented bridge currently gates flight-leg dispatch; secret-action subjects, custody-provider connections and protected human input remain unqualified. Approval records contain intent, policy/evidence identities and safe references, never credential bytes or private upload capabilities. No live secret provider is enabled by these changes.

## Flight manifest and environment leg previews

`packages/delivery/src/flight-manifest.ts` defines a versioned immutable release composition. Each Worker, DO, Workflow and Container package has a bundle digest; DO/Workflow module outputs belong to a physical Worker deployment unit, while Container images retain their OCI digest and explicit DO host. The existing `Artifact.manifestRef` carries the new manifest without rewriting historical clearance subjects.

`POST /api/v1/workspaces/:workspaceId/manifests/inspect` and `runway_manifest_inspect` accept `{manifest}`. They validate and seal metadata, returning an Artifact projection with `artifactBytesVerified:false` and `verificationGranted:false`. Nothing is persisted or deployed.

`POST /api/v1/workspaces/:workspaceId/manifests/legs/plan` and `runway_manifest_leg_plan` accept `{sealed,environmentId,legId}`. The authorized coordinator selects from deployment-owned `RUNWAY_ENVIRONMENTS`. Profiles bind workspace/system/account, exact Alchemy version, ownership epoch, configuration digest, Worker names and native resource/secret references. The full profile contributes to the plan digest. Requests cannot supply destination overrides. Invalid registries return opaque errors.

V1 forbids implicit mutable-resource sharing across environment registrations and rejects duplicate physical Worker/Workflow targets or Alchemy stack ownership. Immutable image reuse is supported. Secret references are `secrets-store` mappings with `semantics:mutable-slot`; rotation revisions identify Runway mapping metadata, never immutable provider values. Missing mappings and unobserved provider/Verify/ownership evidence keep every preview blocked with `dispatchEnabled:false` and `operationCreated:false`.

The [flight-manifest plan](../../docs/plans/2026-12-10-runway-flight-manifests.md), [synthetic JSON examples](../../docs/examples/runway-flight-manifest.example.json), and [native secret plan](../../docs/plans/2026-12-10-runway-cloudflare-secrets.md) describe the complete path. The isolated [Alchemy reference executor](../runway-alchemy/README.md) verifies indexed payloads and constructs bounded provider declarations. Its provider dependency/conformance gates remain explicit; there is no live apply operation. These previews do not change the existing runtime's persisted clearance schema or transfer production ownership from ForgeGraph.
