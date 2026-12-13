# Runway staging deployment and activation

The isolated target is `runway-delivery-staging` in the selected Cloudflare account, distinct from legacy `flightdeck` analytics. Use the [manual Forgejo workflow](../../../.forgejo/workflows/runway-staging-deploy.yml) at the reviewed main revision to build, test and publish the staging Worker. It requires the current deployment UUID and compares the uploaded version to the single fully active version before checking live HTTP. The separate [read-only smoke workflow](../../../.forgejo/workflows/runway-staging-health.yml) can check the running service without credentials.

The staging upload config intentionally leaves `NATHAN_CLIENT_ID`, `GATEKEEPER_RESOURCE`, `FLIGHTDECK_GATEKEEPER_RESOURCES`, `VERIFY_ORIGIN`, `OPEN_APPROVAL_ORIGIN`, `EXECUTOR_ADAPTERS` unconfigured. This allows `/health`, `/auth/config`, and the static public login page, but prevents privileged flight mutations, release clearance and protected execution. Workers.dev is enabled on this **staging Worker only**. Never point this staging workflow at production accounts or routes.

A successful staging deploy does **not** mean users can sign in or run builds. To activate:

1. Register `runway-delivery-staging` as Nathan application resource and public PKCE client at exact staging redirect `/auth/callback`.
2. Register the dedicated Gatekeeper PDP client and resource described below. Confirm the stage-specific directory mapping and policy.
3. Set `NATHAN_RESOURCE`, `NATHAN_CLIENT_ID`, `GATEKEEPER_RESOURCE`, `FLIGHTDECK_GATEKEEPER_RESOURCES`; install `SESSION_ENCRYPTION_KEY` via Cloudflare secret binding only.
4. Deploy native Verify evidence authority and OpenApproval qualified gate receiver, register service grants and trustworthy producer IDs.
5. Implement/attach a trusted Runway executor BuildDO runtime (separate from the control-plane SQLite DOs). Run a pinned Source fixture through actual physical execution, artifact retention, Verify verdict, and OpenApproval clearance.
6. Add RUM/worker logs and ensure the same operation ID replays after runner/policy failures. Run release gates before production.
7. Use the [production controller](production-promotion.md) for release flights. The public staging controller only handles sandbox operations. No existing `flightdeck` service is replaced by staging.

Keep `RUNWAY_STAGING_ENABLED` unset until main protection, independent review, isolated staging credentials, approved runner access and exclusive writer ownership are verified. Confirm the target account in `RUNWAY_STAGING_CLOUDFLARE_ACCOUNT_ID` and provide a dedicated least-privilege `RUNWAY_STAGING_CLOUDFLARE_API_TOKEN` only through protected delivery. Never provide this credential to PR jobs or the production promotion workflow. Set `RUNWAY_STAGING_ENABLED=true` only for an authorized installation. Disable it before handing staging to the Runway executor. Reconcile the original deployment before any retry or rollback.

## Private Gatekeeper activation

The anonymous staging profile has no Gatekeeper binding. Its public health, OAuth discovery and login assets remain available. It rejects bearer and session access before requesting a grant. Production and standalone installations retain separate configuration.

