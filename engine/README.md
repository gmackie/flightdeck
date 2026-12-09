# Runway native engine

Runway provides a native Go execution path, an encrypted local state authority, a responsive operations console, and a built-in MCP server. The binary calls the pinned OpenTofu **stable core directly**. It does not invoke an upstream `tofu` or `terraform` executable to implement native operations.

The implemented capability profile is **local, single-host, builtin `terraform_data`**. It exercises real configuration evaluation, dependency planning, saved-plan execution, state transitions, approval, and recovery without external cloud effects. External providers are explicitly denied. Production replacement remains subject to the [deprecation qualification gates](../docs/plans/flightdeck-deprecation-qualification.json), which remain unqualified.

See the [implementation architecture](../docs/plans/2026-12-07-flightdeck-native-engine-implementation.md) for diagrams, integration boundaries, failure semantics, and the remaining work for the Cloudflare customer installation.

## Build

Requirements: Linux or macOS, Git, Python 3.11 or later, and **Go 1.27.4**. Node is needed only for console tests. The existing TypeScript monorepo uses its own pinned Node/pnpm versions.

```sh
python3 engine/scripts/build.py --test
engine/.build/bin/runway-engine version
```

For a previously acquired source checkout and an explicit toolchain:

```sh
python3 engine/scripts/build.py \
  --source /absolute/path/to/opentofu-v1.13.11 \
  --go /absolute/path/to/go1.27.4/bin/go \
  --test
```

The script verifies the upstream commit, tree, every archived Git blob, dependency-file hashes, and license hash. It refuses a dirty source checkout, changed pins, unsafe archive paths, replacement of upstream files by the overlay, and a different Go version. It assembles all upstream source plus the add-only `engine/kernel/` overlay inside the original module so Go's `internal` package boundary remains intact. This is a source-build fork, with the complete assembled source included alongside the binary; the upstream command is unnecessary at runtime.

Build output lives in ignored `engine/.build/`:

| Output                                | Purpose                                                              |
| ------------------------------------- | -------------------------------------------------------------------- |
| `bin/runway-engine`                   | Native engine, HTTP console, and MCP entry point                     |
| `source-manifest.json`                | Exact upstream and Flightdeck source identities                      |
| `flightdeck-engine-source.tar.gz`     | Corresponding assembled source, including retained upstream licenses |
| `third-party-notices.tar.gz`          | Linked dependency license and notice files                           |
| `build-info.txt`, `build-report.json` | Toolchain and native build identity                                  |
| `SHA256SUMS`                          | Distribution integrity checks                                        |

The upstream source is pinned in [UPSTREAM.json](UPSTREAM.json). No build automatically advances it or rewrites `go.mod`/`go.sum`. Build scripts bound Go parallelism and memory; one build per output directory is allowed. See [LICENSES.md](LICENSES.md) before distributing binaries or modified covered source.

## Run a real lifecycle

Create an isolated configuration directory with `main.tf`:

```hcl
variable "revision" {
  type    = string
  default = "first-flight"
}

resource "terraform_data" "api" {
  input = {
    revision = var.revision
    region   = "local"
  }
}

resource "terraform_data" "web" {
  input = terraform_data.api.output
}

output "release" {
  value = terraform_data.web.output
}
```

Choose a new, private engine home. All flags for the home must precede the command. Commands emit JSON; use the full IDs returned by the preceding command.

```sh
engine/.build/bin/runway-engine --home /absolute/private/flightdeck-home \
  plan --config /absolute/path/to/config

engine/.build/bin/runway-engine --home /absolute/private/flightdeck-home \
  inspect PLAN_ID

engine/.build/bin/runway-engine --home /absolute/private/flightdeck-home \
  clearance PLAN_ID --reason 'Reviewed the exact resource actions'

engine/.build/bin/runway-engine --home /absolute/private/flightdeck-home \
  apply PLAN_ID --clearance CLEARANCE_ID

engine/.build/bin/runway-engine --home /absolute/private/flightdeck-home state
```

Plan again to observe a real no-op against the persisted state. Change the configuration to observe updates; use `triggers_replace` and `lifecycle { create_before_destroy = true }` for replacement behavior. A destroy operation is a separate saved plan requiring its own clearance:

```sh
engine/.build/bin/runway-engine --home /absolute/private/flightdeck-home \
  plan --config /absolute/path/to/config --mode destroy
```

