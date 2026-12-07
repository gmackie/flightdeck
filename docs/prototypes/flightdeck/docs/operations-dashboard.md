# Flightdeck operations dashboard

## Shipped interaction model

The charcoal cockpit update is documented in [Flightdeck cockpit](flightdeck-cockpit.md). It extends the dashboard with resource/change-plan/recovery projections and dedicated control-plane and preview-observatory routes.

Flightdeck opens at `#/dashboard`. Home combines current flights, published flight plans, a prioritized action queue, deployment monitors, and recent flight activity. The project/system selector applies to each section. Search includes source/build identities and failure evidence. Summary controls filter the visible work; execution history remains available inside each flight plan.

The home is a projection of the existing flight, build, and release stores plus the explicitly simulated resource-control store. It does not create a second deployment state machine. A failed CI build can be unrelated to a flight, and the UI preserves that distinction. Current plan executions and deployment targets retain their own identity, source, attempt, and recovery state.

Phone layouts show two prioritized actions initially, with an explicit expansion control. Tablet and desktop show three and place flights beside attention. Flight rows use segmented leg progress; each segment opens the exact execution. Plan rows retain revision, owner, latest flight, and draft state. Navigation keeps the plan editor and existing build/artifact/preview/state workspaces available.

## Action queue

The queue includes failed CI or build work, failed or unresolved deployment operations, human clearance, expired/incomplete evidence, held flights, and qualified rollout stages awaiting promotion. It excludes obsolete build attempts, downstream gates blocked by an earlier leg, and completed recovery conditions. Original failures remain in execution history.

An old regional failure is not hidden merely because a newer flight exists. The newer execution must actually replace the affected target. A successful recovery can resolve an operational action while preserving the original failed receipt.

All queue actions navigate to the command owner. Recovery and clearance still use the established flight inspector and its validation, not duplicate mutations inside dashboard cards.

## Exact drill-down routes

| Surface | Route |
| --- | --- |
| Home | `#/dashboard` |
| Plan and flight | `#/flights/<plan>?run=<flight>` |
| Flight leg | `#/flights/<plan>?run=<flight>&leg=<leg>&detail=overview` |
| Flight execution journal | Same route with `detail=logs` |
| Flight runtime monitor | Same route with `detail=health` |
| Flight evidence | Same route with `detail=evidence` |
| Build log | `#/builds/<build>/logs` |
| Build verification evidence | `#/builds/<build>/evidence` |
| Deployment monitor | `#/deployments/<deployment>/diagnostics` |
| Deployment journal | `#/deployments/<deployment>/logs` |

A requested flight must match its plan and leg. Missing or mismatched context produces an unavailable state, never a silent substitute execution. Scope changes cannot retain diagnostics for an unrelated system.

Flight journals are projected from actual local model events and component receipts. They include component, severity, attempt, and text filters, inspectable structured records, and export. They are labeled as simulated execution journals; they are not fabricated provider stdout.

## Verify handoff

`flightdeck-integrations.js` constructs a fragment-based link to the private Verify Site's `flightdeck.html`. The receiver carries the exact build or flight/leg/attempt, source revision, failed check and reason, and any manifest/verification identity actually present. A failed build that produced no release manifest does not gain one through the handoff.

For multi-repository flights, the run revision is not falsely paired with the first package repository. Individual package commits remain in the flight source manifest.

The receiving page distinguishes **reported Flightdeck status** from **evidence resolved by Verify**. Current handoffs are unverified incoming demo context. They do not assert that Verify has fetched a matching receipt, and they cannot grant clearance. Return links use the fixed Flightdeck origin and the exact logs route. The parser rejects unknown/duplicate fields, oversized values, invalid identities, credentials, role/command parameters, and arbitrary return URLs. Incoming free text is rendered as text.

## Dataflare links and health observations

The verified deployed application is `https://observe.gmac.io/app`. The default link opens its existing fleet dashboard:

`https://observe.gmac.io/app#/dashboards/fleet?from=-24h`

