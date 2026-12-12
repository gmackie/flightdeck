# Promote Runway to runway.gmac.io

Use the [manual production workflow](../../../.github/workflows/runway-production.yml) on the reviewed main commit of `gmackie/flightdeck`. It dispatches one already cleared deploy leg through `https://runway-delivery-staging.gmac.workers.dev`. Only the registered executor may write the production Worker. The workflow holds no Cloudflare credentials and never builds, publishes, approves or starts a flight.

## Prepare the release

1. Configure the staging controller's Nathan and Gatekeeper registrations, Kanbanger project mapping and read access, Verify service, private OpenApproval clearance bridge and trusted executor. The [executor contract](executor-contract.md) covers version fencing and immutable receipts. Verify that the production environment points exclusively to the `runway-delivery` Worker serving `https://runway.gmac.io`.
2. Protect the GitHub environment `runway-production` with a main-only branch policy and required reviewers. Pin the reviewed values below there. Only the flight ID and approved subject digest are dispatch inputs. Credentials and private registration data stay out of source and workflow inputs.
3. Publish and pin a `runway-launch` plan with a unique deploy leg per environment. Require verification checks for both. Production must directly depend on staging and require manual clearance. Pin the registered repository, exact main SHA, source tree, artifact manifest, configuration and approved Kanbanger specification in the flight.
4. Obtain a successful staging executor receipt for the artifact. A staging bootstrap upload alone supplies no such receipt. Resolve the production binding, acquire a passing Verify verdict, obtain independent manual approval through OpenApproval and grant clearance in Runway. Review the target, epoch and staging receipt bound into the production subject.

| Protected variable                 | Required registration                                                     |
| ---------------------------------- | ------------------------------------------------------------------------- |
| `RUNWAY_WORKSPACE_ID`              | Workspace UUID shared by Runway and Kanbanger                             |
| `RUNWAY_REPOSITORY_ID`             | Exact registered repository ID of the Flightdeck source in Forgejo        |
| `RUNWAY_SPECIFICATION_ID`          | UUID of the approved Flightdeck shaping session mapped to `runway-launch` |
| `RUNWAY_SPEC_REVISION`             | Approved positive decimal revision with no leading zeros                  |
| `RUNWAY_PLAN_REVISION`             | Canonical published plan digest in `sha256:<64 lowercase hex>` form       |
| `RUNWAY_STAGING_ENVIRONMENT_ID`    | Registered staging deployment target                                      |
| `RUNWAY_PRODUCTION_ENVIRONMENT_ID` | Separate registered deployment target for `runway.gmac.io`                |

Supply distinct short-lived staging grants as environment secrets. `RUNWAY_APPLICATION_TOKEN` needs the Runway staging MCP audience and `flightdeck:read flightdeck:write`. `RUNWAY_PDP_TOKEN` needs the Gatekeeper PDP audience and `authzen:evaluate`. Restrict the principal to the approved workspace and required actions `flightdeck.read`, `runway.clearance.read`, `flightdeck.run.dispatch` and `flightdeck.leg.dispatch`. The controller owns the provider credentials and checks the current specification, verdict, policy, approvals and authorization again at dispatch.

## Dispatch and verify

Run **Promote Runway to production** from main. Enter the existing flight ID in `flight` and the production clearance's complete `sha256:` digest in `subject`. The workflow uses `GITHUB_SHA` as the exact source revision. It refuses stale or mismatched grants, plan revisions, bindings and predecessor receipts.

The command reads the immutable flight, confirms the current environment binding and OpenApproval record, then sends only a versioned `dispatch` command. It polls the same operation for up to ten minutes. Both staging and production must have successful, applied, digest-verified executor receipts with the same artifact. Once production is confirmed, the command runs `node scripts/check-staging.mjs --production` without forwarding credentials. The probe checks the production service, assets, sign-in, Nathan discovery and anonymous denial. Keep the release open until it passes.

Use the final JSON summary for the revision, artifact, production subject and receipt digests. Record the flight, operation, provider deployment reference and health result from the protected Runway record in Kanbanger. The public workflow summary omits provider references and registration IDs.

## Recovery

On a lost response or a timeout, inspect the original flight. Rerun the same workflow execution with unchanged inputs, main SHA and protected pins. A ready leg uses the same idempotency key. A running leg is polled. A successful leg skips dispatch and repeats receipt validation and health checks. Historical clearance is evaluated at consumption time. An unresolved effect, changed binding, denied proof or failed operation requires reconciliation in Runway. A failed health check leaves the deployment in place for investigation. Recovery requires its own cleared operation.

For an offline rehearsal, run `node --test test/runway-promotion.test.ts` from `apps/delivery` with Node 24. The test uses synthetic provider evidence and the delivery command reducer. It makes no live requests.
