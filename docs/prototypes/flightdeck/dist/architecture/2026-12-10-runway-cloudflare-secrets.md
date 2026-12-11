# Runway: Cloudflare-native secrets for flight legs

Status: implementation roadmap and provider constraints. Verified December 10, 2026. Complements the [flight manifest plan](2026-12-10-runway-flight-manifests.md) and [ForgeGraph replacement plan](2026-12-10-runway-forgegraph-replacement.md).

The human/agent entry point is specified in the [secure intake plan](2026-12-10-runway-secret-intake.md): provider-side mint-and-store, protected human entry, reference-only agent operations, separate policy inspection and explicit custody/recovery states. The [protected credential intake contract](2026-12-10-runway-protected-credential-intake.md) defines the host-independent surface and proposed source-reference transfer. Credential bytes bypass ordinary model/tool transcripts. No live intake provider or reference-transfer route is enabled.

## Outcome and current boundary

A flight promotes the same immutable artifact bundles through its legs. Each destination supplies its own resource bindings and secret references. Building, reviewing, or inspecting a flight must never require revealing the credentials that its deployed applications will use.

Runway owns the reference mapping, authorization, readiness checks, rotation history, and recovery policy. Cloudflare stores application secret values. Alchemy renders native bindings from reviewed references. Source records code identity; Verify evaluates evidence against the exact manifest, destination, and plan; Runway applies and observes the authorized deployment.

| Layer | Status in this increment | What it does not establish |
| --- | --- | --- |
| Provider research | Verified against the primary sources below | Account inventory, credentials, working integrations, or live readiness |
| Manifest and leg contract | Strict parsers, canonical digests, and registered-environment read-only previews | Secret creation, resolved values, provider writes, grants, or deploy authority |
| Native Alchemy integration | Verified provider lookup API; adapter integration proposed | An installed, qualified production deployment executor |
| Secret lifecycle | Proposed provisioning, rotation, drift detection, and retirement service | A deployed vault, key-management service, or completed ForgeGraph cutover |
| Runtime guarantees | Documented behavior plus explicit qualification gates | Untested propagation, in-flight Workflow behavior, or rollback success |

No production secret mutation is authorized merely because a reference-shaped request validates. The implementation must keep unavailable capabilities explicit until the provider adapter and its evidence paths are connected.

## Provider facts that shape the design

### Mutable references and account boundaries

