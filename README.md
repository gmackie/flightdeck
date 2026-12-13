# Runway

Runway (formerly Flightdeck for deployments) is a Cloudflare-native deployment and release platform built around Flight Manifests, Flight Plans, Flight Legs, and Clearance, with explicit planning, state, provider coordination and recovery. The [interactive design reference](docs/prototypes/flightdeck/README.md) includes a charcoal cockpit for flights and decisions, full-system preview diagnostics, resource change plans and recovery, build/deployment monitors, and detailed implementation proposals.

The [delivery control plane](apps/delivery/README.md) coordinates versioned plans, clearance, and execution through authenticated REST and MCP. The design reference uses simulated data. The existing Flightdeck analytics applications and SDKs follow their separate Dataflare migration.

The [Runway implementation plan](docs/plans/2026-12-11-runway-build-ci-cd-openbao.html) covers production activation, native builds and CI, immutable deployment artifacts, OpenBao secret custody, and the target-by-target transfer from ForgeGraph.

**Automated delivery expansion:** [Preflight → Runway migration RFC](docs/plans/2026-12-10-preflight-to-runway-mobile-migration.md), [native runner fleet](docs/plans/2026-12-10-runway-runner-compute-fleet.md), and [TestFlight/App Store/npm automation](docs/plans/2026-12-10-automated-store-and-npm-releases.md) and [cross-ecosystem registries](docs/plans/2026-12-10-runway-multi-registry-publishing.md) define the consolidated iOS/Android/Maestro and package-release platform. Versioned Flight Plan and Verify/OpenApproval one-use gate domain contracts and tests have been added to `packages/delivery`; the production v2 executor and native/store/npm provider cutover are **not** implemented.

## Flight manifests, Alchemy and native secret references

