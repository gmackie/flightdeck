# Flightdeck charcoal cockpit

## Interaction design

The home at `#/dashboard` is an operational overview of current flights, action items, published plans, rollout evidence, previews and resource-control state. Neutral charcoal surfaces anchor the app. Deep sky blue highlights navigation, actions, selection, activity and flight progress; subdued green marks successful health and deployment outcomes, with amber and red for attention and failure. The header theme switch persists a light or charcoal-dark preference locally. Motion follows running legs, traffic convergence and active evidence; reduced-motion preferences stop animation.

Desktop uses a labeled navigation rail and independent dashboard columns. Tablet retains two-pane diagnostic views. Mobile places the action queue first and uses list/detail navigation with a persistent bottom bar. Detailed plan, build, deployment and architecture views remain accessible.

## Operational surfaces

| Surface | Route | Working prototype behavior |
| --- | --- | --- |
| Home | `#/dashboard` | Scoped current flights, actionable decisions, target-specific drilldowns, sampled rollout history and existing Verify/Dataflare links. |
| Resources | `#/control/resources` | Desired/live diff, physical identity, ownership generation, state serial, drift and observation. |
| Change plans | `#/control/plans` | Release/plan/evidence identities, artifact integrity, exact clearance, stale-state invalidation, async apply and lost-response readback. |
| Recovery | `#/control/recovery` | Retained effectful failure, compatible baseline, separate authorization, staged repair and observed result. |
| Providers | `#/control/providers` | Cloudflare, Terraform/OpenTofu, cdk8s, Helm, CDK, Alchemy and Vercel capability envelopes and assisted setup draft/preflight. |
| Runtime | `#/control/runtime` | Execution lanes, queue/heartbeat state, stalled-claim rehearsal and independent event delivery. |
| MCP | `#/control/mcp` | Scoped reads and guarded commands against the same local model, with structured output. |
| Full-system previews | `#/environments` | Component topology, data lineage, verification scenarios, side-effect boundaries and lease/teardown diagnostics. |

Selected control records use `?id=...`; preview detail uses `#/environments/<id>/<system|data|tests|lifecycle>`. Existing project/system scope is retained in the query string. Invalid or out-of-scope records do not grant access to a mutation target. Scope changes clear stale selections and cached MCP output.

## State and evidence

`FlightdeckControlStore` supplies a bounded, persisted, deterministic resource-control scenario. Its contract is in [control-store-contract.md](control-store-contract.md). It models the production requirements in the [replacement gap analysis](replacement-gap-analysis.md) without connecting provider credentials or performing external mutations. Identifiers prefixed `sim:` are illustrative, not cryptographic attestations.

The preview observatory uses the existing `PreviewStore`; it does not create a competing lifecycle authority. Candidate-hub reference creation allocates an actual local preview and follows the same provisioning and verification state machine. Generation-bound reviews reject stale data refresh, fault injection and teardown confirmations. Historical failed verification and recovery outcomes remain retained.

Unrecorded evidence is shown as unrecorded: a resource-change plan, source extraction watermark, distribution report or outbound capture count is not invented merely to make the page look complete. Provider preflight is always labeled prototype-only. The MCP view is a local contract explorer; it does not claim an authenticated remote server is connected.

## Rehearsals

1. Open a resource, inspect its desired/live diff, and prepare a change plan.
2. Review the exact subject and grant clearance. Change the state or artifact integrity and observe clearance invalidation.
3. Choose a lost-response or partial-failure scenario before apply. Read back an uncertain operation instead of dispatching again.
4. Plan, authorize and execute recovery from an effectful failure. The original failure stays in history.
5. In a preview, inspect data and bindings, inject a duplicate-effect candidate, watch verification fail, then rebuild the fixed candidate.
6. Review teardown, change the environment generation, and observe the stale review rejection. Review again to watch eligible resource removal.
7. Stall a runtime lane and watch independent work and events continue.

The same command guards apply from the control UI and local MCP explorer. The hosted app remains owner-only. Production executors, canonical global authority, credential brokerage, telemetry ingestion and the remote MCP server remain separate backend implementation work.

## Validation

Semantic suites cover existing flight/build/clearance behavior, the new control-plane guards, preview lifecycle and stale reviews, cockpit projections, integration scope, and route restoration. Browser layout and interaction checks are recorded in the delivery summary; they are separate from model tests.
