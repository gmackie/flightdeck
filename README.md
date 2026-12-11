# Runway

Runway (formerly Flightdeck for deployments) is a Cloudflare-native deployment and release platform built around Flight Plans, Flight Legs, and Clearance, with its own resource engine for planning, state, provider coordination and recovery. The [interactive design reference](docs/prototypes/flightdeck/README.md) includes a charcoal cockpit for flights and decisions, full-system preview diagnostics, resource change plans and recovery, build/deployment monitors, and detailed implementation proposals.

The [delivery control plane](apps/delivery/README.md) coordinates versioned plans, clearance, and execution through authenticated REST and MCP. The design reference uses simulated data. The existing Flightdeck analytics applications and SDKs follow their separate Dataflare migration.

**Automated delivery expansion:** [Preflight → Runway migration RFC](docs/plans/2026-12-10-preflight-to-runway-mobile-migration.md), [native runner fleet](docs/plans/2026-12-10-runway-runner-compute-fleet.md), and [TestFlight/App Store/npm automation](docs/plans/2026-12-10-automated-store-and-npm-releases.md) and [cross-ecosystem registries](docs/plans/2026-12-10-runway-multi-registry-publishing.md) define the consolidated iOS/Android/Maestro and package-release platform. Versioned Flight Plan and Verify/OpenApproval one-use gate domain contracts and tests have been added to `packages/delivery`; the production v2 executor and native/store/npm provider cutover are **not** implemented.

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

Existing independent packages and build tooling are MIT; see [`LICENSE`](LICENSE). The native engine's covered source and Flightdeck Go facade are MPL-2.0, with retained upstream and dependency notices. See the explicit [engine licensing and source-distribution map](engine/LICENSES.md).

Draft lifecycle + MCP integration provenance, checks and release gates: [integration matrix](docs/operations/lifecycle-mcp-integration.md).

## Runway deployment design reference

The current deployment design reference lives in [`docs/prototypes/flightdeck`](docs/prototypes/flightdeck/README.md), including all runtime assets, thirteen architecture diagrams, proposals, and executable semantic checks. This standalone reference can be reviewed and run independently of the delivery control plane. Its publication provenance and file hashes are recorded in [`EXPORT.json`](docs/prototypes/flightdeck/EXPORT.json).

Start with the [cockpit and preview-observatory design](docs/prototypes/flightdeck/docs/flightdeck-cockpit.md), [operations dashboard](docs/prototypes/flightdeck/docs/operations-dashboard.md), [flight plans and clearance proposal](docs/prototypes/flightdeck/docs/flightdeck-flight-plans.md), and [full-system architecture](docs/prototypes/flightdeck/dist/architecture/hiring-platform-proposal.md). Verify owns correctness evidence; Dataflare owns observability; Runway owns artifacts, preview environments, rollout policy, and delivery execution.

The mobile/tablet prototype now includes desired/live resource comparisons, exact change plans and clearance, asynchronous apply/readback, independent recovery, provider-capability setup, execution lanes, and a scoped local MCP explorer. Its [control-store contract](docs/prototypes/flightdeck/docs/control-store-contract.md) defines the browser-local simulation and command guards. Provider qualification, credentials, telemetry ingestion, and remote execution remain backend work; a passing prototype rehearsal is not production qualification.

The [replacement gap analysis](docs/plans/2026-12-06-flightdeck-replacement-gap-analysis.md) compares the pinned implementation with Argo CD, Argo Rollouts, Kargo, Atlantis and Terraform/OpenTofu. It records missing capabilities, the proposed Effect/Go/Rust service boundaries, Cloudflare preview constraints, and acceptance gates for replacing each layer.

The [deprecation assurance plan](docs/plans/2026-12-06-flightdeck-deprecation-assurance-plan.md) turns the Atlantis/Terraform gaps into separate controller and resource-engine retirement tracks. It defines trusted policy, physical ownership, exact plan execution, partial-state recovery, customer installation, and shared UI/MCP behavior, with four system/state diagrams. Its [qualification ledger](docs/plans/flightdeck-deprecation-qualification.json) contains 28 proposed gates and explicit future evidence cases; all remain unqualified. The proposal does not activate production execution or merge the draft backend.

The current [OpenTofu replacement decision](docs/plans/2026-12-06-flightdeck-opentofu-replacement.md) makes a Flightdeck-owned Go engine, initially derived from a pinned OpenTofu core, the direct implementation target. It supersedes bridge-first sequencing in earlier design material. Its [native implementation](engine/README.md) now supplies the first real evaluation, state, recovery and operator-interface capability profile. Original upstream executables remain optional migration and independent comparison tools; native capability rejection never silently falls back to another engine.

Run the reference checks from the repository root:

```sh
node docs/prototypes/flightdeck/scripts/test.mjs
```

The existing hosted Flightdeck Site remains owner-only. Repository access does not confer Site access, and this static export includes no hosting credentials or access-policy implementation.