A [flight manifest](docs/plans/2026-12-10-runway-flight-manifests.md) seals every package artifact and its owning Worker deployment unit. Environment legs promote the same bundle digests with separately pinned account, configuration, resource and secret mappings. The [core contract](packages/delivery/src/flight-manifest.ts), authenticated REST/MCP previews and [isolated Alchemy adapter reference](apps/runway-alchemy/README.md) implement this foundation; the [responsive manifest inspector](https://runway.comfygait128.chatgpt.site/manifest.html) makes the model reviewable with explicit sample data.

Alchemy is the selected resource executor for this Cloudflare-first path. The existing Go/OpenTofu capability remains a separate profile, with no silent fallback or implicit production adoption. Native secret bindings use destination-local references; the [secret-management plan](docs/plans/2026-12-10-runway-cloudflare-secrets.md) separates mutable store slots from artifact identity, rotation and clearance. Provider planning/dispatch, artifact publication and secret rotation still require the documented qualification evidence.

## Secure intake for people and agents

The [Runway Secrets workspace](https://runway.comfygait128.chatgpt.site/secrets.html) demonstrates provider-side mint-and-store and protected human entry with environment/consumer scope, receipt-only agent responses and explicit recovery. It cannot accept real credentials. The [secure-intake plan](docs/plans/2026-12-10-runway-secret-intake.md) defines custody, use grants, native bindings and qualification; the [protected credential intake contract](docs/plans/2026-12-10-runway-protected-credential-intake.md) defines a client-independent flow. People supply values through a qualified isolated surface; agents request trusted mint/store operations or an authorized reference transfer and receive safe references and status.

The delivery API provides `runway_secret_intake_preview` under a separate secrets-inspection policy. A port-driven [custody engine](packages/delivery/src/secret-custody.ts) implements transient private capture, mint/store sequencing, durable-journal/fencing contracts, opaque outcomes and exact-token compensation. Concrete custody storage, provider and protected-capture adapters remain required before live intake; reference transfer is a planned capability. OpenApproval governs provisioning, use, binding and deployment as separate actions. Stored credentials, provider checks, consumer checks and environment bindings are separate states; possession of a reference never grants use. Scripts that receive a plaintext credential can read it, including agent-generated scripts.

## OpenApproval clearance gates

The [clearance integration plan](docs/plans/2026-12-10-runway-openapproval-clearance.md) makes OpenApproval the authority record for both automated policy decisions and independent human quorum. Runway now implements authenticated request/read REST and MCP operations, stable pending retries, exact-subject admission, a private execution claim before executor dispatch, and an atomic result outbox. Verify and Gatekeeper remain independent requirements. Every new application grant/dispatch requires a deployment-owned [policy registration](docs/examples/runway-clearance-policies.json), including automatic legs; the former generic manual-receipt path is not a fallback.

The [OpenApproval companion draft PR 3](https://github.com/gmackie/open-approval/pull/3), pinned at `790dabaaabfe86d518a3869d49db61540ce7e87d`, adds the dedicated private bridge above PR 2. The real cross-repository workerd/SQLite test passes using the companion's pinned Miniflare runtime; [validation instructions](apps/delivery/README.md#local-validation) explain how to reproduce it. Production authority and verified-human review adapters remain absent. Current Runway request/status inspection requires fresh Verify evidence; historical inspection is future work. The [clearance workspace](https://runway.comfygait128.chatgpt.site/clearances.html) is explicitly synthetic with live operations disabled, and this increment activates no deployment or credential operation.

## Managed builds, private fleet and ForgeGraph replacement

Runway now has [build-provider adapters and planning](apps/delivery/src/build-providers.ts), [a read-only ForgeGraph import and ownership-transfer planner](apps/delivery/src/migration.ts), and matching authorized REST/MCP planning routes. The [replacement plan](docs/plans/2026-12-10-runway-forgegraph-replacement.md) defines target-by-target migration. The [Hetzner fleet plan](docs/plans/2026-12-10-runway-hetzner-fleet.md) retains existing Tailscale nodes, prioritizes an outbound agent bridge, and separates pool scheduling from deployment ownership. The [provider research](docs/plans/2026-12-10-runway-build-providers.md) covers Cloudflare Builds and optional private connectivity through Workers VPC and cloudflared. These adapters are not wired to live provider dispatch; execution and production cutover require the documented qualification gates.

The owner-private Runway workspace is [runway.comfygait128.chatgpt.site](https://runway.comfygait128.chatgpt.site), including an [execution-provider and migration planner](https://runway.comfygait128.chatgpt.site/execution.html). The repository remains `gmackie/flightdeck` while it also contains the separately migrated analytics applications and SDKs. Runway is the deployment product name; registered legacy identities remain compatibility contracts.

## Remote Bazel builds

The [remote build runtime](build-runtime/README.md) tracks a logical build across durable attempts. The [Sites gateway](worker/README.md) exposes its REST and MCP operations behind trusted Sites identity. The [Runway cockpit](docs/prototypes/flightdeck/dist/remote-builds.html) is packaged as a protected design reference by the delivery Worker. Its presence does not grant access to a runner.

See the [integration guide](docs/remote-bazel-builds.md), [platform plan](docs/plans/remote-build-platform/README.md) and [qualification backlog](docs/plans/remote-build-platform/backlog.json). Execution and prewarming are disabled by default.

## Native engine implementation

The [native engine](engine/README.md) now provides a source-pinned Go binary, real HCL planning and builtin `terraform_data` lifecycle execution, sealed plans, exact clearance, authenticated state artifacts, checkpoint recovery, a responsive charcoal/blue console, and built-in MCP. CLI, HTTP and MCP share the same execution authority. The native path directly links the stable OpenTofu core; a separately built original executable is used only for conformance.

Start with the [build and operator guide](engine/README.md) and the [implementation architecture and diagrams](docs/plans/2026-12-07-flightdeck-native-engine-implementation.md). This is a local single-host capability profile. External providers, customer-account deployment, distributed fencing, full-system data branches and production rollout-health gates remain unqualified and explicitly unavailable in this engine. The existing owner-only hosted Site remains the broader design prototype.

## Layout

Design and implementation plans live in [`docs/plans/`](docs/plans/). RFCs live in [`docs/rfcs/`](docs/rfcs/); the lifecycle intelligence RFC (draft) is [`docs/rfcs/lifecycle-intelligence/`](docs/rfcs/lifecycle-intelligence/README.md).

- `apps/` — deployable Cloudflare Workers (planned)
- [`engine/`](engine/README.md) — native Go evaluator and guarded local execution, embedded operations console, MCP, source assembly, and conformance
- `packages/` — the SDKs and CLI published to npm: [`@flightdeckhq/worker`](packages/worker), [`@flightdeckhq/browser`](packages/browser), [`@flightdeckhq/schema`](packages/schema) and [`@flightdeckhq/create`](packages/create-flightdeck); releasing: [`docs/operations/releasing.md`](docs/operations/releasing.md)
- [`packages/lifecycle`](packages/lifecycle) — standalone object-centric lifecycle replay and process metrics (`@flightdeckhq/lifecycle`), with no schema or ingestion dependency
- [`@flightdeckhq/lifecycle-insights`](packages/lifecycle-insights) — standalone aggregate-only lifecycle alert evaluation and descriptive variant comparisons; integration is not implemented
- `examples/` — example integrations (planned)
- `skills/` — agent skills for instrumenting Worker apps with Flightdeck (backend, frontend, fleet rollout); see [`skills/README.md`](skills/README.md)

## License

Existing independent packages and build tooling are MIT; see [`LICENSE`](LICENSE). The native engine's covered source and Runway Go facade are MPL-2.0, with retained upstream and dependency notices. See the explicit [engine licensing and source-distribution map](engine/LICENSES.md).

Draft lifecycle + MCP integration provenance, checks and release gates: [integration matrix](docs/operations/lifecycle-mcp-integration.md).

## Runway deployment design reference

The current deployment design reference lives in [`docs/prototypes/flightdeck`](docs/prototypes/flightdeck/README.md), including all runtime assets, thirteen architecture diagrams, proposals, and executable semantic checks. This standalone reference can be reviewed and run independently of the delivery control plane. Its publication provenance and file hashes are recorded in [`EXPORT.json`](docs/prototypes/flightdeck/EXPORT.json).

Start with the [cockpit and preview-observatory design](docs/prototypes/flightdeck/docs/flightdeck-cockpit.md), [operations dashboard](docs/prototypes/flightdeck/docs/operations-dashboard.md), [flight plans and clearance proposal](docs/prototypes/flightdeck/docs/flightdeck-flight-plans.md), and [full-system architecture](docs/prototypes/flightdeck/dist/architecture/hiring-platform-proposal.md). Verify owns correctness evidence; Dataflare owns observability; Runway owns artifacts, preview environments, rollout policy, and delivery execution.

The mobile/tablet prototype now includes desired/live resource comparisons, exact change plans and clearance, asynchronous apply/readback, independent recovery, provider-capability setup, execution lanes, and a scoped local MCP explorer. Its [control-store contract](docs/prototypes/flightdeck/docs/control-store-contract.md) defines the browser-local simulation and command guards. Provider qualification, credentials, telemetry ingestion, and remote execution remain backend work; a passing prototype rehearsal is not production qualification.

The [replacement gap analysis](docs/plans/2026-12-06-flightdeck-replacement-gap-analysis.md) compares the pinned implementation with Argo CD, Argo Rollouts, Kargo, Atlantis and Terraform/OpenTofu. It records missing capabilities, the proposed Effect/Go/Rust service boundaries, Cloudflare preview constraints, and acceptance gates for replacing each layer.

The [deprecation assurance plan](docs/plans/2026-12-06-flightdeck-deprecation-assurance-plan.md) turns the Atlantis/Terraform gaps into separate controller and resource-engine retirement tracks. It defines trusted policy, physical ownership, exact plan execution, partial-state recovery, customer installation, and shared UI/MCP behavior, with four system/state diagrams. Its [qualification ledger](docs/plans/flightdeck-deprecation-qualification.json) contains 28 proposed gates and explicit future evidence cases; all remain unqualified. The proposal does not activate production execution or merge the draft backend.

The current [OpenTofu replacement decision](docs/plans/2026-12-06-flightdeck-opentofu-replacement.md) makes a Runway-owned Go engine, initially derived from a pinned OpenTofu core, the direct implementation target. It supersedes bridge-first sequencing in earlier design material. Its [native implementation](engine/README.md) now supplies the first real evaluation, state, recovery and operator-interface capability profile. Original upstream executables remain optional migration and independent comparison tools; native capability rejection never silently falls back to another engine.

Run the reference checks from the repository root:

```sh
node docs/prototypes/flightdeck/scripts/test.mjs
```

The existing hosted Runway Site remains owner-only. Repository access does not confer Site access, and this static export includes no hosting credentials or access-policy implementation.
