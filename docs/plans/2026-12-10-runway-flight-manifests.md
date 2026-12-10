# Runway flight manifests and Cloudflare environment legs

Status: implemented contract and planning foundation; provider execution remains unqualified. Updated December 10, 2026. Implementation: [Runway PR 81](https://github.com/gmackie/flightdeck/pull/81).

## Product decision

A **flight manifest** is the immutable release composition for a system. It enumerates every package artifact, its source and build provenance, the physical deployment units that contain it, and its logical runtime requirements. A **flight plan** defines the route and policy. An **environment leg** selects where that manifest is deployed, with a separately pinned destination configuration and binding snapshot. A **flight** executes the route, and a **clearance** authorizes one specific leg attempt against current evidence.

The result is build once, verify the resulting composition, then promote the same bundle digests. Staging and production may use different native resources and secret references while retaining the same compiled artifacts. A configuration change that alters compiled bytes is a new artifact and requires new evidence. Runtime configuration is separately bound into the leg's identity.

Runway remains the deployment authority replacing ForgeGraph. Source owns repository identity and immutable source resolution. Verify owns evidence evaluation and acceptance. Atlas supplies system and ownership context. Alchemy reconciles supported Cloudflare resources under a scoped Runway executor; it does not grant release clearance, choose ownership, or make an uncertain outcome successful.

## What this increment actually provides

The core package now validates and seals `runway.flight-manifest/v1`, validates server-owned environment profiles, and derives deterministic `runway.environment-leg-plan/v1` previews. It projects a sealed manifest into the existing delivery `Artifact` contract through `manifestRef`, preserving the current clearance model rather than introducing a competing release identifier. Existing historical build-composition and browser descriptor schemas are unchanged.

The delivery app exposes authenticated inspection and environment planning through REST and MCP. Its environment registry is deployment-owned. Requests select a registered environment; they cannot supply an account, provider credential, readiness claim or secret value to override it. Planning creates no build, release record, provider operation or clearance.

The isolated `apps/runway-alchemy` executor reference verifies artifact indexes and file bytes, checks the prebuilt module/export closure, and constructs a typed Alchemy stack from bounded inputs. It contains no apply operation. Provider credentials, account observation, live Alchemy state, deployment receipts, secret rotation and production activation remain separate qualification work. Its README records the exact dependency qualification result; the beta.88 provider's Effect peer graph must be resolved before provider planning is qualified.

The Site adds a responsive Flight manifest inspector with package, leg and secret-reference views. Its examples use synthetic identities and unavailable payloads, with all environment observations and deployment permissions explicitly absent. This UI is a design reference; the delivery app's new tools are in the backend implementation, not silently substituted into the hosted remote-build gateway.

## Package artifacts and Cloudflare deployment ownership

| Manifest component | Immutable output | Physical deployment |
| --- | --- | --- |
| Worker package | Sealed module index and file digests | Its complete Worker module graph is uploaded once per target Worker version. |
| Durable Object package | Own package module index and digest | Its exported class is already compiled into the owning Worker's bundle. The Worker owns native bindings and class lifecycle. |
| Workflow package | Own package module index and digest | Its exported class ships in the owning Worker, with an explicitly named Workflow resource in each environment. |
| Container package | OCI image manifest digest | A pre-pushed image is attached to an explicit Durable Object host in a Worker unit. Starting/restarting instances is a separate rollout concern. |

Logical package identity is not a separate Cloudflare permission boundary. DO and Workflow classes hosted by one Worker receive that Worker's environment. Components needing different runtime capabilities should use separate Workers. A binding's `access` field records policy intent; it does not magically narrow a native binding that exposes broader methods.

Every component declares its bundle and owning unit. Each unit has exactly one Worker component, a complete component set, compatibility date/flags, and an acyclic dependency list. A container declares its same-unit DO host. V1 requires explicit same-unit native class bindings, unique exported class names and a complete artifact set. Missing baseline components are not silently filled from a prior release. Cross-Worker class imports, partial-system releases and implicit adoption need future explicit contracts.

This ownership model follows the current Alchemy [Worker](https://alchemy.run/cloudflare/compute/workers/) and [Workflow](https://alchemy.run/cloudflare/compute/workflows/) APIs and Cloudflare's [Durable Object lifecycle](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/). A list of package names alone cannot establish that the compiled Worker contains the intended code: build provenance and Verify must establish that relationship.

## Identity and artifact transport

The manifest seals workspace/system, Source repository revision and tree digest, build ID, recipe and toolchain digests, package bundle digests, ownership, exports, dependencies, native binding requirements and runtime compatibility. It excludes destination accounts, environment names, resource locators, secret values and provider credentials. Collections are normalized before canonical SHA-256 hashing, so array order does not create a different release.

Worker and module bundle digests seal a canonical `runway.artifact-index/v1` document. Its sorted file records bind relative path, file kind and SHA-256 of every byte payload, plus bundle kind and entrypoint. The index's media type is `application/vnd.runway.artifact-index.v1+json`. A container digest instead identifies the OCI image manifest and uses its OCI media type. These are intentionally different content types.

The executor checks the sealed index against the manifest, verifies each file, rejects path traversal and symlink escapes, checks static module imports/exports without importing customer code, and materializes only indexed files into a private snapshot. The provider receives exact prebuilt module rules. Unindexed files, unsupported dynamic import closure and mismatched class exports block planning. The deployment service must preserve that snapshot until upload and qualify provider read-back against the indexed content.

R2 is the planned content-addressed byte store. BuildDO owns one logical build and fenced attempts, including logs and publish acknowledgements; it does not become a compiler process. Manifest metadata can be retained in a dedicated release/manifest aggregate and indexed for UI queries. A publish receipt must establish that every referenced payload exists, hashes correctly and is retained before the manifest is accepted as a deployable release. A mathematically valid manifest digest by itself proves none of those properties.

The source build may run on Cloudflare Builds or a qualified private fleet, including the existing Hetzner nodes. Both paths produce the same artifact contract. OCI images must be pushed and available in the destination registry before deployment planning. A target registry reference must end in the manifest's exact OCI digest; a tag is insufficient. Cross-account promotion must qualify copying the image while preserving its digest.

See the complete synthetic [manifest envelope](../examples/runway-flight-manifest.example.json), [staging environment](../examples/runway-staging-environment.example.json), and [derived leg plan](../examples/runway-staging-leg-plan.example.json). They have no executable payloads or provider evidence.

## Environment legs

An environment profile binds workspace and system identity, environment ID and revision, destination Cloudflare account, ownership epoch, runtime configuration digest, Alchemy stack/stage/provider version, physical Worker names, resource mappings and secret references. The entire normalized profile contributes to `bindingSnapshotDigest`; trusting a caller-provided revision without hashing the actual mappings would miss drift.

The leg preview binds that snapshot to the sealed manifest and leg ID. Moving to production, changing an account, changing a secret mapping label or advancing the ownership epoch changes the plan digest. It never rewrites the artifact digest. Unknown provider state remains unknown even if every field is populated.

The server registry rejects duplicate environment identities, Alchemy stack/stage ownership, physical Worker names and Workflow targets. V1 also rejects shared physical secret or storage/service references across registrations. An intentional shared service or resource will need an explicit sharing policy and grant; a naming convention is not that policy. OCI image references are allowed to repeat because their content is intentionally promoted between environments. Separate accounts remain the stronger provider boundary when required.

Cloudflare [Previews](https://developers.cloudflare.com/workers/previews/) do not establish complete environment isolation: Workflow bindings and other resource bindings need explicit destination policy. Every preview leg therefore needs its own qualified resource identities, data policy, expiry and cleanup ownership. A URL is not readiness evidence.

The existing orchestration graph retains source, build, release, verify and observe leg kinds. Environment legs refine the deployment destinations within that graph. Historical flights are not migrated by changing terminology in the UI. V1 preview digests are not yet added to persisted clearance subjects; doing so requires a versioned integration that includes the actual Alchemy plan, state checkpoint and fresh observations.

## Alchemy's role and execution boundary

Pin `alchemy` and `@alchemy.run/cloudflare` to `2.0.0-beta.88`, with the exact executor dependency lock and qualified runtime image. Current Alchemy is Effect-based; its v1 `await Worker(...)` examples are a different API. Runway's delivery Worker currently uses an older Effect prerelease, so the deploy executor has a separate dependency installation and is excluded from the root pnpm workspace.

For prebuilt Workers use `main` together with `bundle: false`. Merely passing an already compiled file as `main` still invokes the bundler. The pinned provider's [prebuilt implementation](https://github.com/alchemy-run/alchemy/blob/2de9f7785a9089e270d93730e3172e7e50094e6c/packages/cloudflare/src/Workers/Sources/Prebuilt.ts) reads the selected bytes directly. Every DO and Workflow class must already be exported; code generation is not applied to this path.

The Cloudflare-native control plane remains Workers, Durable Objects and Workflows. Alchemy's current execution runtime needs Node/Bun filesystem and process services, so reconciliation runs in a trusted Node executor in a Cloudflare Container or isolated private runner. The Hetzner build fleet can remain on Tailscale with outbound control, while deploy credentials belong to the separate trusted executor. `cloudflared`/Workers VPC is an optional transport, not a substitute for authorization or fencing.

Use Alchemy's Cloudflare Worker/DO state backend, pre-bootstrapped by an administrator, with explicit account/stack/stage and protected state encryption configuration. No build should silently bootstrap infrastructure. Retain Runway's own environment/stack serialization: the inspected beta.88 Cloudflare HTTP state backend does not itself hold a deployment lock. After a lost response, reconcile provider state before another write; a retry is not evidence that the previous mutation failed.

The reference path declares native DO and Workflow bindings, DO-hosted container images and Secrets Store lookups. Unsupported binding types fail closed rather than provision arbitrary resources. Follow its adapter capability table before selecting a manifest for a live conformance test.

## Secret management across environments

For credential supply by people and agents, use the [secure intake contract](2026-12-10-runway-secret-intake.md) and [protected credential intake design](2026-12-10-runway-protected-credential-intake.md). Humans enter bytes through an isolated authenticated surface; agents request trusted provider mint/store or reference-to-reference transfer, receiving safe metadata only. Custody produces a reviewed reference; separate use, binding and deployment gates authorize the corresponding operation and environment leg. Intake success never edits an immutable manifest or grants deployment clearance.

The immutable manifest declares logical secret requirements as read-only `secret` bindings, including their consuming Worker unit. The environment maps those requirements to account-local Secrets Store references. The deployed Worker reads the native binding; Runway's public manifest, MCP and UI never need the value.

Current Secrets Store references use a store and name and expose no documented immutable value-version selector. The implemented `semantics: "mutable-slot"` makes that limitation explicit. `rotationRevision` is Runway mapping metadata. Changing it invalidates the leg plan, but it does not prove that the underlying value is unchanged or recoverable. A saved Worker version cannot freeze an independently mutable store slot. See the [native Worker integration](https://developers.cloudflare.com/secrets-store/integrations/workers/).

The next increment adds metadata observations, narrowly scoped broker grants, runtime probes and an audited rotation operation. Prefer unique generation names for planned rotations where retention permits, while recording that generation immutability is Runway policy, not provider enforcement. Maintain old/new compatibility windows, restart affected Containers, qualify in-flight Workflow behavior, and retire only after consumer evidence permits. Code rollback must never automatically restore a revoked credential.

Cloudflare's CI token permission required to bind a Secrets Store secret can also mutate secrets. Keep that token in the trusted broker; do not give it to customer build code or agent payloads. The detailed [Cloudflare-native secret plan](2026-12-10-runway-cloudflare-secrets.md) covers scope, capacity, audit, encryption, rotation and provider limits with current sources.

## API and MCP contract

| Operation | REST route under `/api/v1/workspaces/:workspaceId` | MCP tool | Result |
| --- | --- | --- | --- |
| Inspect/seal composition | `POST /manifests/inspect` | `runway_manifest_inspect` | Validated manifest digest and existing Artifact projection; bytes and verification remain unconfirmed. |
| Plan environment leg | `POST /manifests/legs/plan` | `runway_manifest_leg_plan` | Exact manifest/destination binding and unresolved gates; no operation or clearance. |

Inspection takes `{manifest}`. Leg planning takes `{sealed, environmentId, legId}`. Both share the authorized coordinator. Environment and secret metadata are read only after workspace permission is checked. The registry is `RUNWAY_ENVIRONMENTS`, with no credentials; malformed registry content returns an opaque error. Public parsers reject excess nested fields, cross-system/account references, coercible enums, duplicate identities and invalid paths. REST/MCP reject caller-supplied destination overrides.

Future commands should be `manifest.publish`, `leg.plan`, `leg.clearance.request`, `leg.execute`, `leg.observe`, and `leg.rollback`, with durable idempotency keys and exact references. Adding those names to a tool list must follow a real persisted implementation. No generic shell, secret getter, raw Alchemy program or arbitrary Cloudflare API pass-through belongs in the agent contract.

## Qualification and delivery sequence

| Stage | Acceptance evidence |
| --- | --- |
| Contract foundation — this change | Canonical digest tests; complete ownership graph; strict input parsing; same-manifest promotion; mapping drift; wrong-account/system rejection; REST/MCP parity; responsive inspector. |
| Artifact publication | Source-backed build receipt; payload/index verification; immutable retention; atomic manifest publication; complete package-to-Worker build provenance; OCI registry read-back. |
| Alchemy executor qualification | Clean pinned dependency graph; no-rebundle multipart-byte capture; exact prebuilt exports/imports; no undeclared file upload; pre-bootstrapped state; account identity; bounded secret-free events. |
| One non-production environment | Worker, DO, native Workflow and Container fixture; exact resource identities; independent Verify verdict; leg clearance bound to plan/state/epoch; idempotent receipts; lost-response reconciliation. |
| Secret references and rotation | Metadata scope checks, runtime probes, wrong-environment rejection, Container restart evidence, Workflow sleep/rotate/wake behavior, expiry/revocation and retained generations. |
| Same-release promotion | Preview → staging → production reuses exact bundle digests. Each leg gets independent bindings, policy, ownership and observations; no recompile at deploy. |
| ForgeGraph retirement | Inventory/adopt exact physical identities, stop and drain the old writer, reconcile in-flight work, transfer ownership epoch, enable one Runway target, observe success and rollback, then expand. |

Production release needs a receipt for every deployment unit, Workflow registration and Container rollout. A successful API write is only one observation. DO class lifecycle changes, state migration, Workflow identity replacement and Container restart are separate policy decisions; traffic rollback does not undo persistent data. Unknown outcomes stay unresolved until provider read-back establishes what happened.

This keeps the Cloudflare-first architecture compatible with managed builds and private fleets while making the release identity independent of the runner and the destination. The next executable milestone is one qualified non-production flight using these contracts, followed by controlled ownership transfer from ForgeGraph.

## Clearance integration follow-up

The [OpenApproval clearance plan](2026-12-10-runway-openapproval-clearance.md) now supplies the shared authority record for automated and manual gates on the existing flight-leg subject. New application admission requires exact policy registration, current Verify, fresh Gatekeeper authorization and an OpenApproval execution claim. This does not turn manifest inspection/planning into deployment: manifest-plan subjects, concrete Alchemy mutation and artifact publication still require the qualification above. Historical subject digests and the scope of this original increment remain unchanged.

## Distribution destination extension (proposed)

Distribution destinations—TestFlight, the App Store, npm, UPM, and OCI registries—are modeled as typed publication legs referencing sealed package artifacts, not as fake Cloudflare runtime environments. The existing v1 manifest and environment plan remain unchanged pending a versioned generic artifact/leg contract. See [distribution flight legs](2026-12-10-runway-distribution-flight-legs.md) and its [schema](../schemas/runway-distribution-flight-plan.schema.json), [LevelForge registry example](../examples/runway-distribution-levelforge.example.json), and [mobile App Store example](../examples/runway-distribution-mobile.example.json). No provider publication is activated by these fixtures.