Cloudflare Secrets Store is account scoped and currently in beta. Its documented allowance is one store and 100 production secrets per account; values are strings up to 65,536 bytes. Management APIs and the dashboard do not return a previously stored value, although an associated runtime service can consume it. Local Wrangler stores are unencrypted and must contain test values only. [Manage account secrets](https://developers.cloudflare.com/secrets-store/manage-secrets/)

A Worker binding selects `store_id` and `secret_name` and exposes asynchronous `get()`. The binding and secret-edit API inspected on the verification date expose no immutable value-version selector. Updating that secret changes an external mutable slot; an old Worker binding still names the same slot. A digest of a mapping therefore freezes reference metadata, not the referenced value. No exact update-to-read latency or cache guarantee was established. [Workers integration](https://developers.cloudflare.com/secrets-store/integrations/workers/) · [Edit Secret API](https://developers.cloudflare.com/api/secrets-store/secrets/methods/edit/)

Namespaces inside one account are policy partitions. Use separate accounts where production must be isolated from another environment's privileged deployer. Every mapping must bind workspace, project, environment, account, store, secret identity, and actual consuming Worker. No native cross-account secret binding was verified; use destination-owned references. Promoting code never copies credentials between accounts by default. The registered-environment planner rejects duplicate physical Workers, mutable resource identities, Alchemy stack/stage ownership, and Secrets Store references within the same account across its registrations. Reusing an immutable Container image is allowed. Intentional mutable-resource sharing requires a future explicit policy; it is not inferred from matching names.

### Binding authority is broader than metadata access

Cloudflare's human Secrets Store Deployer role can attach secrets without editing their values. API tokens have a different boundary: Read permits metadata access; Edit is required to bind and also allows create, update, duplicate, and delete. The secret must additionally allow the consuming service, such as `workers`. [Secrets Store access control](https://developers.cloudflare.com/secrets-store/access-control/)

Runway's deploy broker must enforce a narrower capability while retaining the broader provider credential. Keep that credential out of build jobs, arbitrary package scripts, browser payloads, and agent tools. A store/name convention cannot prevent a privileged writer in the same account from changing a value.

## Manifest, environment, and capability contracts

The current environment-neutral manifest declares secret binding names, logical targets, consuming Worker units, and read access. The target requirement contract also records purpose, required or optional status, expected format, and supported rotation behavior; those policy extensions remain proposed. It contains no provider credential, secret value, value-derived hash, encrypted value payload, or arbitrary secret resource properties. Low-entropy values can be guessed from hashes; hashes are not a safe substitute for references.

The leg selects a server-owned environment registration and an immutable binding snapshot. The snapshot records the full isolation tuple, logical requirement to provider-reference mapping, configuration/policy revision, observed provider metadata, and generation label where applicable. Its digest identifies the mapping. The UI must call it a mapping revision, never a secret-value version.

Public REST and MCP inputs select registered environments and manifest identities. They cannot nominate an arbitrary provider endpoint, account, store, secret, runtime consumer, or deployment credential. Closed schemas and authorization against the registered mapping are required; scanning strings for words such as `password` is not an authorization or data-loss boundary.

The future execution grant binds principal, permitted operation, physical target, manifest digest, mapping digest, reviewed plan digest, state revision, ownership epoch, expiry, and replay protection. Durable records hold a grant reference and audit identity, never its bearer value. Validate current permission and target fencing at the mutation boundary; an expired or superseded flight cannot apply a previously accepted plan.

Readiness observations contain existence, consuming scope, provider status, freshness, runtime probe result, and deployment identity. A successful metadata check does not prove the credential works. A caller may inspect only environments and metadata that its workspace policy permits.

## Alchemy integration

The verified baseline is Alchemy `2.0.0-beta.88`, source commit `2de9f7785a9089e270d93730e3172e7e50094e6c`. Use the reference-only lookup:

```ts
Cloudflare.SecretsStore.Secret.lookup({ storeId, name })
// The provider also supports lookup({ storeId, secretId }).
```

This reads metadata during plan/deploy, does not manage the secret lifecycle, and emits the native binding without fetching its value. In contrast, managing `Secret(..., { value: Redacted<string> })` updates the same secret ID when a value changes. That resource form is not immutable generation pinning. Pin the tested provider version and validate emitted account, store, name, scope, and host identity against the selected snapshot. [Pinned provider source](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/SecretsStore/Secret.ts)

Alchemy state includes resource inputs and outputs. Its Cloudflare backend uses a Worker and SQLite Durable Object, with a bearer token and state encryption key in Secrets Store. Provision this backend ahead of CI: a missing backend fails with `CI=true`. Bind the intended account, stack, and stage explicitly. `Redacted` alone is not client-side encryption; Alchemy supports a separate `StateEncryption` layer, including passphrase encryption. CI credential resolution itself requires Secrets Store Write. [State store](https://alchemy.run/state-store/) · [CI](https://alchemy.run/environments/ci/)

Application values should not enter Alchemy state at all: the deployment adapter handles references, while a separate trusted provisioning capability handles writes. State encryption protects infrastructure credentials that legitimately exist there; it does not replace scoped access or justify embedding application secrets in a plan. A Cloudflare-native custom key broker is future work, not an assumed provider KMS feature.

## Runtime and isolation matrix

| Component | Binding owner and consumption | Rotation and recovery requirement |
| --- | --- | --- |
| Worker | Host Worker has per-Worker secrets or Secrets Store bindings | Stage the relevant Worker version or prove runtime access to the selected store generation |
| Durable Object | Uses its host Worker's `env`; persistent object storage is separate | Track host deployment and active objects; never persist credentials in object storage |
| Workflow | Uses its host Worker's `env`; steps can retry and persist results | Fetch inside the consuming step; never return credentials as step output; qualify behavior across sleep and deployment |
| Container | Controller reads bindings and passes values when starting the process | Restart or roll affected instances, then observe readiness; a running process retains its startup environment |

`env` is available on Worker, DurableObject, and Workflow entrypoint classes. Listing those classes as separate manifest components does not create a per-class secret authorization boundary. Use separate host Workers if their code must not share the same capabilities. [Bindings API](https://developers.cloudflare.com/workers/runtime-apis/bindings/)

The Container behavior above is documented for the Durable Object-managed pattern using `ctx.container.start({ env: ... })`. Keep runtime values out of OCI layers and build arguments. [Container environment and secrets](https://developers.cloudflare.com/containers/examples/env-vars-and-secrets/)

Workflow steps persist results and may retry or lose in-memory state after hibernation. `step.do("load-secret", () => env.SECRET.get())` would persist the returned credential: resolve and use it inside the operation instead. Public documentation inspected here did not establish an in-flight code/binding pinning guarantee across deployment and secret rotation. Treat that behavior as a live qualification gate, including sleep, retry, restart, and rollback. [Rules of Workflows](https://developers.cloudflare.com/workflows/build/rules-of-workflows/) · [Workflow versions API](https://developers.cloudflare.com/api/workflows/versions/methods/list/)

Cloudflare Previews create separate DO namespaces and Container instances, but Workflow bindings use existing Workflows. Other resources require separate destination bindings. Explicitly assign environment-specific Workflow names, storage, service bindings, and secret references; a preview URL is not proof of full-system isolation. [Previews](https://developers.cloudflare.com/workers/previews/)

## Rotation and rollback

| Mode | Contract | Limit |
| --- | --- | --- |
| Runtime latest | Resolve a mutable slot at runtime | Replaying an old flight does not reproduce the old value |
| Deployment bound | Associate the per-Worker secret with a staged version | Retain a compatible version and verify the provider rollback path |
| Managed generation | Allocate a new secret name and prohibit edits through Runway | Application policy only; privileged provider writers can still mutate it |

The current preview contract supports Secrets Store references explicitly labeled `mutable-slot`; the broader rotation modes above are proposed lifecycle capabilities.

Per-Worker `wrangler secret put/delete` creates and immediately deploys a new Worker version. `wrangler versions secret ...` stages a version for separate deployment. `secrets.required` validates presence but not environment identity or functional correctness. Runway must use the appropriate staged path, never an immediate mutation during a supposedly read-only plan. [Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

A rotation operation records affected consumers, old/new references or Worker versions, compatibility window, health criteria, retirement policy, and in-flight work handling. Create the replacement, validate scope and provider readiness, qualify it through a safe runtime probe, update the mapping, clear the exact plan, deploy, restart affected Containers, and observe. Retire the old generation only after consumer evidence and rollback policy permit it. Emergency revocation can intentionally sacrifice backward compatibility; record that consequence.

Provider duplication can preserve a value under another name without exposing it to Runway, but the copy remains mutable and consumes capacity. Audit events include value-modification indicators and duplicate-source metadata; these support drift detection without proving value identity. [Duplicate API](https://developers.cloudflare.com/api/secrets-store/secrets/methods/duplicate/) · [Audit logs](https://developers.cloudflare.com/secrets-store/audit-logs/)

A code rollback must never automatically restore a revoked credential. Choose a compatible code and credential pair and record its evidence. Worker rollback does not undo external storage changes; missing resources, DO lifecycle changes, and version retention can constrain recovery. [Versions and deployments](https://developers.cloudflare.com/workers/versions-and-deployments/) · [Rollback limits](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)

## Phased delivery and acceptance

| Phase | Deliverable | Required evidence before advancing |
| --- | --- | --- |
| 1. Reference contract | Strict requirement, mapping, observation, and preview types | Reject value/hash/property injection; require complete isolation tuple; deterministic digests; no execution implied by successful validation |
| 2. Metadata adapter | Authenticated server-owned environment lookup and provider inspection | Wrong-account, wrong-scope, missing, deleted, stale, and denied references block; MCP/UI outputs remain value-free; quota budget includes retained generations and Alchemy bootstrap secrets |
| 3. Alchemy fixture | Pinned trusted executor renders native references from one approved snapshot | No app values in inputs, state, logs, artifacts, or traces; no incidental bootstrap during planning; exact plan/state/target binding and stale-owner rejection |
| 4. Runtime qualification | Isolated Worker, DO, Workflow, and Container fixture | Rotate both secret types; probe actual consumers; exercise sleeping/retrying Workflows, Container restart, propagation, revocation, and recovery; preserve provider receipts |
| 5. Controlled migration | One ForgeGraph environment with exclusive Runway authority | Destination ownership and scoped writes, observed health, compatible recovery rehearsal, audit continuity, and explicit old-controller revocation |

Tests should exercise meaningful boundary failures and recovery behavior. Include duplicate rotation requests, acknowledgement loss, concurrent edits, stale mapping revisions, grant expiry, queued work past expiry, and unexpected provider drift. Use synthetic canary secrets and assert that they never appear in collected output. Passing local tests establishes contract behavior; only live provider receipts establish runtime qualification or a completed cutover.

The next increment can therefore make flight legs fully reviewable without solving a new vault first. Production rotation remains blocked until the trusted adapter, isolation checks, and runtime evidence establish the guarantees presented to operators.

## Clearance integration follow-up

The [OpenApproval clearance plan](2026-12-10-runway-openapproval-clearance.md) defines independent gates for secret provisioning, use, binding, rotation, revocation and recovery alongside deployment. Provisioning creates custody, use authorizes a particular operation/consumer, binding changes a reviewed environment mapping, and deployment executes an exact flight leg. The implemented adapter currently covers the existing flight-leg subject; these secret mutations still need versioned subjects and provider integration. A successful intake or manual approval cannot substitute for runtime Verify evidence, authorize a different secret generation or restore a revoked credential. Approval revocation and provider credential revocation remain separate outcomes.
