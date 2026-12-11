# Runway Alchemy adapter qualification scaffold

This isolated Node package prepares verified flight-manifest artifacts and constructs an Alchemy stack for Cloudflare. **It does not deploy.** Its provider planning seam is disabled until upstream dependency and Cloudflare conformance gates are qualified. The default commands use local fixtures; they do not load deployment credentials, read an account, create a state store, or apply resources.

Runway's Worker control plane should dispatch a trusted Node executor for this boundary. The pinned Alchemy runtime uses local files, process services and a child-process spawner; it is not an ordinary Worker library that can simply run in the orchestration Worker. Cloudflare Containers or the private Hetzner fleet can host that executor after qualification.

## Local checks and current qualification

```sh
cd apps/runway-alchemy
npm ci --ignore-scripts --no-audit --no-fund
npm run check
npm run qualify:peers
```

The package is excluded from the root pnpm workspace so this experiment does not upgrade the repository's existing dependencies; the delivery Worker currently pins Effect 4.0.0-rc.113. Use this package's committed npm lockfile. Node 24.11.1 or newer is required; the offline checks were run with Node 24.22.3 and npm 11.21.3.

| Check                                                              | Current result                          | Meaning                                                                                                                      |
| ------------------------------------------------------------------ | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Default `npm ci` resolution, without legacy-peer-deps or overrides | Completes, emits upstream peer warnings | Lockfile is reproducible with the tested npm version; the dependency graph is not qualified                                  |
| `npm run typecheck`                                                | Passes                                  | Reference stack matches published TypeScript APIs                                                                            |
| `npm test`                                                         | 21 offline tests pass                   | Artifact integrity, static module closure, target integrity, native lowering, account guard, cold imports; no provider calls |
| `npm run qualify:peers`                                            | **Fails with `ELSPROBLEMS`**            | Published Distilled rc.23 peers require Effect `~4.1.7`; Alchemy beta.88 requires `~4.2.0`                                   |
| Live Cloudflare upload, state, lifecycle and secret probes         | **Not run**                             | No account/credential approval is implied by local checks                                                                    |
| `planWithAlchemy(...)`                                             | **Rejects `provider_unqualified`**      | No live provider planning currently runs                                                                                     |

Pinned dependencies are `alchemy@2.0.0-beta.88`, `@alchemy.run/cloudflare@2.0.0-beta.88`, `effect@4.2.1`, and `@effect/platform-node@4.2.1`. Effect 4.2.1 also satisfies the provider's resolved `@effect/sql-d1@4.2.1` dependency. Alchemy's exact transitive `@distilled.cloud/*@1.0.0-rc.23` dependencies still declare incompatible Effect 4.1 peers. rc.23 was the latest published Distilled version observed on 2026-12-10; there was no newer compatible published patch to pin. This package contains no peer-range edits, `overrides`, `--legacy-peer-deps`, or hidden qualification success. A CI check must preserve/report the failed peer qualification separately from passing offline tests.

## Boundary and API

The pure entrypoint (`src/index.ts`) does not import Alchemy. It accepts the canonical contract from `packages/delivery/src/flight-manifest.ts`:

```ts
const prepared = await prepareDeployment({
  manifest: sealedManifest, // SealedFlightManifest, verified internally
  environment: trustedMapping, // Server-owned FlightEnvironment snapshot
  legId: "production-leg",
  expectedPlanDigest: reviewedLegPlanDigest,
  artifactRoot: "/executor/verified-build-output",
  bundles: localBundleIndexes,
});

try {
  const { spec, plan } = describeDeployment(prepared);
  // Render a reviewable preview. plan.blockers and dispatchEnabled:false remain.
  await verifyPreparedDeployment(prepared);
} finally {
  await disposePreparedDeployment(prepared);
}
```

`prepareDeployment` derives the leg plan again from the sealed manifest and environment. It never accepts caller-supplied plan content. A matching digest establishes integrity only. It does not establish Verify clearance, source/build provenance, environment ownership, resource readiness, lifecycle approval, or execution authority. Those core blockers remain in every preview, including after local artifact checks.

Successful preparation returns an opaque, process-local handle backed by a private WeakMap. Descriptions are detached copies. Fabricated and disposed handles are rejected. This is an API integrity boundary inside a trusted executor, not a sandbox for code sharing that executor process.

The optional `src/provider.ts` entrypoint adds:

- `createAlchemyStack(handle)`: constructs a cold Effect stack with actual pinned provider declarations. Construction performs no account or state I/O. It must not be evaluated outside the qualified executor path.
- `planWithAlchemy(handle, profile)`: an intentionally disabled future qualification seam. It verifies the snapshot and currently rejects before Alchemy executes. If qualified in a later reviewed change, it will return a bounded summary, never a live provider plan/context that can be applied.