After [GATE-24](https://tasks.gmac.io/gmacko/issue/GATE-24) installation, verify that both private Workers are isolated and have no public routes. Record the exact `GatekeeperStagingPdp` staging stack outputs in the protected Forgejo variable `GATEKEEPER_STAGING_WORKERS` as a JSON object with distinct `atlas` and `runway` Worker names. Keep secrets and directory client configuration in Gatekeeper. Set these Forgejo variables from the reviewed registrations.

| Variable                           | Value                                                                                                          |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `RUNWAY_STAGING_NATHAN_CLIENT_ID`  | Staging application PKCE client with callback `https://runway-delivery-staging.gmac.workers.dev/auth/callback` |
| `RUNWAY_STAGING_PDP_CLIENT_ID`     | Separate staging PDP PKCE client with the same callback and only `authzen:evaluate`                            |
| `RUNWAY_STAGING_PDP_AUDIENCE`      | `https://gatekeeper-runway-stg.gmac.io/mcp`                                                                    |
| `RUNWAY_STAGING_DELIVERY_RESOURCE` | `runway-delivery-e3d5ca9f-afaa-4276-8b8b-494eeaa80457` for the reviewed workspace                              |

Set `RUNWAY_STAGING_SIGN_IN_READY=true` only after installing the session key and verifying the Gatekeeper policy release. The deploy job checks the selected Runway Worker's public registration fields via Cloudflare's script settings endpoint. It creates a temporary staging-only Wrangler config and checks both Nathan authorization requests. Missing read permission or mismatched metadata stops deployment. Each staging decision also checks AuthZEN discovery over the private binding before forwarding the PDP grant. The audience hostname requires no public DNS.

The initial policy allows only `flightdeck.read`. Verify a known plan or flight with both grants for the same principal. Check denial of list, writes, mismatched workspace and revoked access, then inspect the Gatekeeper ledger. Broader action policies and separate release approvals are required before dispatch.

To disable access, restore `RUNWAY_STAGING_SIGN_IN_READY=false`, reconcile the current deployment ID and deploy the anonymous profile. Verify that `GATEKEEPER` is absent, `/auth/start` returns 503 and protected requests fail. Preserve the ledgers and revoke affected staging grants. Never substitute the shared console.

## Staging verification

Expect `GET /health` to return `{"service":"runway-delivery","status":"available","configured":false}` and `GET /auth/config` to return `signInReady:false`. A public health response proves only code availability. The use of Node 24, Effect 4 and SQLite Durable Objects is retained. Until Nathan and Gatekeeper are configured, protected read/write requests should return 401/503. Disable staging route if misconfigured rather than adding an authorization bypass.

## Actual account-authorized deployment, December 10, 2026

The GitHub Actions Wrangler deployment job [48688053250](https://github.com/gmackie/flightdeck/actions/runs/48688053250) passed all build and workerd tests but could not upload: `CLOUDFLARE_API_TOKEN` was unavailable. **No API token was disclosed or fabricated.**

The connected, account-authorized Cloudflare API was used to upload the exact **minified, workerd-tested** module produced by [export job 48688603031](https://github.com/gmackie/flightdeck/actions/runs/48688603031), SHA-256 `52df4952cdb5cc602caa56234fe2d19eb113f75d9ebd370ef6ccf36dfc4cb81f` (873,980 bytes). The deployed Worker is `runway-delivery-staging`, version `bfb163f3-6e0f-4de6-bac0-c4c9974690e5`, with SQLite DO classes `DeliveryCoordinator` and `DeliverySessions` and a dedicated Workers.dev address `https://runway-delivery-staging.gmac.workers.dev` (previews disabled).

Because the Cloudflare connector's direct asset upload API doesn't offer the per-session asset JWT header, seven source-identical UI assets were deployed as a distinct, **non-public** `runway-delivery-assets-staging` Worker and bound to the control plane as `ASSETS`. This is the deployed staging exception: the repository's normal Wrangler configuration uses built-in static assets, and future Wrangler deployments will restore the native assets binding. The separate legacy Flightdeck analytics Worker is unaffected.

The deployment is **intentionally locked**: there is no `SESSION_ENCRYPTION_KEY`, registered Nathan application client/resource, qualified Gatekeeper mapping, Verify evidence authority, OpenApproval receiver or trusted executor. The healthy public endpoint proves availability, _not_ authorization, build execution, CI evidence or a ready application. A no-secret HTTP smoke test [workflow](../../../.forgejo/workflows/runway-staging-health.yml) checks health, login assets and negative API/MCP authorization. Preserve these gates while activating trusted providers.

The temporary bundle-export workflow was removed after upload. The staging release process now uses the protected Forgejo workflow above.

### Live verification receipt

The account API confirms the deployed Worker is serving version `bfb163f3-6e0f-4de6-bac0-c4c9974690e5` at 100%. [Live HTTP smoke run 48688879871](https://github.com/gmackie/flightdeck/actions/runs/48688879871) passed against the public staging URL: `/health` returned service `runway-delivery`, status `available`, configured `false`; `/auth/config` returned `signInReady:false`; login and appearance/icon assets returned 200; anonymous root redirected to login; anonymous API and MCP both returned 401. The Site is online but login remains disabled by design.

## Updating staging

The reviewed Worker uses native assets, the `linear-clone-beta` Kanbanger service binding and the additional SQLite fleet coordinator. Preserve both existing namespaces and the migration history. Check the deployed tag before uploading. A change from delivery-v1 to runway-fleet-v1 is additive. Keep session encryption material in the secret binding across updates.

Keep `RUNWAY_HOSTED_STAGE=staging`, the exact workers.dev origin, staging Nathan issuer and resource, and `https://beta.tasks.gmac.io` together. The Worker rejects mixed identities and withholds the version header when they disagree. Verify that any previously installed production credentials have been removed from staging before upload. Wrangler can retain secrets across releases.

The Forgejo variable `RUNWAY_STAGING_KANBANGER_PLAN_PROJECTS` sets `KANBANGER_STAGING_PLAN_PROJECTS` on the Worker. Supply JSON such as `{"beta-workspace":{"runway-launch":"beta-project"}}` with real beta IDs, and configure the separate `KANBANGER_STAGING_READ_TOKEN` secret on the staging Worker. The Forgejo variable `RUNWAY_STAGING_ENVIRONMENT_IDS` passes through to the Worker as JSON such as `{"beta-workspace":["sandbox-target"]}`. Empty registrations deny plan acceptance and deployment respectively. The staging executor must independently restrict physical targets to the sandbox and hold only sandbox credentials. Operations already submitted remain readable for reconciliation.

Set RUNWAY_STAGING_SOURCE_WORKSPACE_ID independently. Supply the previously reviewed staging deployment ID when dispatching the workflow. If another release is active, reconcile its changes before proceeding. The workflow validates the workspace, source, Forgejo origin and two SHA-256 hashes in RUNWAY_STAGING_CATALOG_PIN. Deploying that pin configures which snapshots may be imported. The actual files remain private. After registration, require a Nathan operator grant and Gatekeeper permission for runway.catalog.import before using the import CLI. Grant runway_catalog_read with flightdeck:read for MCP discovery when tool policy is enforced.

Use `node scripts/check-staging.mjs` for the staging probe. The workflow checks the exact version UUID returned by Wrangler against the version serving 100% of traffic and passes that UUID in `RUNWAY_EXPECTED_VERSION`. The Worker reports Cloudflare's `CF_VERSION_METADATA.id` in the uncached `x-runway-version` header on `/health`. Set `RUNWAY_STAGING_SIGN_IN_READY=true` once both authorization flows are configured. The probe checks the login page, browser assets, protected API, catalog reads and writes, and MCP. Use `node scripts/check-staging.mjs --production` for the production probe. It requires sign-in and checks the production issuer and callback regardless of staging settings. Use `--check-registrations` with either target to validate both OAuth resources before enabling sign-in.

The production Wrangler environment defines the runway-delivery service at https://runway.gmac.io and has no workers.dev or preview routes. Production promotion requires a qualified staging flight and current clearance. The analytics deployment in the root ForgeGraph configuration belongs to a different service.
