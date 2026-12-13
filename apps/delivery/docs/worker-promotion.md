# Private Worker promotion

[FLIG-55](https://tasks.gmac.io/gmacko/issue/FLIG-55) moves traffic to an **existing, independently verified** Cloudflare Worker version. The checked-in configuration is disabled. It has no public endpoint, target, provider credential or authority binding. This service cannot bootstrap the Runway controller, upload code, attach domains, run migrations, or qualify a release on its own.

## Installation contract

Use one isolated provider installation and persistent SQLite namespace per physical Worker. Bind each directly to the [private executor](executor-contract.md). The executor reserves the following target IDs and refuses to fall back to the generic provider for the worker prefix.

| Target ID                  | Executor service binding     | Cloudflare script         |
| -------------------------- | ---------------------------- | ------------------------- |
| `worker:atlas:staging`     | `ATLAS_STAGING_PROVIDER`     | `atlas-staging`           |
| `worker:atlas:production`  | `ATLAS_PRODUCTION_PROVIDER`  | `atlas`                   |
| `worker:runway:staging`    | `RUNWAY_STAGING_PROVIDER`    | `runway-delivery-staging` |
| `worker:runway:production` | `RUNWAY_PRODUCTION_PROVIDER` | `runway-delivery`         |

Before enabling a target, establish exclusive deployment authority. The deployment API does not provide conditional mutation. Disable all competing release workflows, direct writers and legacy writers for that script. Verify sole ownership of the writer credential, account and script. Preserve the existing executor JOURNAL and provider PROMOTIONS namespaces, including their singleton names. Never create a second active installation for the same script. A new namespace cannot detect another writer.

Use the approved installation workflow. Keep workers.dev, previews, custom domains and routes disabled. Bind OPEN_APPROVAL_CLEARANCE and provision OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN from the protected secret store on both private services. Only the provider receives CF_DEPLOY_TOKEN. Require scoped deployment and readback authority. Keep credentials outside build inputs, release records, logs and receipts. Restrict access to the executor and provider bindings. Verify private routes and effective permissions independently after installation.

## Release preparation

1. Seal the Worker package using the reviewed [package tooling](../scripts/worker-package.mjs). Retain the same package digest across stages. The trusted uploader must independently verify the stage-specific configuration, migration state, bindings, secrets and static assets, then upload without changing traffic. Set version annotation `workers/message` to `runway:` followed by the full artifact digest. Require the CF_VERSION_METADATA binding.
2. Obtain a separate provider readback of the uploaded bytes and assets in the package layout. Establish the association between that tree, the returned version UUID and the signed upload record in the trusted verifier. A local copy, an annotation or a version ETag alone cannot establish that association. Stop if native evidence is incomplete. Never pass an untrusted checkout as the verifier.
3. Supply a one-row DEPLOY_TARGETS array matching the reviewed executor row. The protected upload record contains `account`, `product`, `stage`, `targetId`, `targetDigest` (Runway canonical digest of the entire approved target row), `environmentId`, `stagingEnvironmentId`, `epoch`, `deployment` (current deployment UUID), `candidateVersion`, `configurationDigest`, `packageDigest` and `version` (native version detail result). Staging uses its own environment ID for both fields. Production requires a different environment, a direct dependency on the staging deployment and manual approval. The target digest pins the published plan, workspace, repository, reader and policy. Keep native version details protected.
4. In the trusted verifier, run the following offline command with Node 24 from apps/delivery. It checks the independent byte tree and metadata and writes a new owner-only file. The check cannot establish the origin of its inputs. Store the resulting pin as PROMOTION through the protected installer. Set STAGE to the reviewed stage and verify that the installed values fit provider binding limits.

```sh
node scripts/promotion-pin.mjs "$PACKAGE" "$READBACK" "$UPLOAD_RECORD" "$TARGETS" "$OUTPUT"
```

Use only the existing Runway flight workflow. Require the current OpenApproval claim and Verify verdict for the exact subject. Check both staging and production receipts, matching artifacts, distinct versions and the product-specific sign-in, policy and integration checks. A provider health receipt alone cannot qualify those journeys.

## Settlement and recovery

The provider persists a target lock and operation before requesting a single 100% deployment. It never automatically resends a write. A later read must confirm the operation marker, immediate predecessor, version, resources and two healthy version-specific samples at least one second apart within 30 seconds. Recheck the active deployment before storing the immutable receipt and incrementing the epoch. Keep the same pin installed until the executor has persisted that receipt.

If submission is interrupted, poll only the existing operation through Runway. A lost response can settle from native readback. Missing evidence, an unexpected deployment or an unhealthy result keeps the target fenced. Stop admissions and reconcile the native deployment ledger with both private journals under independent review. Never clear the lock by rotating installations, changing the pin or replaying a POST. Rollback requires a new reviewed target pin and separately cleared flight for the known-good version. Preserve prior evidence and recheck both health and authorization.

Run `npm run build` followed by `npm run test:worker` to exercise the private executor and provider in workerd. Tests simulate provider and approval responses. Live provider evidence, sole-writer transfer, protected configuration and first installation require independent qualification.