There is no CLI deploy command, `Alchemist.apply` call, apply export, secret-value mutation, arbitrary stack-source import, or customer-code evaluation in this package. Provider planning is not necessarily free of all side effects: Alchemy's Cloudflare state authentication can use a short-lived edge-preview Worker to retrieve its state-store bearer token. A future credentialed plan must be an explicit trusted-executor operation, with state preprovisioned and concurrency fenced.

## Artifact identity and exact upload closure

Non-container `FlightBundle.mediaType` is `application/vnd.runway.artifact-index.v1+json`. Its `digest` hashes the canonical index, not just the entry file:

```json
{
  "schema": "runway.artifact-index/v1",
  "kind": "worker",
  "entrypoint": "entry.js",
  "files": [
    { "path": "entry.js", "digest": "sha256:<64 lowercase hex characters>", "kind": "esm" },
    { "path": "message.txt", "digest": "sha256:<64 lowercase hex characters>", "kind": "text" }
  ]
}
```

`sealArtifactIndex` sorts file records by path, then uses the core canonical JSON digest. The index's `kind` and `entrypoint` must equal its `FlightBundle`. Every file has its own SHA-256. Containers retain the OCI manifest media type and digest, and the approved image mapping must select that exact digest in the destination account's Cloudflare registry.

The bounded upload profile accepts ESM `.js`/`.mjs`, text, data, and `.wasm` module files. It allows at most 512 indexed files per bundle, 32 MiB per file, and 128 MiB across the verified local set. These are adapter limits, not claims about a Cloudflare plan's quotas.

All files must be beneath the directory containing the entrypoint, because Alchemy's pinned prebuilt reader walks `dirname(main)`. File paths cannot contain traversal, absolute paths, glob syntax or symlinks. Every non-container package bundle is supplied exactly once; unreferenced inputs are rejected. Unindexed files in the original build directory are never copied or uploaded.

The adapter statically parses ESM imports and entry exports with `es-module-lexer`. Every relative import must resolve to an exact indexed path; there is no implicit extension resolution. Computed dynamic imports, unresolved package imports and remote module URLs are rejected. Platform imports are bounded to the explicit Cloudflare module allowlist, plus a narrow Node built-in allowlist when the unit declares `nodejs_compat`. Customer modules are never imported or evaluated during verification. This is import-closure and export-name checking, not a JavaScript behavior/type proof.

Verified bytes are copied into a private temporary directory with read-only files and directories. Worker `main` points to that snapshot, and exact `rules` are generated from the index. `bundle:false` disables Alchemy rebundling. The same bytes therefore feed each leg. Original source-directory changes do not alter the snapshot. The snapshot is checked again before provider or state initialization; the trusted executor must keep it inaccessible to untrusted writers until upload completes. Filesystem ownership/modes are not protection against a privileged process with the same authority, and the source root must be supplied by the trusted executor rather than a customer path.

The standalone DO/Workflow module bundles are verified as build-provenance inputs. The actual physical upload is the owning Worker's compiled bundle. Static export-name matching does not prove that a module's logic was assembled faithfully into that Worker; build attestation and Verify must establish that relationship. The adapter never recompiles during promotion.

## Native resource lowering

| Manifest concept        | Exact pinned Alchemy declaration                                                                                                       | Adapter restriction                                                                                       |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Worker deployment unit  | `Cloudflare.Worker(id, { name, main, bundle:false, rules, compatibility:{date,flags}, env, workersDev:false, version:{tag,message} })` | No implicit public workers.dev surface; routes/assets need a later explicit approved contract             |
| Durable Object package  | `Cloudflare.DurableObject(id, { className, storage:"sqlite", containers })`                                                            | Class must be exported by the owning prebuilt Worker; no cross-unit class transfer or migration inference |
| Workflow package        | `Cloudflare.Workflow(id, { className, workflowName })`                                                                                 | Explicit environment-specific account-global physical name; class in owning Worker                        |
| Container package       | `Cloudflare.Container(alias, { schedulingPolicy:"durable_object", image })`, attached to host DO's `containers`                        | Existing Cloudflare registry digest; one image alias per component; no Docker build or push               |
| Existing secret         | `Cloudflare.SecretsStore.Secret.lookup({ storeId, name })`                                                                             | Metadata lookup/native binding only; no secret-value read/create/update in adapter code                   |
| Existing R2/D1/KV/queue | `Bucket.lookup({name})`, `Database.lookup({databaseId})`, `Namespace.lookup({namespaceId})`, `Queue.lookup({queueId})`                 | Approved account mappings; queue is a producer binding                                                    |
| Existing Worker service | `Cloudflare.Worker.lookup({name})`                                                                                                     | External approved name, or actual same-stack Worker resource when managed here                            |

Each Worker unit has an Alchemy namespace, so the same local component labels in different units cannot collide. A same-manifest service binding uses the actual Worker resource and requires a declared `dependsOn`. Units are declared in dependency order. V1 rejects dependency-only edges without an explicit managed service binding rather than pretending declaration order alone enforces provider apply order.

