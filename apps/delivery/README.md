# Runway delivery control plane

Runway coordinates application delivery. The existing Flightdeck analytics Worker and SDKs follow their separate Dataflare migration. The delivery application retains its existing OAuth scopes, policy action IDs, and MCP tool names so registered clients can upgrade independently.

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

Runway validates the supplied specification reference and binds it into Clearance. It does not resolve Kanbanger's canonical current acceptance state or independently prove that the specification has been accepted. Upstream accepted-spec qualification remains required for the exact supplied revision before real execution; a pinned reference alone is not acceptance evidence.

Clearance binds a schema-versioned subject containing the workspace, run, plan revision, leg/attempt/adapter revision, specification, candidate, artifact, configuration, target environment/fencing epoch, predecessor receipts, required checks and clearance policy. The canonical hash recursively sorts object keys, preserves array order, rejects non-JSON values and uses lowercase `sha256:<64 hex>`.

Verify supplies an immutable, current-trust-checked verdict. OpenApproval supplies distinct authorized reviewer receipts when the plan requires manual approval. Gatekeeper independently supplies a fresh resource/action decision. A clearance grants one specific dispatch; consuming it and recording the execution intent happen in the same SQL transaction.

For every leg with required checks, `clearance.policyRevision` is the **exact published Verify policy digest**, and `requiredChecks` must equal that policy's check set. The immutable Flight Plan revision separately binds the manual/automatic approval rule, reviewer count and maximum proof age. Publish the Verify policy before the Flight Plan, then supply its digest in the plan template. A floating policy name cannot clear a check-bearing leg.

The workspace coordinator enforces compare-and-set run versions, idempotency, per-flight concurrency and cross-flight ownership of environment targets. Its operation claim persists before external I/O. Only the first claim sends `POST` to the execution service. After interruption, alarms perform readback of the same operation identity. Uncertain outcomes hold the flight and retain the environment lock. A missing response is never reported as success.

The state, audit event and outbox row are committed together. Event delivery is at least once, and consumers must deduplicate by event ID. The authorized event cursor API provides durable replay even when the event sink is not connected.

## Repository layout

| Path                                      | Responsibility                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `packages/delivery/src`                   | Domain types, canonical digest, plan validation, state machine, SQLite storage, shared command service |
| `apps/delivery/src/http-api.ts`           | Effect 4 schemas and REST handlers; generated OpenAPI                                                  |
| `apps/delivery/src/mcp.ts`                | Official MCP SDK tools over the same commands                                                          |
| `apps/delivery/src/objects.ts`            | Durable coordination, executor readback, outbox delivery, encrypted session storage                    |
| `apps/delivery/src/auth.ts`               | Nathan grant validation and Gatekeeper self-evaluation                                                 |
| `apps/delivery/src/oauth-bridge.ts`       | Reusable dual-resource PKCE BFF and AES-GCM session encryption                                         |
| `apps/delivery/src/providers.ts`          | Strict Verify/OpenApproval resolvers and trusted executor bridge                                       |
| `apps/delivery/public`                    | Live, responsive operations UI                                                                         |
| `docs/prototypes/flightdeck/dist`         | Interactive design reference included as simulated assets at build time                                |
| `apps/delivery/docs/executor-contract.md` | Required execution service protocol and fencing obligations                                            |

The private operations UI and sign-in support Light, Dark, and System appearance. The authenticated design reference shares that preference on the same origin and uses simulated data.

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

`wrangler.jsonc` targets a separate `runway-delivery-staging` Worker with new SQLite Durable Object classes. Workers.dev and preview URLs are disabled. It references the existing staging Nathan verifier and the confirmed Gatekeeper service. It does not replace the legacy `flightdeck` Worker.

The repository build uses #69's tested control-plane implementation and the Runway interfaces. The configured Gatekeeper Worker still lacks its dedicated AuthZEN PDP bindings as of December 9, 2026. The following dependencies are required for live delivery:

