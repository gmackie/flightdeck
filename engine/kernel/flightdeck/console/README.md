# Native engine console

`console.Handler()` embeds the local operations UI into `flightdeck-engine`.
It has no npm dependency, CDN, telemetry, or simulation dataset. The host must
serve the authenticated engine API at `/api`, bind to loopback, and reject
unexpected origins. The static handler supplies CSP, no-store, no-referrer,
and nosniff headers.

## Operator flow

1. Open the URL printed by `flightdeck-engine serve`, or enter its console token.
   A fragment token is removed before the first network request and stored only
   for this browser tab’s session. Locking aborts pending requests, clears the
   token and sensitive form values, and removes the visible workspace.
2. Create a plan from a local configuration directory. Optional JSON variables
   go to the native engine; their values, raw state, and plan contents are never
   rendered in this console.
3. Review native resource actions, plan digest, state metadata, and summary
   diagnostics. Replacement counts as destructive in either native action order.
4. Record clearance with a reason, then explicitly execute the sealed plan.
   Expired, malformed, absent, or nonexecutable clearances do not enable
   execution. The API remains authoritative and rechecks the request.
5. Follow ordered engine events and inspect the observed state revision. A
   recovery hold exposes local checkpoint reconciliation with a reason. It is
   not presented as cloud rollback or application-data restoration.

The action-first list and detail pane sit side by side on larger screens. On
mobile, selecting a plan opens its detail; a back control restores the list.
Keyboard tab navigation, visible focus, native modal dialogs, mobile touch
targets, reduced motion, and status text accompany the visual design.
Activity animation appears only while a request or execution is active.
There are no generated metrics, fake deployment traffic, or simulated health
gates. This release reports the local built-in resource lifecycle and clearly
states that cloud-provider execution and production rollouts are unqualified.

## API contract

Every API request uses `Authorization: Bearer <token>` and `credentials: omit`.
POSTs are never retried automatically. A timed-out mutation has an unknown
outcome until the operator inspects fresh state and events.

| Endpoint                         | Use                                                   |
| -------------------------------- | ----------------------------------------------------- |
| `GET /api/status`                | Engine provenance, supported resources, recovery hold |
| `GET /api/plans`                 | Plan summaries, sorted by action required             |
| `GET /api/plans/{id}`            | Exact plan, metadata, diagnostics and clearance       |
| `POST /api/plans`                | `{configuration_dir, mode, variables}`                |
| `POST /api/plans/{id}/clearance` | `{reason}`                                            |
| `POST /api/plans/{id}/apply`     | `{clearance_id}`                                      |
| `GET /api/state`                 | State lineage, serial, generation and digest only     |
| `GET /api/events?after=N`        | Ordered, replayable summary events                    |
| `POST /api/recover`              | `{reason}` for local checkpoint reconciliation        |

Polling normally runs every two seconds, slows in a hidden tab, and backs off
on errors. Delayed observations disable execution and clearance controls.
`cursor_expired` discards the local event window, starts again from `after=0`,
refreshes plan/state snapshots, and displays a history-gap notice. The server
must let `after=0` return the currently retained window. The UI retains at most
500 records and displays at most 80 for the selected plan, including explicitly
labelled workspace events. It does not claim to be the complete durable audit
store. All server-derived text is assigned as text content, never HTML.

## Verification

```sh
node --test engine/kernel/flightdeck/console/model.test.mjs
```

The model cases test decision-sensitive behavior: expired and malformed
clearances, recovery holds, replacement order, unknown statuses, event replay,
and variable validation. In the assembled source, `go test ./flightdeck/console`
checks asset serving, file exposure, allowed methods, and security headers.
API authorization and execution guarantees require the engine server and
controller tests. Model tests and source review do not establish visual
rendering quality or live-cloud qualification.

The optional `browser.test.mjs` exercises the actual native binary with isolated
local state. It creates and applies a four-resource built-in graph through the
phone UI, checks the tablet diagnostics, advances state with a real competing
apply, and verifies that an already-open stale confirmation cannot dispatch.
It also checks token-fragment removal, omitted input values, keyboard tabs,
session locking, JavaScript errors, and horizontal overflow at 320, 390 and
1024 pixels. It writes screenshots and a provenance-bearing JSON report.

Playwright 1.57.0 is separately installed test tooling; it is not an application
dependency. The test requires a real Chrome executable and fails if the browser
or native binary is unavailable. The CI runner supplies Chrome and installs
Playwright into its temporary directory before invoking:

```sh
node engine/kernel/flightdeck/console/browser.test.mjs \
  --engine /absolute/path/to/flightdeck-engine \
  --playwright /temporary/tools/node_modules/playwright/index.mjs \
  --chrome /absolute/path/to/google-chrome \
  --output engine/.build/browser-evidence
```

These scenarios exercise the local built-in provider only. They do not qualify
cloud providers, distributed authority, or production rollout telemetry.
