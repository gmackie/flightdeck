# Prepare a Worker release offline

Use Node 24 from `apps/delivery`. Start with an isolated, clean build of the reviewed revision. Runway uses `npm run build` in the delivery app. Atlas uses `npm run build:cloudflare -- --mode staging` in the Atlas repository. Keep the input tree quiescent and the release directory private, outside both checkouts. The command reads build outputs without evaluating code, contacting providers or applying migrations.

Supply a private pins file from the trusted build record. Use the exact fields below, a full 40- or 64-hex Git revision and lowercase SHA-256 digests. The tool checks shape and binds these claims to the bytes. Verify must independently establish their provenance.

```json
{
  "workspaceId": "<workspace>",
  "systemId": "<catalog-system-id>",
  "source": {
    "repositoryId": "<registered-repository>",
    "revision": "<full-git-revision>",
    "treeDigest": "sha256:<source-tree-digest>"
  },
  "build": {
    "id": "<build-id>",
    "recipeDigest": "sha256:<recipe-digest>",
    "toolchainDigest": "sha256:<toolchain-digest>"
  }
}
```

```sh
node scripts/worker-package.mjs pack runway . "$RUNWAY_PINS" "$RELEASES/runway"
node scripts/worker-package.mjs pack atlas "$ATLAS_ROOT" "$ATLAS_PINS" "$RELEASES/atlas"
node scripts/worker-package.mjs verify "$RELEASES/runway" "$APPROVED_RUNWAY_DIGEST"
node scripts/worker-package.mjs verify "$RELEASES/atlas" "$APPROVED_ATLAS_DIGEST" "$READBACK_TREE"
node --test test/worker-package.test.ts
```

Each destination must be new. Keep the entire directory in protected, immutable artifact storage. The CLI prints the flight Artifact digest, file counts and verification flags. For independent verification, get the expected digest from the reviewed flight. Never trust a digest obtained only from downloaded bytes.

| Package member        | Runway input                                                                                  | Atlas input                                                              |
| --------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `modules/`            | Wrangler `build/worker.js` and compiled modules                                               | Cloudflare Build Output v1 `workers/default/bundle/index.js` and modules |
| `assets/`             | Staged `.assets/` including prototype                                                         | Same output's `assets/`                                                  |
| `migrations/`         | Ordered SQLite Durable Object steps from `wrangler.jsonc` in canonical `durable-objects.json` | Unmodified, sequential `migrations/NNNN_name.sql` files                  |
| `worker-package.json` | Sealed flight, Worker and shared class indexes, companion metadata                            | Sealed flight, Worker index, companion metadata                          |

The canonical `runway.flight-manifest/v1` seals module indexes using `runway.artifact-index/v1`. Its build ID is the canonical SHA-256 of the `runway.worker-package/v1` release descriptor, including the original build ID, asset paths, migration paths, exact sizes and byte digests. Runway classes share the compiled module. Only `modules/` is a module upload source. Pass each index to the [Alchemy verifier](../../runway-alchemy/README.md) with `directory: "modules"` and `bundleId: index.kind` for static import and export checks. Source maps, Wrangler's timestamped README and raw environment configuration stay outside the package. The packer assumes reviewed, credential-free build output. It does not scan payloads for secrets.

## Preconditions for an executor

The optional readback tree must contain exactly the three payload directories above. The verifier compares every path and byte against the independent pin. A local comparison leaves `providerStateVerified` and `dispatchEnabled` false.

Before mutation, recheck the retained artifact and [executor contract](executor-contract.md), target ownership and epoch, stage-specific bindings, secrets, routes, asset handling and schedule. Require the recorded D1 migration history or Durable Object tag to match an approved prefix. Reconcile any unknown state before attempting a change. A successful receipt still requires the real operation ID, provider version, exact module and asset inventories, migration readback and a verified health window. A new build or changed byte requires fresh evidence.