| Setting or integration                           | Required state                                                                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `FLIGHTDECK_ORIGIN`                              | Dedicated reviewed HTTPS origin, no path or trailing slash                                                                 |
| `NATHAN_ORIGIN`, `NATHAN_ISSUER`                 | Staging identity origin and exact access-token issuer                                                                      |
| `NATHAN_RESOURCE`                                | A registered Runway resource with read/write scopes and app mapping                                                        |
| `NATHAN_CLIENT_ID`                               | Registered public PKCE client with exact `${FLIGHTDECK_ORIGIN}/auth/callback` redirect                                     |
| `GATEKEEPER_RESOURCE`                            | Dedicated registered PDP audience/resource with `authzen:evaluate` scope                                                   |
| Gatekeeper PDP profile                           | Reviewed `AUTHZEN_PDP_*` configuration, issuer/JWKS trust, client allowlist, Nathan PIP mapping and active action policies |
| `FLIGHTDECK_GATEKEEPER_RESOURCES`                | JSON map such as `{ "workspace-id": { "delivery": "registered-resource-id" } }`                                            |
| `SESSION_ENCRYPTION_KEY`                         | Secret containing 32 random bytes encoded as base64url                                                                     |
| Kanbanger specification acceptance               | Reviewed upstream acceptance of the exact supplied revision; this application has no canonical acceptance resolver         |
| `VERIFY` / `VERIFY_ORIGIN`                       | Deployed Verify authority exposing immutable verdict reads with current producer-trust checks                              |
| `VERIFY_NATHAN_TOKEN`, `VERIFY_GATEKEEPER_TOKEN` | Scoped machine grants for the same resolver principal in Verify and the PDP                                                |
| `OPEN_APPROVAL` / `OPEN_APPROVAL_ORIGIN`         | Authoritative review receipt service for manual policies; its two corresponding resolver grants are required               |
| `EXECUTOR`, `EXECUTOR_ADAPTERS`                  | Trusted execution service implementing the documented protocol, with exact adapter ID/revision/kind registry               |
| `EVENTS`                                         | Optional trusted event sink; unacknowledged events remain durable when disconnected                                        |

At the source-build checkpoint, Cloudflare inventory confirmed `nathan-stg-auth` at `nathan-stg.gmac.io` and `gatekeeper-console-dev-m6dudqv2v56h6fh2` at `gatekeeper.gmac.io`. The deployed Gatekeeper service had no dedicated `AUTHZEN_PDP_*` bindings, so that profile was disabled. The app therefore fails closed; this change does not alter existing Gatekeeper authentication. Re-check current inventory before deployment rather than assuming these observations remain current.

Register these action keys with reviewed policies: `flightdeck.list`, `flightdeck.read`, `flightdeck.plan.publish`, `flightdeck.run.start`, `flightdeck.run.grant`, `flightdeck.run.dispatch`, `flightdeck.leg.dispatch`, `flightdeck.run.hold`, `flightdeck.run.resume`, `flightdeck.run.cancel`, `flightdeck.run.retry`, `flightdeck.run.revoke`, and `flightdeck.receipt.record`.

Missing configuration returns an explicit 503/401/403 and cannot fall back to a local allow rule. There is no development authentication bypass in the deployed Worker.

## API and execution behavior

The REST root is `/api/v1/workspaces/:workspaceId`. Read and publish plans under `/plans`, create/list/read flights under `/flights`, resolve a leg's subject at `/flights/:runId/legs/:legId/binding`, issue commands at `/flights/:runId/commands`, reconcile trusted receipt IDs at `/flights/:runId/receipts`, and replay events at `/flights/:runId/events?after=N`. `/status` exposes integration configuration and bounded backlog counts after authorization. All command mutations require a stable `Idempotency-Key` and an exact expected version. Reusing a key with different intent conflicts.

The matching MCP tools expose every domain operation, including status, immutable plan reads, publication, flight start/read/list, binding, commands, receipt resolution and event replay. Official SDK stateless HTTP transport handles the protocol; custom JSON-RPC dispatch is not used. Long work returns its durable flight/operation identity. Protocol-specific MCP task/subscription support is not advertised.

Cancellation stops unstarted work and continues tracking active operations until their observed outcome; it does not claim rollback. A failed operation with confirmed `effects: none` may retry as a new attempt with fresh clearance. Unknown or applied effects never gain that retry path. Successful deployment does not mark a separate observation leg healthy.

## Explicit current bounds

This change implements the delivery **control plane and trusted execution bridge**. It does not include a Linux build fleet, an artifact-upload implementation, a Cloudflare provider mutation adapter, arbitrary infrastructure apply, progressive traffic shifting or a compensating database/application recovery workflow. Those must be provided by the trusted executor contract before enabling their corresponding legs. Tests use clearly identified executor fixtures.

Plans support at most 64 legs, one artifact-producing build leg, 16 concurrent legs and 10 attempts per leg. The UI/API read bounded recent lists (50 flights, 100 plan revisions); historical pagination/read-model expansion remains future work. The transactional outbox retains unacknowledged events; retention, dead-letter operations and long-term artifact/log storage are not provisioned here.

A confirmed failed operation with applied effects intentionally leaves the target fenced. This control plane has no generic safe compensation primitive and must not automatically erase that lock. Implement a reviewed recovery operation with its own exact binding and provider reconciliation before enabling workflows that require unattended recovery. Unknown outcomes, in contrast, can be resolved by authoritative readback of the existing operation.

No live build, deployment, provider health check, public Site publication or analytics migration is claimed by these local checks.