`--mode refresh-only` also uses the native core. Refresh of `terraform_data` verifies the builtin state lifecycle; it is not evidence of a cloud-provider drift scan. A valid no-op can be applied and advances the state serial/generation. Existing plans become stale after any committed state transition.

## Commands and artifacts

| Command                                              | Behavior                                                                                                         |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `version`                                            | Build version, exact upstream commit, assembled-source digest, and executable digest; does not initialize a home |
| `validate --config DIR [--variables FILE]`           | Native validation/planning with retained sealed evidence; no clearance or apply                                  |
| `plan --config DIR [--mode MODE] [--variables FILE]` | Seal exact configuration, inputs, native plan, and prior state identity                                          |
| `inspect PLAN_ID`                                    | Safe resource actions, status, diagnostics summaries, and clearance metadata                                     |
| `diagnostics PLAN_ID --include-sensitive`            | Explicit local disclosure of protected diagnostic details, which can include source values                       |
| `clearance PLAN_ID --reason TEXT [--ttl 15m]`        | Bind an operator decision to this plan, state, build, and capability policy; one minute to one hour lifetime     |
| `apply PLAN_ID --clearance ID`                       | Consume the exact unused clearance, execute the saved plan, checkpoint, and commit state                         |
| `state`                                              | Digest, lineage, serial, and generation; no state values                                                         |
| `events [--after N]`                                 | Up to 1,000 retained events after an ordered cursor                                                              |
| `recover --reason TEXT`                              | Reconcile the durable checkpoint of an interrupted state-only run, invalidate the old plan, require a fresh plan |
| `serve [--listen 127.0.0.1:8788]`                    | Authenticated loopback HTTP API and embedded console                                                             |
| `mcp [--allow-clearance]`                            | MCP over stdio; granting clearance is disabled unless the process receives this explicit grant                   |

`RUNWAY_HOME` sets the engine home. New workspaces default to `~/.runway-engine`. The engine honors `FLIGHTDECK_HOME` and discovers an existing `~/.flightdeck-engine` when no Runway home exists. The build includes a `flightdeck-engine` executable alias for existing scripts. Variable input is an explicit JSON object file. Ambient `TF_VAR_*`, automatic tfvars loading, remote modules, and registry installation are not part of this capability profile.

Errors have the shape `{"error":{"code":"stale_plan","message":"..."}}`. Exit status is `0` for completed commands, `1` for rejected/failed commands, and `2` for a returned blocked or failed plan. MCP reserves stdout for JSON-RPC and sends startup/transport failures to stderr. A rejected native capability never switches to another engine.

State and plan artifacts use AES-256-GCM, random nonces, and artifact-path authentication. The local key and files are owner-only. State snapshots are content-addressed; a protected head contains digest, lineage, serial, and generation. New snapshots are written, synced, and read back before an atomic head replacement. The decoded state identity must match the head. Missing keys or a missing head over existing artifacts do not initialize a new workspace.

**Back up the complete engine home, including its key, while the engine is quiescent. Retain the matching engine binary and its source/distribution manifest for recovery.** Losing the key loses access to its encrypted artifacts. This local key is not a KMS integration. A filesystem owner can replace or restore the complete home, so the implementation does not claim protection against a malicious host owner, rollback of the entire filesystem, or concurrent copies of the same home on different hosts.

## Console

```sh
engine/.build/bin/runway-engine --home /absolute/private/flightdeck-home serve
```

Open the URL printed to the operator terminal. Its token is in the URL fragment, is removed from the address bar by the console, and is retained only for that browser session. Treat that URL as a local operator capability. The server accepts numeric loopback addresses, an exact Host, and same-origin browser requests; every API operation requires the bearer token. It does not set an authentication cookie or expose a remote login flow.

The console supports Light, Dark, and System appearance. It stores the selection in the browser and follows operating-system changes in System mode. It includes an action queue, saved plans, resource actions, native lifecycle progress, state identity, current clearance, an ordered event stream, and checkpoint recovery. It explains stale plans and blocks local execution controls when a known state mismatch or expired approval is observed. The server checks again at execution. Activity animation follows real pending operations and respects reduced motion.

The interface adapts to phone and tablet widths. The local server is deliberately loopback-only; an actual customer-accessible mobile installation requires the Cloudflare identity and authorization layer described in the architecture. No synthetic latency, rollout-health metric, or production certification is presented as live evidence.