Native DO/Workflow/container and R2/D1/KV/service bindings require `access:"read-write"`; queue producers require `"write"`; secret refs require `"read"`. Native bindings cannot enforce arbitrary narrower RPC/resource capabilities. A read-only R2 intent, for example, is rejected until a separately qualified capability broker exists. The canonical planner can represent broader future intents than this bounded adapter supports.

Secret mappings are `semantics:"mutable-slot"`. A Secrets Store binding selects a store/name, and values can change without changing this manifest or mapping's application revision. `rotationRevision` is Runway metadata, not a provider-immutable secret-value version. No prepared-plan digest claims otherwise.

## Exact destination account and deployment-plane configuration

Pinning `Cloudflare.state({accountId})` alone does **not** pin resource calls: the native resource providers resolve `CloudflareEnvironment` from their credentials. This adapter wraps **both** the provider and state layers in the same prerequisite boundary. Before either initializes, it reverifies artifact bytes, requires exact `CI=true`, and requires `CLOUDFLARE_ACCOUNT_ID` to equal the approved leg's account.

The stack explicitly uses only `Secrets.ProcessEnv()` for deployment-plane configuration. Customer `.env` files do not supply its credentials or account. In the pinned Alchemy source, CI authentication uses environment credentials and does not fall back to a stored profile. Missing credentials therefore fail; a profile name cannot silently redirect an account. The future executor must inject a scoped deployment token itself, keep that process environment fixed for the operation, and observe destination ownership before calling the provider. Token authorization and resource ownership still require independent checks.

`CI=true`, `adopt:false`, and `updateStateStore:false` prevent interactive bootstrap/adoption from being treated as an incidental planning step. They do not turn a credentialed provider plan into a pure function. Runway must retain its ownership epoch, stage fencing, clearance digest and execution receipt checks around any future provider call. The Cloudflare HTTP state store's pinned implementation does not supply a whole-stage lock that replaces Runway's fence.

## Remaining qualification gates

1. Resolve the published Alchemy/Distilled Effect peer conflict without silently rewriting peer ranges. Pass `qualify:peers`, typecheck, cold import and full provider integration checks on the approved pinned graph.
2. Capture the actual uploaded Worker multipart module names, bytes and types and compare them with the sealed index. Offline tests verify the derived rules and local bytes, not a Cloudflare upload receipt.
3. Observe existing state/resources and reject incompatible ownership. Qualify Alchemy's declarative DO exports and existing legacy migration history; class removal, rename, transfer and storage changes require explicit lifecycle decisions. Do not infer a safe rollback across these transitions.
4. Qualify Workflow deployment and in-flight-instance code/binding behavior in a disposable account. Available primary documentation does not establish the exact in-flight secret/version guarantee required here. Use distinct environment-specific Workflow identities; Worker Preview bindings reuse existing Workflows.
5. Verify registry digest existence/access and DO-hosted container rollout behavior. Updating an image alias does not prove existing running containers restarted; collect observed instance/image evidence.
6. Preprovision and qualify the Cloudflare state store and its authentication/secret handling. Check account, state lineage, fence, no accidental bootstrap, and least required token authorization. Secret bindings need runtime probes without exposing values.
7. Add the trusted executor dispatch/apply protocol only after Verify clearance, environment ownership, lifecycle policy and expected state are bound to the plan digest. This package supplies no execution authorization.

## Primary API evidence

Verified release tag `v2.0.0-beta.88` points to commit `2de9f7785a9089e270d93730e3172e7e50094e6c` (tagged 2026-12-03). These source links describe the pinned release, rather than assuming current documentation always matches installed packages:

- [Worker props and `bundle:false`](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/Workers/Worker.ts)
- [Prebuilt reader: exact file bytes, module rules, entry-directory root](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/Workers/Sources/Prebuilt.ts)
- [Durable Object declarations](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/Workers/DurableObject.ts), [Worker DO lifecycle handling](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/Workers/WorkerProvider.ts)
- [Workflow declarations](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/Workflows/Workflow.ts)
- [Container declarations](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/Containers/ContainerApplication.ts), [container provider](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/Containers/ContainerProvider.ts)
- [Secrets Store lookup/native references](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/SecretsStore/Secret.ts)
- [Cloudflare resource account resolution](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/CloudflareEnvironment.ts), [CI authentication precedence](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/alchemy/src/Auth/Resolve.ts)
- [Cloudflare state account pinning/bootstrap/authentication](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/StateStore/State.ts)
- [Programmatic plan API](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/alchemy/src/Alchemist/Operations.ts)
- [Cloudflare Worker Preview resource sharing](https://developers.cloudflare.com/workers/previews/resources/), [DO lifecycle](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/), [container scheduling policy](https://developers.cloudflare.com/containers/configuration/scheduling-policy/)

The lockfile records npm package tarball URLs, integrity hashes, and the incompatible upstream peer requirements. It is part of the qualification evidence, not an assertion that the beta provider is production-ready.
