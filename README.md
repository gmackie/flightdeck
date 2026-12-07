# Flightdeck

Open-source, self-hosted product analytics and behavioral intelligence for Cloudflare.

## Delivery control plane

The additive delivery product lives in [`apps/delivery`](apps/delivery/README.md), with its shared domain engine in [`packages/delivery`](packages/delivery). It provides versioned Flight Plans, exact-input Clearance, durable run/leg state, an authenticated operations UI, Effect 4 APIs and MCP tools. Its staging Worker is separate from the existing analytics Worker. The recovered delivery design reference is preserved alongside the live UI and labeled as simulated data.

See the [delivery setup and validation guide](apps/delivery/README.md) for the current scope, provider contracts and live integration gates. The analytics code, SDKs and deployed resources below remain in place; their Dataflare ownership transfer is a separate migration.

## Remote build platform plan

The [full remote-build platform plan](docs/plans/remote-build-platform/README.md) connects Source, Flightdeck, Verify, agent orchestration, customer-owned Cloudflare execution, private caches, warm runners, MCP, and the responsive build experience. It includes phased qualification gates and a [dependency-linked implementation backlog](docs/plans/remote-build-platform/backlog.json). The plan distinguishes the published control surface from the adapters and production capabilities still to qualify.

## Layout

Design and implementation plans live in [`docs/plans/`](docs/plans/). RFCs live in [`docs/rfcs/`](docs/rfcs/); the lifecycle intelligence RFC (draft) is [`docs/rfcs/lifecycle-intelligence/`](docs/rfcs/lifecycle-intelligence/README.md).

- `apps/` — deployable Cloudflare Workers (planned)
- `packages/` — the SDKs and CLI published to npm: [`@flightdeckhq/worker`](packages/worker), [`@flightdeckhq/browser`](packages/browser), [`@flightdeckhq/schema`](packages/schema) and [`@flightdeckhq/create`](packages/create-flightdeck); releasing: [`docs/operations/releasing.md`](docs/operations/releasing.md)
- [`packages/lifecycle`](packages/lifecycle) — standalone object-centric lifecycle replay and process metrics (`@flightdeckhq/lifecycle`), with no schema or ingestion dependency
- [`@flightdeckhq/lifecycle-insights`](packages/lifecycle-insights) — standalone aggregate-only lifecycle alert evaluation and descriptive variant comparisons; integration is not implemented
- `examples/` — example integrations (planned)
- `skills/` — agent skills for instrumenting Worker apps with Flightdeck (backend, frontend, fleet rollout); see [`skills/README.md`](skills/README.md)

## License

MIT; see [`LICENSE`](LICENSE).

Draft lifecycle + MCP integration provenance, checks and release gates: [integration matrix](docs/operations/lifecycle-mcp-integration.md).