HTTP endpoints are `GET /api/status`, `/api/state`, `/api/plans`, `/api/plans/{id}`, `/api/events?after=N`; `POST /api/plans`, `/api/plans/{id}/clearance`, `/api/plans/{id}/apply`, and `/api/recover`. JSON mutation requests are bounded to 1 MiB and reject unknown fields. Private diagnostic details and state values are absent from HTTP and MCP.

## MCP

Configure a local MCP client with the built executable and a dedicated engine home:

```json
{
  "mcpServers": {
    "runway": {
      "command": "/absolute/path/to/runway-engine",
      "args": ["--home", "/absolute/private/flightdeck-home", "mcp"]
    }
  }
}
```

Tools are `flightdeck.status`, `flightdeck.plans`, `flightdeck.inspect`, `flightdeck.plan`, `flightdeck.apply`, `flightdeck.state`, `flightdeck.events`, and `flightdeck.recover`. `flightdeck.clearance` is available only with `mcp --allow-clearance`. By default an agent can propose and inspect a plan and use clearance supplied by the operator, but cannot issue that clearance through its MCP process. This is a local process grant, not human/agent identity attestation or organization-wide separation of duties.

The server supports modern MCP `2026-07-28` per-request metadata and legacy `2025-11-25` initialization. Modern requests include `io.modelcontextprotocol/protocolVersion` and `io.modelcontextprotocol/clientCapabilities` in `params._meta`; `server/discover` reports supported versions and tools. No Tasks or subscription extension is advertised. Events use explicit cursors. Stdio cancellation stops responding to the canceled request while the native operation preserves partial state; interrupted runs remain recoverable. Standard input closure initiates shutdown.

## Recovery and limits

The apply path acquires an OS advisory lock, verifies exact plan/state/build/policy and clearance, writes an initial recovery checkpoint and in-flight marker, then consumes clearance before invoking the native graph. Each state mutation checkpoints complete state. The final state is preserved even after a partial failure. A process interruption or persistence error leaves a visible recovery hold.

`recover --reason ...` acquires the same authority lock and validates the original engine/profile, state generation, and protected checkpoint. It commits the latest durable checkpoint and makes the old plan unusable. It never assumes that reusing an approval is safe, repeats a remote operation, or calls a traffic switch a database rollback. A missing, altered, conflicting, or foreign-build checkpoint remains held for diagnosis.

Current explicit limits include 4 MiB of captured configuration, 512 source files/input variables, 64 static module records including the root module, 32 MiB native plan/state payloads, a 10,000-plan local inventory, and 4,096 retained event entries. The module-record limit does not cap the number of instances expanded by `count` or `for_each`. A stale event cursor returns `cursor_expired`; reload state/plans and restart at zero. Events are an operational retained window, not a permanent compliance audit log. The local filesystem and evaluator are not a sandbox for hostile same-user code or an admission quota for every possible HCL expansion.

Unsupported capabilities include external providers and data sources, `terraform_remote_state`, provisioners, remote backends, cloud blocks, provider/module downloads, JSON configuration, import/forget/remove workflows, ephemeral inputs, host-file functions and dynamically evaluated templates, and the experimental OpenTofu runtime. Capability rejection is intentional and tested; expanding the profile requires new explicit contracts and evidence.

## Verification

```sh
python3 -m unittest discover -s engine/scripts -p 'test_*.py' -v
node --test engine/kernel/flightdeck/console/model.test.mjs
python3 engine/scripts/build.py --test
python3 engine/scripts/build_reference.py
python3 engine/conformance/run.py --reference-dir engine/.build-reference
```

The reference executable is built separately from unmodified pinned source and is used only by conformance. It cannot serve as a runtime fallback. Tests compare actions against independent expected contracts and the reference, exercise native lifecycle behavior, and reject tampering, unsupported capabilities, stale clearances, and invalid input. Agreement with the same upstream core does not prove the absence of shared defects or qualify any real cloud account.

[The engine workflow](../.github/workflows/flightdeck-engine.yml) builds and tests the native candidate and reference, checks distribution hashes, and uploads the binary, corresponding source, notices, and evidence after successful validation. The monorepo's existing lint, formatting, type, unit, and packaging checks remain enabled. The broader [qualification ledger](../docs/plans/flightdeck-deprecation-qualification.json) records the remaining production proof obligations.
