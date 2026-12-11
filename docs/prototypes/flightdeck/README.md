# Runway — deployment design reference

This is a standalone static reference for Runway's responsive delivery experience: flight plans, builds, artifacts, previews, clearance, target ownership, recovery, and provider selection. The flight, release, resource, preview, and telemetry models use browser-local synthetic data. The Execution workspace creates deterministic local routing proposals and migration checklists. Neither surface grants deployment authority or starts a remote build.

The canonical hosted workspace is [Runway](https://runway.comfygait128.chatgpt.site). This export is independent of that Site's authentication and backend. It includes no Site Worker, BuildDO runtime, credential store, remote MCP server, fleet scheduler, or production deployment adapter. Copying or hosting these files does not connect a provider.

The repository's implementation lives in [apps/delivery](../../../apps/delivery/README.md), with its [trusted executor contract](../../../apps/delivery/docs/executor-contract.md), [delivery domain package](../../../packages/delivery), and [native engine](../../../engine/README.md). Their authorization, persistence, executor, and qualification requirements remain separate from this reference. The remote Bazel work in [PR 76](https://github.com/gmackie/flightdeck/pull/76) and [PR 78](https://github.com/gmackie/flightdeck/pull/78) is a separate branch stack and is not imported here.

## Run locally

From the repository root:

```sh
cd docs/prototypes/flightdeck
python3 -m http.server 4173 --bind 127.0.0.1 --directory dist
```

Open [flight operations](http://127.0.0.1:4173/#/dashboard), [Clearances](http://127.0.0.1:4173/clearances.html), [Execution](http://127.0.0.1:4173/execution.html), or the [remote-build sample workspace](http://127.0.0.1:4173/remote-builds.html?sample=1). No package installation or frontend build is required. Serve the files over HTTP so the architecture explorer can fetch its local manifest.

Run the independent reference suites from the same directory:

```sh
npm test
```

The CommonJS package boundary and `scripts/test.mjs` are local to this export. The runner executes every `.cjs` and `.mjs` suite in `tests/` using Node's built-in modules. Site gateway, BuildDO runtime, and generated-server tests are excluded.

For the optional phone/tablet fixture, serve the prototype root on a separate port:

```sh
python3 -m http.server 4174 --bind 127.0.0.1
```

Open [the responsive fixture](http://127.0.0.1:4174/tests/responsive-preview.html). Its 390px and 834px frames load the exported Flight manifest page; opening it is a visual inspection aid, not an automated browser test.

## What each surface does

| Surface | Entry | Boundary |
| --- | --- | --- |
| Operations and flight plans | `index.html#/dashboard`, `#/flights` | Browser-local plan revisions, attempts, clearance and recovery rehearsals |
| Flight manifest | `manifest.html` | Read-only package bundles, environment legs, native secret references and synthetic draft export |
| Clearances | `clearances.html` | Synthetic OpenApproval auto/manual decisions, pending retries, quorum, expiry, revocation and execution reconciliation |
| Builds and artifacts | `#/builds`, `#/artifacts` | Synthetic build records and immutable fixture descriptors; no compiler runs |
| Preview observatory | `#/environments` | Simulated lifecycle, safe-data lineage, exact-generation evidence and teardown |
| Resource control | `#/control/resources`, `#/control/plans`, `#/control/recovery` | Local desired/live differences, ownership, stale evidence and recovery guards |
| Execution providers | `execution.html` | Local Cloudflare Builds/private-fleet routing and JSON blueprint export |
| ForgeGraph migration | Execution → ForgeGraph migration | Public configuration example and required transfer phases; no live inventory or authority transfer |
| Remote builds | `remote-builds.html` | Browser client with explicit unavailable state and opt-in sample data; server endpoints are absent from this export |
| System and architecture | `system.html`, `architecture.html` | Hiring-platform simulation and thirteen retained architecture diagrams |
| Original workbench | `workbench.html` | Retained topology, preview and rollout simulation |

The Appearance menu follows the system by default and remembers Light or Dark selections when browser storage is available. The same theme contract is used by the main delivery app and exported pages. Reduced-motion preferences limit continuous visual animation.

### Execution and provider planning

Execution accepts an immutable Git revision, repository or Source identity, workload, operating system, architecture and resource requirements. It proposes Cloudflare Workers Builds for compatible managed Worker/web requests, or a private fleet for Bazel, native Source inputs, other platforms and larger jobs. Explicit provider choices remain visible when a request exceeds that provider's profile.

The result is a draft. It reports unconfigured providers and unobserved capacity, and exports the source, resource requirements, artifact bindings, release stages and remaining blockers. A declared profile fit is not provider qualification or capacity admission. Production dispatch must consume the authenticated delivery backend's registered provider configuration and current policy.

The migration view uses a pinned public `.forgegraph.yaml` example for the existing analytics Worker. Its `flightdeck` application and resource identity are deliberately retained. The view explains inventory, shadow comparison, recovery rehearsal, freeze/drain, old-writer revocation, ownership fencing and observation. Selecting a phase or downloading a blueprint does not perform that phase. An application rollback is separate from controller-ownership recovery, and a traffic rollback does not reverse durable data or external effects.

### Remote-build UI

The remote-build page preserves its same-origin `/api/builds`, `/api/prewarm` and `/mcp` client contract for inspection. A plain static server does not implement those endpoints, so live mode reports an unavailable runtime and no successful records. Use `?sample=1` or **Sample builds** to inspect its synthetic attempts, events, plugins, source identity and artifact views.

The sample planner cannot start remote work. The Site's older gateway/BuildDO implementation is not bundled or made equivalent to the main delivery API by copying this page. An explicit, qualified adapter is required before connecting these client contracts to a real control plane.

### Flight operations, clearance and recovery

A flight pins a published plan revision and resolved source/artifact identities. Its destination legs consume exact clearances after predecessor and evidence requirements are satisfied. Draft edits do not mutate an existing flight; retries retain prior attempts. Stale, incomplete, low-coverage or mismatched evidence holds the local simulation rather than manufacturing acceptance.

The action queue routes failed work, unknown outcomes, required review and qualified promotion to their owning views. Exact flight/build/deployment logs preserve their local identities. Recovery retains the original failure, observes its own result, and is scoped to the affected target. Simulated lost responses require readback before another writer or operation proceeds.

Previews retain artifact and dataset generations, lifecycle history, isolated resource identities and teardown records. Rebuild, refresh and candidate changes invalidate old acceptance. Synthetic manifests and historical fixture bytes remain immutable; the prototype does not claim they are executable production artifacts.

## Source, Verify and compatibility

Source owns immutable source and guarded mutations. Verify owns required evidence, applicability and admission. Runway owns execution and delivery. Atlas supplies catalog context, while Dataflare may supply observations. The links in this reference carry context; they neither synchronize these products nor grant authorization.

Runway is the deployment product formerly named Flightdeck and Branchline. Browser API aliases, storage keys, catalog provider IDs and digest-covered historical fixture values retain their existing identities. The Verify receiver still uses `/flightdeck.html` and `source=flightdeck`. The analytics application and its deployment target are separate from the Runway brand change.

Static hosts cannot use the Site Worker's alias map. This export therefore retains real compatibility files for `flightdeck.svg`, `branchline-provider.js`, `flightdeck-integrations.js`, and the former flight-plan/cockpit document paths. New entrypoints use Runway names. Serving the export on a new origin creates a separate browser-storage scope; it does not transfer old local history or appearance preferences.

## Design documents

- [Runway cockpit and preview observatory](docs/runway-cockpit.md)
- [Flight plans, legs, clearance and recovery](docs/runway-flight-plans.md)
- [Operations dashboard and handoffs](docs/operations-dashboard.md)
- [Builds, artifacts and delivery ownership](docs/builds-delivery-contract.md)
- [Resource-control guards](docs/control-store-contract.md)
- [Replacement capability analysis](docs/replacement-gap-analysis.md)
- [Cloudflare Builds and private fleet architecture](docs/2026-12-10-runway-build-providers.md)
- [ForgeGraph deployment replacement and qualification sequence](docs/2026-12-10-runway-forgegraph-replacement.md)
- [OpenApproval automated and manual clearance gates](docs/2026-12-10-runway-openapproval-clearance.md)
- [Separate remote Bazel gateway/BuildDO design](docs/remote-bazel-builds.md)
- [Full hiring-platform proposal](dist/architecture/hiring-platform-proposal.md), [diagram manifest](dist/architecture/manifest.json), and [downloadable architecture bundle](dist/architecture/hiring-platform-diagrams.zip)

The documents distinguish implemented code, proposed architecture, observed platform limits and outstanding qualification. Any implementation claims in the broader plans refer to their named backend or branch, not to backend services packaged in this static folder.

Pre-rendered SVG, PNG and DOT figures are included. Optional regeneration uses Python 3 and Graphviz:

```sh
python3 scripts/render-architecture.py
```

Source Markdown resolves figures through `dist/architecture`; downloadable Markdown uses sibling image paths. Regenerating figures is separate from running the semantic tests.

## Export provenance and validation

[EXPORT.json](EXPORT.json) records each exported file's hash, its Site source path/hash where applicable, and explicit export adjustments. The source version and full commit in that ledger identify the confirmed Runway publication. Its recorded publication timestamp is the observed successful deployment’s `updated_at` value. Source hashes were verified against that exact commit; local export adjustments retain their own hashes.

The reference tests cover build dependency closure and cache identity; scoped previews and release evidence; exact clearance and retry binding; unknown outcomes and competing writers; independent recovery; provider projections; Source/Verify context links; local health observations; and execution-provider routing with invalid inputs and qualification blockers. Passing these checks validates the local models and contracts. It does not establish a connected build runner, fleet capacity, production performance, live Verify admission or completed ForgeGraph cutover.

Access to repository source does not grant access to the private hosted Runway, Source or Verify workspaces. Static hosting must supply any required access enforcement independently.


## Existing Hetzner CI fleet

The **Hetzner fleet** tab in `dist/execution.html#fleet` plans adoption of existing Tailscale-connected nodes. It separates hosting, mesh, scheduler owner, control transport and workload lane. The preferred qualification path is an outbound agent bridge; Workers VPC with `cloudflared` is optional. Forgejo Actions and native ForgeGraph CI remain separate provider identities. Inventory is not connected, and copy/export never dispatches work or changes network or ownership.

The planner covers general container CI, serialized database CI and production-host lanes, with explicit restrictions, cache trust partitions and pending drain/revocation/fencing stages. Read the [Hetzner adoption plan](docs/2026-12-10-runway-hetzner-fleet.md). The authenticated registry-based API/MCP and lease binding live in the main delivery backend; this static reference contains the local deterministic planner only.

## Flight manifests and environment legs

The [Flight manifest inspector](dist/manifest.html) adds a concrete release model: six package bundles, two Worker deployment units and three environment legs. DO and Workflow package modules remain visible under their owning Worker, and the OCI image has an explicit Durable Object host. Missing-mapping and rotation scenarios preserve the same synthetic artifact identity while changing environment metadata. The default sample uses one Secrets Store for its one account, with separate environment secret names. No actual payloads, secret values, live provider observations or operations are present.

Read the [flight-manifest plan](docs/2026-12-10-runway-flight-manifests.md) and [Cloudflare-native secret plan](docs/2026-12-10-runway-cloudflare-secrets.md). The backend contracts and REST/MCP previews are in `packages/delivery` and `apps/delivery`; `apps/runway-alchemy` is the isolated Node adapter qualification scaffold. The Site's existing remote-build gateway and this static export remain separate from those backend APIs. The Alchemy dependency/conformance gate is unresolved, and no apply or secret-rotation operation is enabled.

The file ledger records hashes from the exact owner-private publication and the final static export, including the manifest, secret-intake and clearance surfaces.

## Secure secret intake

The [Secrets workspace](dist/secrets.html) demonstrates environment-scoped Cloudflare mint-and-store and host-independent protected credential entry, metadata receipts, expired requests, acknowledgement loss and revocation reconciliation. It accepts no credentials and performs no network collection or live storage. The protected capture bridge and custody provider are unconnected.

Read the [secure-intake plan](docs/2026-12-10-runway-secret-intake.md) and [protected credential intake contract](docs/2026-12-10-runway-protected-credential-intake.md). The delivery backend adds a separately authorized metadata preview and a port-driven custody engine with durable-journal and provider contracts. The static export imports neither server runtime nor credentials.

## OpenApproval clearance gates

The [Clearances workspace](dist/clearances.html) models automated policy decisions and independent human review through one request lifecycle. It demonstrates a stable pending request, manual quorum, self/duplicate-review refusal, stale evidence, expiry, revocation, cancellation and unknown execution results. Verify, OpenApproval and Runway admission remain separate visible checkpoints. Its request detail is a local demo anchor, and all live operations are disabled.

Read the [integration plan](docs/2026-12-10-runway-openapproval-clearance.md) and [synthetic policy-registry example](docs/examples/runway-clearance-policies.json). The main delivery app implements the request/get REST and MCP contracts, exact admission, pre-dispatch claims and durable result outbox. [OpenApproval PR #3](https://github.com/gmackie/open-approval/pull/3) supplies the private bridge and SQLite lifecycle. Those services are not imported into this static export. Production policy, Verify, human assurance and provider adapters still require qualification; no live approval or secret operation is enabled by publishing this reference.
