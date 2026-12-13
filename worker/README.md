# Flightdeck Builds ingress

`index.mjs` is a dependency-free Cloudflare Worker module. It exports
`handleRequest(request, env, ctx, dependencies)`, which returns `null` for routes
outside this build API, and `createSiteWorker(serveAsset, dependencies)`. The Site
build composes it with the existing static cockpit. The source has no runner,
timer-driven build simulator, shell tool, dynamic plugin loader or local build
registry.

## Ownership and connection

Source owns immutable snapshots. A trusted build Source adapter must combine
those snapshots with Flightdeck's immutable recipe and toolchain registry.
The [Source adapter](../build-runtime/adapters/source/README.md) resolves pinned
recipes and snapshots. Its live authority still requires qualification.
Flightdeck's native BuildDO runtime owns each logical build, its fenced attempts,
event journal, runner cleanup and output provenance. Verify owns evidence and
admission. Build success does not imply Verify acceptance or release readiness.

Configure these values with the hosting platform's secret/runtime configuration,
never in browser assets or the hosting manifest:

| Name                             | Purpose                                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `BUILD_RUNTIME_URL`              | One fixed HTTPS native-runtime base URL. Redirects are refused.                                        |
| `BUILD_RUNTIME_TOKEN`            | Service credential sent only to that configured URL.                                                   |
| `BUILD_RUNTIME_WORKSPACE_ID`     | One fixed workspace. Caller-supplied workspace IDs are rejected.                                       |
| `BUILD_RUNTIME_ALLOWED_USER_IDS` | Optional comma-separated allowlist of Site-scoped identities, in addition to the Site audience policy. |

Sites authenticates ingress and injects `oai-authenticated-user-id`; the Worker
requires it for domain tools and all build REST routes. Discovery/catalog metadata
does not require a runtime or visitor identity, so Sites can register the plugin.
The handler must remain behind trusted Sites ingress. It is not a standalone
OAuth authorization server and must not be exposed on an origin where callers
can forge the platform identity headers. Browser requests with a foreign Origin
are rejected. Native runtime authorization uses the service credential and fixed
workspace; no browser token is passed through.

Set `BUILD_RUNTIME_ALLOW_QUALIFICATION=true` only on a reviewed qualification
workspace. The gateway otherwise withholds start, retry and prewarm for that
runtime, even when it advertises available capacity.

Missing configuration returns `not_connected`. A configured endpoint is probed
through authenticated `/v1/capabilities`; start and prewarm remain disabled unless
the runtime confirms them and its workspace matches. There is no fallback to
sample history. Bundled profiles are marked provisional until `/v1/defaults`
returns observed native defaults. The UI's separate sample mode is outside this
server.

## Shared REST and MCP operations

Every REST handler, tool and resource uses `createOrchestrationService`. Payloads
are bounded and validated; operation inputs cannot choose a runtime URL, tenant,
service credential, shell command or arbitrary plugin implementation.

| REST route                                          | MCP tool             | Behavior                                                                                              |
| --------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------- |
| `GET /api/builds/defaults`                          | `build_defaults_get` | Inspect profiles/plugins and observed connection capabilities.                                        |
| `POST /api/builds/plan`                             | `build_plan_create`  | Inspect requested inputs; use Source-backed native planning when connected.                           |
| `POST /api/builds`                                  | `build_submit`       | Submit a resolved spec with an idempotency key. Returns admission, not completion.                    |
| `GET /api/builds`                                   | `builds_list`        | Read retained native builds.                                                                          |
| `GET /api/builds/:buildId`                          | `build_get`          | Read build, attempts, provenance and separate verification state.                                     |
| `GET /api/builds/:buildId/events?after=0&limit=100` | `build_events_read`  | Read bounded retained domain events after a sequence.                                                 |
| `POST /api/builds/:buildId/cancel`                  | `build_cancel`       | Request cancellation; cleanup remains observed separately.                                            |
| `POST /api/builds/:buildId/retry`                   | `build_retry`        | Append a fenced attempt in the same BuildDO after an eligible terminal outcome and confirmed cleanup. |
| `POST /api/prewarm`                                 | `build_prewarm`      | Request a bounded warmup lease for resolved source/toolchain inputs.                                  |
| `GET /api/prewarm/:prewarmId`                       | `build_prewarm_get`  | Read native warmup readiness.                                                                         |

Successful domain responses use `{ok:true,...nativeResult,connection}`. Errors
use `{ok:false,error:{code,message,details?},connection?}` with appropriate HTTP
status. An unacknowledged mutation produces `outcome_unknown`; this ingress never
automatically repeats it. Reconcile through reads or retry with the same
idempotency key. Runtime callbacks and admission receipts do not enter through
this browser-facing adapter.

### Planning

The normalized plan input is:

