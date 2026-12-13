# Promote Runway to runway.gmac.io

Use the [manual production workflow](../../../.forgejo/workflows/runway-production.yml) on the reviewed main commit of `gmackie/flightdeck`. It dispatches one cleared deploy leg through the production controller at `https://runway.gmac.io`. Only the registered executor may write the production Worker. The workflow has read-only Forgejo access, holds no Cloudflare credentials and cannot create a flight, a clearance or a receipt.

## First installation

This workflow requires an existing controller. Before the first self-managed release, use an independently reviewed production installation with its own deployment authorization and recorded health evidence. The public staging controller has no authority to bootstrap production.

1. Install the reviewed production controller on `https://runway.gmac.io` with the generated [private production policy](#private-production-policy) profile. Complete the [required service registrations](../README.md#staging-configuration-and-deployment-gates) and give the production controller its own durable namespaces. The checked-in defaults alone leave privileged delivery unavailable.
2. Keep the controller reachable throughout deployment and readback. For a separate installation behind the same origin, route `/.well-known/oauth-protected-resource/mcp` and the protected workspace API (including the entire flight subtree) to that controller and route the public application and `/health` to the production application. Preserve the original host, flight state, approval claims and operation journal across updates. An installation serving both roles must preserve those records during its own release.
3. Check that anonymous discovery returns the exact resource `https://runway.gmac.io/mcp`, sole authorization server `https://id.gmac.io/mcp-oauth` and both Flightdeck scopes. Verify that unauthenticated flight reads fail, then use the separately registered production grants to read the intended workspace. Confirm that the executor can target both registered environments with isolated credentials. Keep the production route and grants off workers.dev.
4. Record the bootstrap revision, authority, Worker version, deployment ID, target configuration and verification before enabling self-managed promotion. The workflow cannot install or repair its own missing authority.

## Private production policy

The checked-in production profile has no Gatekeeper service, origin, grants or workspace resource mapping. It cannot initiate sign-in or accept grants. A separately reviewed installation supplies `RUNWAY_PRODUCTION_PDP` as a protected JSON object with these eight string fields.

| Field                        | Required evidence                                                                                                                                   |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `service`, `versionId`       | Exact private Gatekeeper Worker name and reviewed UUID serving all traffic                                                                          |
| `origin`                     | Dedicated HTTPS origin under `gmac.io` with a distinct `runway` label segment. Its `/mcp` URL is the registered audience. Keep the service private. |
| `workspaceId`, `resourceId`  | Hosted Runway workspace and the approved delivery resource                                                                                          |
| `tenant`                     | Registered Gatekeeper tenant mapped to Nathan application `flightdeck`, distinct from the workspace                                                 |
| `appClientId`, `pdpClientId` | Separate production Nathan public clients for Runway and its PDP                                                                                    |

From `apps/delivery`, the independent installation runner runs `node scripts/production-config.mjs` with read-only Cloudflare access through `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. Require visibility into Workers, domains and routes on all account zones. The check refuses workers.dev, previews, custom domains and Worker routes in the visible inventory. The reviewed version must advertise `PRODUCTION_PRODUCT=runway` and `PRODUCTION_RESOURCE_ID` matching the registration. It must contain the exact AuthZEN audience and allowed client, one production Nathan provider, the tenant-bound Nathan PIP and its directory secret binding. The reader checks metadata only. Separately verify private access, tenant denials, revocation, active policies and the actual application and PDP registrations before release.

Use a fresh private build directory for each run. The script writes an exclusive mode 0600 `.wrangler-production.json` in the app directory. Use its explicit `--env production` profile for the independent installation after approval, then remove the temporary file. The file excludes provider credentials. Provision runtime secrets separately through the approved installation workflow. The service binding follows the Worker name, so repeat readback before and after installation and whenever either Worker changes. Every policy check verifies anonymous AuthZEN discovery over that binding before sending a grant.

If readback or health fails, stop admissions and reconcile the affected flight. Restore the last independently approved, verified private profile or keep sign-in disabled. Do not repoint the controller to a shared console.

## Private delivery services

The installation command also requires the protected JSON variable `RUNWAY_PRODUCTION_SERVICES`. Supply exactly four keys. The `releaseProfile` is the approved 64-character lowercase hexadecimal Gatekeeper release profile digest. Each of `verify`, `approval` and `executor` contains the independently reviewed private Worker `service`, its UUID `versionId` and `bindingsDigest`. Compute the digest with Runway's canonical SHA-256 over the ordered `resources.bindings` array from that version. Include the `sha256:` prefix. Keep the source metadata private. Verify the reviewed identities and actual permission grants independently before accepting these pins.

The generator checks the private deployment of each service and requires a release role distinct from the reader. It binds the Verify `RunwayVerdicts` and OpenApproval `RunwayClearanceBridge` entrypoints and the executor. It derives policy and adapter registrations from the executor's four registered Worker targets for the Atlas and Runway launch plans. Each pair must share a plan and build inputs, reference the same Verify targets and require a direct staging predecessor for the manual production leg. The controller must trust the same clearance bridge as the executor.

Provision a dedicated session key, scoped Kanbanger read access, current paired Verify grants with renewal, and the private bridge credential through the protected installer. The generated file contains none of those secrets. Repeat the readback after installation. Version metadata cannot establish independent reviewer authorization, exclusive target ownership, credential rotation or a live verdict. Exercise all four private provider connections and test denial and revocation before first dispatch.

## Prepare the release

1. Configure the production controller's Nathan and Gatekeeper registrations, production Kanbanger project mapping and read access, Verify service, private OpenApproval clearance bridge and trusted executor. The [executor contract](executor-contract.md) covers version fencing and immutable receipts. Verify that the production environment points exclusively to the `runway-delivery` Worker serving `https://runway.gmac.io`.
2. Use the Forgejo repository at `https://git.forgegraf.com/gmackie/flightdeck`. Require main-only execution and independent reviewer approval for `runway-production`. Verify that the installation can enforce both restrictions before provisioning grants. The workflow environment label alone cannot establish these protections. Keep production grants inaccessible to PRs and other branches. Leave `RUNWAY_PRODUCTION_ENABLED` unset until protection, private bindings, controller bootstrap and grant isolation are independently verified. Set it to `true` only in the approved release configuration. Pin the reviewed values below there. Only the flight ID and approved subject digest are dispatch inputs. Credentials and private registration data stay out of source and workflow inputs.
3. Publish and pin a `runway-launch` plan with a unique deploy leg per environment. Require verification checks for both. Production must directly depend on staging and require manual clearance. Pin the registered repository, exact main SHA, source tree, artifact manifest, configuration and approved Kanbanger specification in the flight.
4. Use the production controller to execute both legs of the same flight. Its staging leg targets the isolated staging Worker and must return a successful executor receipt for the artifact. A staging bootstrap upload or a separate flight in the beta controller cannot satisfy this dependency. Resolve the production binding, acquire a passing Verify verdict, obtain independent manual approval through OpenApproval and grant clearance in Runway. Review the target, epoch and staging receipt bound into the production subject.

| Protected variable                 | Required registration                                                     |
| ---------------------------------- | ------------------------------------------------------------------------- |
| `RUNWAY_WORKSPACE_ID`              | Workspace UUID shared by Runway and Kanbanger                             |
| `RUNWAY_REPOSITORY_ID`             | Exact registered repository ID of the Flightdeck source in Forgejo        |
| `RUNWAY_SPECIFICATION_ID`          | UUID of the approved Flightdeck shaping session mapped to `runway-launch` |
| `RUNWAY_SPEC_REVISION`             | Approved positive decimal revision with no leading zeros                  |
| `RUNWAY_PLAN_REVISION`             | Canonical published plan digest in `sha256:<64 lowercase hex>` form       |
| `RUNWAY_STAGING_ENVIRONMENT_ID`    | Registered staging deployment target                                      |
| `RUNWAY_PRODUCTION_ENVIRONMENT_ID` | Separate registered deployment target for `runway.gmac.io`                |

Supply distinct short-lived production grants as environment secrets. `RUNWAY_PRODUCTION_APPLICATION_TOKEN` needs the `https://runway.gmac.io/mcp` audience and `flightdeck:read flightdeck:write`. `RUNWAY_PRODUCTION_PDP_TOKEN` needs the Gatekeeper PDP audience and `authzen:evaluate`. Restrict the principal to the approved workspace and required actions `flightdeck.read`, `runway.clearance.read`, `flightdeck.run.dispatch` and `flightdeck.leg.dispatch`. The controller owns the provider credentials and checks the current specification, verdict, policy, approvals and authorization again at dispatch.

## Dispatch and verify

Run **Promote Runway to production** from main. Enter the existing flight ID in `flight` and the production clearance's complete `sha256:` digest in `subject`. The workflow uses Forgejo’s compatibility variable `GITHUB_SHA` as the exact source revision. It refuses stale or mismatched grants, plan revisions, bindings and predecessor receipts.

The command checks production discovery before sending any grants. It reads the pinned flight and checks the staging Worker’s public `/health` version against its receipt before a new dispatch. The staging request is anonymous. It confirms the current environment binding and OpenApproval record, then sends only a versioned `dispatch` command. It polls the same operation for up to ten minutes. Both staging and production must have successful, applied, digest-verified executor receipts with the same artifact. Both receipts must carry JSON `details` with `phase: "verified"` and distinct Cloudflare Worker version UUIDs in `cloudflareVersionId`. The provider deployment reference is a separate identifier. Once production is confirmed, the command runs `node scripts/check-staging.mjs --production` with only `RUNWAY_EXPECTED_VERSION` in its environment. The probe requires `x-runway-version` to match the production receipt exactly and checks the production service, assets, sign-in, Nathan discovery and anonymous denial. Keep the release open until it passes.

Use the final JSON summary for the revision, artifact, production subject and receipt digests. Record the flight, operation, provider deployment reference and health result from the protected Runway record in Kanbanger. The public workflow summary omits provider references and registration IDs.

## Recovery

On a lost response or a timeout, inspect the original flight. Rerun the same workflow execution with unchanged inputs, main SHA and protected pins. A ready leg uses the same idempotency key. A running leg is polled. A successful leg skips dispatch and repeats receipt validation and health checks. Historical clearance is evaluated at consumption time. An unresolved effect, changed binding, denied proof or failed operation requires reconciliation in Runway. A failed health check leaves the deployment in place for investigation. Recovery requires its own cleared operation.

For an offline rehearsal, run `node --test test/runway-promotion.test.ts` from `apps/delivery` with Node 24. The test uses synthetic provider evidence and the delivery command reducer. It makes no live requests.