An explicit system mapping can open a registered Dataflare project or saved dashboard. No mapping is inferred from a synthetic system name. Connections settings persist dashboard URLs and mapping IDs in this browser; they do not store credentials or connect a telemetry collector. Link metadata keeps `configured`, `correlated`, and `connected` separate. `connected` is false in this prototype.

Source references: [deployment instructions](https://github.com/gmackie/dataflare/blob/main/deployments/README.md), [dashboard routing](https://github.com/gmackie/dataflare/blob/main/packages/dashboard/src/state.ts), and [observability contract](https://github.com/gmackie/dataflare/blob/main/docs/observability.md). The native observability response exposes error counts/rates and median/p99 latency. A p95 measurement requires a separately qualified query. The existing release simulator's p95 policy is retained as simulated evidence and is not presented as a fetched native Dataflare measurement.

`FlightdeckHealthMonitor` is a browser-local **Dataflare demo adapter** for per-flight diagnostics. It samples synthetic requests only while this session runs, starting after a deployment is dispatched. It never generates history preceding collection. p99 is computed from request observations rather than averaged quantiles. Error qualification uses the unrounded ratio.

The monitor binds samples to run, leg, attempt, execution epoch, target, artifact, and candidate/recovery population. A new attempt gets a new window. Recovery samples describe the restored baseline and do not overwrite candidate failure evidence. A newer target epoch stops current collection for the superseded operation.

Missing observations, insufficient sample counts, incomplete windows, stale sources, and unresolved provider outcomes cannot produce a healthy verdict. Stale and historical readings retain their last observed values and timestamps; advancing the clock cannot silently alter the retained window. Charts show only sampled points. The demo scenarios allow fresh, stale, low-traffic, and regression observations.

Runtime health is displayed separately from historical evidence used to enter a leg. Passing this demo monitor does not grant clearance or automatically execute recovery. The production design must connect trusted provider queries and apply its durable policy/authorization contract before those effects become available.

Home also reads this runtime monitor for current target owners. Qualified failures, stale observations, and low traffic after a complete minimum observation window enter the action queue and open the exact leg's Health tab. Warming, unavailable, and superseded observations do not create alerts. Existing failed or unknown leg actions are deduplicated. Exact flight runtime alerts open the leg monitor, which identifies p99 latency and freshness. The separate rollout-watch panel preserves the deployment store's p95 metric definition.

## Production implementation boundary

The UI, filters, routes, local state transitions, retained journals, and link contracts work in the prototype. Production jobs, logs, Dataflare ingestion, and authenticated Verify evidence lookup remain backend work.

The production path should supply immutable execution/evidence identities through authenticated server-side integration; authorize and resolve incoming identities; return least-privilege dashboard links; retain cursor-based log subscriptions; and surface provider freshness, missing samples, dropped data, and retention gaps. Public link content cannot become approval authority. The published Sites remain owner-only. Repository source availability does not grant access to those Sites; this standalone static export has no authentication backend and another host must enforce its own access policy.

## Verification

Focused tests cover dashboard action selection and scope, exact route recovery, Verify link/receiver validation, observation windows, freshness, metric precision, attempts, recovery baselines, and stale target epochs. Existing flight and build-handoff suites protect the underlying execution/clearance invariants. Browser checks cover phone/tablet layout and dashboard-to-build/deployment diagnostics.


## Export and local validation

This document describes the published prototype preserved in this folder. [Export provenance](../EXPORT.json) identifies its source and export adjustments. The independently developed delivery backend in [PR #69](https://github.com/gmackie/flightdeck/pull/69) is a separate implementation; these browser-local stores are not its production data source.

From `docs/prototypes/flightdeck`, run `node scripts/test.mjs` for every exported semantic suite. For local browsing, run `python3 -m http.server 4173 --bind 127.0.0.1 --directory dist` and open `http://127.0.0.1:4173/#/dashboard`. The server is local-only, and no build or provider account is required.