```json
{
  "repositoryId": "repo-identity",
  "revision": "FULL_40_CHARACTER_GIT_COMMIT",
  "targets": ["//app:tests"],
  "profileId": "balanced",
  "plugins": ["bep", "profile", "junit", "artifact-manifest"]
}
```

Optional `treeOid` and `manifestDigest` pin additional Source identities. Omit
them when unknown. Branch names remain unresolved and blocked; they are not
silently lowercased. Profile IDs are `balanced`, `fast-feedback`, `release`.
Plugin IDs identify builtin evidence collectors, all at version `1` in this
increment. Actual toolchain and recipe digests must come from the trusted
adapter's lookup of immutable Flightdeck registry entries.

`POST /v1/plans` receives a draft. When the compatibility adapter is connected,
the runtime asks it to resolve the build spec and validate the complete Source
snapshot. The returned spec digest must match canonical
SHA-256 of the full spec. The ingress verifies repository, revision, selected
targets, profile, supplied tree/manifest, and plugin selection against the
reviewed inputs. A disconnected plan has `ready:false`, `spec:null`, and
`specDigest:null`. Its `requestDigest` hashes the requested inputs only; it never
claims to identify checked-out source or compiled bytes.

The returned `plan` includes `input`, `spec`, `specDigest`, `requestDigest`,
`digestKind`, `effective`, `source.status`, `ready`, `blockers`, and `warnings`.
Submit uses `{plan,idempotencyKey}`. Prewarm uses that envelope plus optional
`ttlSeconds` in the range 60–900. The browser must require both `plan.ready` and
the particular runtime capability (`start` or `prewarm`). The server checks the
same capability again and validates the submitted spec digest. Native admission
must revalidate all trust and execution constraints; this stateless ingress does
not mint an approval receipt.

Cancellation/retry bodies contain `{idempotencyKey,reason?}` and
`{idempotencyKey}` respectively. The build ID belongs in the REST path, or in the
MCP tool arguments. Historical events use numeric domain sequences, not MCP
Tasks handles or MCP Events cursors.

## Implemented MCP contract

`POST /mcp` implements MCP `2026-07-28`:

- `server/discover`, `tools/list`, `tools/call`, `ping`.
- `resources/list`, `resources/templates/list`, `resources/read`.
- Resources `flightdeck://builds/defaults`, `flightdeck://builds/integration` and
  the `flightdeck://builds/{buildId}` template.

Results carry `resultType:"complete"` and server metadata. Tools expose bounded
JSON Schemas and operation annotations. A domain failure is a completed tool
result with `isError:true`; protocol/envelope errors are JSON-RPC errors. The
request's `_meta` must contain `io.modelcontextprotocol/protocolVersion` and
`io.modelcontextprotocol/clientCapabilities`. `clientInfo` is optional and
validated when supplied. HTTP `MCP-Protocol-Version` and `Mcp-Method` must match
the body; `Mcp-Name` must match tool names or resource URIs. GET/DELETE MCP
sessions and legacy `initialize` are unsupported.

The server advertises only `{tools:{},resources:{}}`. It does not advertise
Tasks, Events, Apps, resource subscriptions or streaming support. This is
deliberate: persisted domain builds are fully usable through submit/get/history
without pretending an MCP request itself is a task.

### Extension follow-ups

Tasks V2 must be negotiated per request under `io.modelcontextprotocol/tasks`
before a tool can return `resultType:"task"`. Its durable task handle is distinct
from the build ID; methods are `tasks/get`, `tasks/update`, `tasks/cancel`.
Terminal task reads include the original result/error. Build failure is a domain
result, and need not mean protocol-task failure. A separate task store/adapter,
TTL, authorization and cancellation semantics must be implemented before this
capability is advertised.

The Events extension `io.modelcontextprotocol/events` is currently Beta. Its
`events/list`/`events/poll` can adapt the existing durable journal, but `cursor:null`
starts from now; it does not mean all retained history. Stable event IDs and
replay/gap handling must be implemented and tested first. Resource-update
notifications are invalidations, not a durable history. MCP Apps requires an
actual `ui://` HTML resource and host bridge; the responsive website alone is not
an MCP App.

Primary protocol references:

- https://modelcontextprotocol.io/specification/2026-07-28/basic
- https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
- https://tasks.extensions.modelcontextprotocol.io/specification/2026-07-28/tasks
- https://github.com/modelcontextprotocol/ext-events/blob/main/specification/beta/events/events.mdx
- https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx

## Verification

Run `node --test worker/tests/orchestration.test.mjs`. Tests cover trusted ingress,
fixed endpoint/workspace routing, disconnected honesty, source/plugin/digest
binding, observed capabilities, retained-build reads, same-BuildDO retry, unknown
command outcomes, protocol validation, REST/MCP/resource parity and preservation
of unrelated static asset routing. The tests use explicit fake HTTP adapters;
they do not establish that a runner is connected or that a remote build occurred.
