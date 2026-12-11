# Runway staging deployment and activation

The isolated target is `runway-delivery-staging` in the selected Cloudflare account, distinct from legacy `flightdeck` analytics. A branch-scoped GitHub Actions workflow builds and tests the real Runway delivery Worker using pinned Node/npm dependencies and then deploys its Wrangler config to `https://runway-delivery-staging.gmac.workers.dev`. The workflow requires a repository secret `CLOUDFLARE_API_TOKEN` with narrowly scoped Workers Scripts Write permissions and fails rather than claiming success when missing.

The staging upload config intentionally leaves `NATHAN_RESOURCE`, `NATHAN_CLIENT_ID`, `GATEKEEPER_RESOURCE`, `FLIGHTDECK_GATEKEEPER_RESOURCES`, `VERIFY_ORIGIN`, `OPEN_APPROVAL_ORIGIN`, `EXECUTOR_ADAPTERS` unconfigured. This allows `/health`, `/auth/config`, and the static public login page, but prevents privileged flight mutations, release clearance and protected execution. Workers.dev is enabled on this **staging Worker only**. Never point this branch workflow at production accounts or routes.

A successful staging deploy does **not** mean users can sign in or run builds. To activate:

1. Register `runway-delivery-staging` as Nathan application resource and public PKCE client at exact staging redirect `/auth/callback`.
2. Register separate Gatekeeper PDP resource and enforce actions/Workspace PIP; confirm deployed Gatekeeper `AUTHZEN_PDP_*` configuration.
3. Set `NATHAN_RESOURCE`, `NATHAN_CLIENT_ID`, `GATEKEEPER_RESOURCE`, `FLIGHTDECK_GATEKEEPER_RESOURCES`; install `SESSION_ENCRYPTION_KEY` via Cloudflare secret binding only.
4. Deploy native Verify evidence authority and OpenApproval qualified gate receiver, register service grants and trustworthy producer IDs.
5. Implement/attach a trusted Runway executor BuildDO runtime (separate from the control-plane SQLite DOs). Run a pinned Source fixture through actual physical execution, artifact retention, Verify verdict, and OpenApproval clearance.
6. Add RUM/worker logs and ensure the same operation ID replays after runner/policy failures. Run release gates before production.
7. Promote to a separate production Worker only following a reviewed approval. No existing `flightdeck` service is replaced by staging.

The GitHub staging workflow is manual-only until an account-scoped token is configured; it will not repeatedly fail when unrelated source is pushed. It is a convenience, not a secret source. If no GitHub deployment credential exists, use Cloudflare's account-scoped API or add the secret. Never paste tokens in YAML, artifacts or logs.

## Staging verification

Expect `GET /health` to return `{"service":"runway-delivery","status":"available","configured":false}` and `GET /auth/config` to return `signInReady:false`. A public health response proves only code availability. The use of Node 24, Effect 4 and SQLite Durable Objects is retained. Until Nathan and Gatekeeper are configured, protected read/write requests should return 401/503. Disable staging route if misconfigured rather than adding an authorization bypass.

## Actual account-authorized deployment, December 10, 2026

The GitHub Actions Wrangler deployment job [48688053250](https://github.com/gmackie/flightdeck/actions/runs/48688053250) passed all build and workerd tests but could not upload: `CLOUDFLARE_API_TOKEN` was unavailable. **No API token was disclosed or fabricated.**

The connected, account-authorized Cloudflare API was used to upload the exact **minified, workerd-tested** module produced by [export job 48688603031](https://github.com/gmackie/flightdeck/actions/runs/48688603031), SHA-256 `52df4952cdb5cc602caa56234fe2d19eb113f75d9ebd370ef6ccf36dfc4cb81f` (873,980 bytes). The deployed Worker is `runway-delivery-staging`, version `bfb163f3-6e0f-4de6-bac0-c4c9974690e5`, with SQLite DO classes `DeliveryCoordinator` and `DeliverySessions` and a dedicated Workers.dev address `https://runway-delivery-staging.gmac.workers.dev` (previews disabled).

Because the Cloudflare connector's direct asset upload API doesn't offer the per-session asset JWT header, seven source-identical UI assets were deployed as a distinct, **non-public** `runway-delivery-assets-staging` Worker and bound to the control plane as `ASSETS`. This is the deployed staging exception: the repository's normal Wrangler configuration uses built-in static assets, and future Wrangler deployments will restore the native assets binding. The separate legacy Flightdeck analytics Worker is unaffected.

The deployment is **intentionally locked**: there is no `SESSION_ENCRYPTION_KEY`, registered Nathan application client/resource, qualified Gatekeeper mapping, Verify evidence authority, OpenApproval receiver or trusted executor. The healthy public endpoint proves availability, _not_ authorization, build execution, CI evidence or a ready application. A no-secret HTTP smoke test [workflow](../../../.github/workflows/runway-staging-health.yml) checks health, login assets and negative API/MCP authorization. Preserve these gates while activating trusted providers.

Temporary bundle-export workflow was removed after upload. CI deploy workflow remains available as the recommended future path once an account-scoped GitHub secret is configured.

### Live verification receipt

The account API confirms the deployed Worker is serving version `bfb163f3-6e0f-4de6-bac0-c4c9974690e5` at 100%. [Live HTTP smoke run 48688879871](https://github.com/gmackie/flightdeck/actions/runs/48688879871) passed against the public staging URL: `/health` returned service `runway-delivery`, status `available`, configured `false`; `/auth/config` returned `signInReady:false`; login and appearance/icon assets returned 200; anonymous root redirected to login; anonymous API and MCP both returned 401. The Site is online but login remains disabled by design.
