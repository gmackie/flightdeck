# Runway distribution flight legs — App Store, TestFlight and registries

**Status:** Proposed versioned contract, fixture and implementation plan. No existing publisher integration is activated by these documents. Research checked December 10, 2026. Runway PR #81 implements Cloudflare environment-leg planning and OpenApproval dispatch clearance separately; those contracts remain unchanged.

## Product rule

A Flight is an ordered graph of typed actions. An environment deployment is one leg type; publishing a verified artifact into a distribution channel is another. A flight leg names the **specific operation**, its target and expected outcome, not just the word "staging" or "production". Every leg references an immutable flight manifest and exact package artifact digest. Mutable destination settings, credentials, policy selection, distribution metadata and provider observed state live in separately sealed leg/target snapshots. No secret values enter these documents.

**Never conflate:** built, uploaded, processed, reviewed, approved, available to testers, publicly available, and independently verified. They have different receipts and sometimes involve an external reviewer.

A single system's flight may deploy Workers through Alchemy, publish an OCI image, distribute a Unity package, publish npm libraries and route a native app through Apple. A plan may branch, rejoin and wait for external states. It must not claim an atomic transaction across providers.

## Current compatibility boundary

- Existing Cloudflare-only `runway.flight-manifest/v1` and `runway.environment-leg-plan/v1` remain intact. Existing historical `flightdeck.leg.dispatch` subjects do not change.
- Propose **generic package artifact descriptors** in `runway.flight-manifest/v2`, or a sealed distribution extension referencing the v1 manifest until v2 is qualified. Planned package kinds include Worker/DO/Workflow, OCI image/index, npm .tgz, UPM .tgz, signed Apple .ipa/.pkg, and detached metadata/attestations. A new artifact kind must be explicitly accepted by Verify.
- Proposed `runway.distribution-flight-plan/v1` samples and JSON Schema accompany this document. They are documentation/contract fixtures, **not enabled API inputs** and not authorizing credentials or publication.
- A new publication-specific clearance subject should bind the manifest digest, package ID and immutable bytes, target profile/account, destination channel, version, tag/release metadata, operation identity, expected external state, policy revision, Verify verdict, and ownership epoch. The existing leg clearance should not be silently repurposed.

## Flight leg categories

**Apple:**
- `apple.upload`: submit signed binary, then reconcile Apple processing by app/bundle ID, version/build number and uploaded provider resource ID. Upload acknowledgement alone is not TestFlight readiness.
- `apple.testflight.assign-internal`: assign a processed build to an approved internal group. Observe that the intended group can access the exact build.
- `apple.testflight.submit-beta-review`: request Apple's external beta review. Mark awaiting *Apple*, not a Runway human-approval decision. On rejection show its recorded reason and required new action.
- `apple.testflight.assign-external`: distribute only after required beta review acceptance, to specified groups, with optional notification policy.
- `apple.appstore.submit-review`: validate app version, localization, export compliance, privacy and distribution metadata, then create the supported **Review Submission** resources. Do not build against deprecated appStoreVersionSubmissions as the sole integration.
- `apple.appstore.release`: after App Review acceptance and Pending Developer Release when manual mode is configured, perform the exact release operation; optionally use Apple's phased release. A published version is not a reversible infrastructure deployment.

**Registries:**
- `npm.stage` and `npm.publish`: stage/publish exact tarball bytes/version with correct visibility. `npm.stage.await-maintainer-approval` is an **observation/handoff leg**, not an automated approval command: a qualified maintainer completes npm's separate interactive 2FA step, then Runway confirms public availability. `npm.dist-tag` changes a mutable channel pointer separately, with readback and expected previous tag.
- `upm.publish`: publish a Unity package to a registered, tested npm-compatible *scoped registry*, private or public. Package names use reverse-domain notation such as `com.levelforge.core`, **not** npm's `@scope/name`. Check `package.json`, dependency versions, .meta/GUID integrity, and Unity Editor compatibility. Validate the registry's Unity-compatible discovery endpoints and tarball auth.
- `upm-git.publish-ref`: optional alternative for projects consuming pinned Git UPM dependencies rather than a registry. Publish a protected immutable ref for a package folder; the consumer's `manifest.json` uses the Git URL and revision. This is **not** an npm registry upload and must have different verification.
- `oci.push`: upload OCI manifest/index and layers by digest to a registered private/public registry, then read back the digest and platform descriptors. `oci.tag`: separately mutate a tag pointer only after verifying its expected previous digest, with policy over mutable tags.
- Later publisher adapters: PyPI (OIDC where qualified), NuGet, Maven, crates.io, GitHub Releases, Google Play tracks and platform-specific stores, using the same typed contract with provider-specific semantics.

## Environment versus destination

Flight **environment legs** map app runtimes to Cloudflare accounts/resources via Alchemy. Flight **distribution legs** map immutable package artifacts to registry namespace/version/channel or an App Store Connect app, team, tester group, review submission and release policy.

A distribution target profile is registration-owned and has its own authorization revision: provider kind, exact account/team/registry host, namespace/package reservation, channel, visibility, credential reference, upload mechanism, allowed operations, policy profile and issuer/audience. Clients only choose a registered target ID. Changing that profile invalidates a prepared leg plan. Cross-account or public publication requires explicit authorization even when the artifact bytes do not change.

An artifact can be promoted between targets without rebuilding **only if its exact bytes satisfy the target**. Native signing, Apple entitlements, target-specific bundled resources or compilation-time configuration may require a different signed artifact derived from the same source. Store those derivatives as independently sealed artifacts with parent provenance; never claim the same digest after re-signing.

## Execution and remote observations

Use **one durable coordinator per logical publication leg**, with fenced attempts, an operation ledger, provider operation ID, outbox and recovery alarms. Serialize conflicting actions by `provider + tenant + package/app + version/channel`, not by one global lock. Shared artifacts may feed multiple legs without duplicate builds.

State separates Runway workflow from upstream provider:
- Runway: planned → admitted → awaiting OpenApproval → claimed → dispatching → awaiting provider → outcome observed / uncertain / rejected.
- Provider: processing, eligible, beta review pending/accepted/rejected, App Review pending/accepted/rejected, staged, distributed, registry version readable, tag digest observed, released. Preserve exact provider codes in a typed observation, never flatten "accepted" into "public".
- Completion requires observed target-specific desired outcome, not merely a successful POST. A Workflows/DO wakeup can poll a provider within rate limits; eventual events/webhooks must be authenticated and reconciled.

**Idempotency:** persist the complete intent and local command ID before side effects. Provider requests may be at-least-once. On network timeout, reconcile by immutable package/version/digest, exact App Store build identity and provider ID, or registry manifest digest/tag state. Do not blindly repeat an uncertain upload or publish. A package/version already existing with a different digest is a hard conflict, not permission to overwrite it.

Record separate receipts for submission, external review, current visibility, and verified consumer access. Include manifest digest, artifact digest, target revision, provider object IDs, observation source/timestamp, and a protected evidence link. Outbox events are at least once and deduplicated; the UI displays observation freshness.

## OpenApproval and Verify

OpenApproval remains the approval system of record, including *automatic* permits. A publisher is never allowed to treat a successful Verify verdict as sufficient to authorize public release; Gatekeeper also evaluates current operation rights.

Suggested distinct policy actions:
- `runway.publish.upload` for an artifact upload.
- `runway.publish.distribute` for beta/internal/private availability.
- `runway.publish.submit-review` for external provider review submission.
- `runway.publish.release-public` for public/production publishing.
- `runway.publish.move-tag` for mutable channel changes.
- `runway.publish.yank-or-deprecate` for governance/correction.
- `runway.publish.recovery` for remediation after an irreversible result.

Defaults can auto-clear private registry publishing and internal TestFlight after Verify, depending on registered policy; public npm/UPM, external TestFlight and App Store submission/release may require accountable people, quorum and action-bound assurance. Those examples are **policy suggestions**, not hardcoded grants. Apple review or npm staged-maintainer review is an **additional external condition**; OpenApproval cannot satisfy that review on Apple's or npm's behalf.

Revalidate Verify, policy release, ownership, artifact digest, target revision, version and external state immediately before publication. An old approval cannot authorize a different artifact, new channel, different team or changed price/availability metadata.

## Credentials and compute placement

Runway's protected secret custody provisions references to narrowly scoped publisher credentials. Apple App Store Connect API JWT signing keys, Xcode signing identities/provisioning materials, npm publish credentials, registry robot tokens and OCI credentials never go into the manifest, agent messages, logs or generic shell arguments. Prefer short-lived/identity-federated credentials where the provider genuinely supports them.

Apple builds requiring Xcode and Apple code signing need **qualified macOS runners**, either an owned Mac fleet or a managed Mac provider. Cloudflare Workers/DOs coordinate; Linux Hetzner runners cannot substitute for Xcode. Upload and App Store Connect REST operations may be brokered separately from compilation/signing, with signed archive receipt and macOS toolchain provenance.

npm trusted publishing currently restricts OIDC to named hosted CI providers; self-hosted Hetzner/Runway executors must not claim native npm OIDC support without provider qualification. A supported hosted publishing workflow, or a narrowly scoped token broker, is an alternative. npm staged approval currently requires maintainer interactive 2FA, even if initial stage was created in CI. npm's documented migration removes direct publishing via granular bypass-2FA tokens in January 2027. Therefore prefer supported hosted OIDC trusted publishing for fully automated public npm release, or stage-only tokens plus an external maintainer approval leg for the Hetzner/Runway private fleet; never design around long-lived direct-publish tokens.

Private UPM client authentication uses Unity's user `.upmconfig.toml` on the consumer side; do not commit it to a project package. For public scoped registries, validate anonymous installation by a clean Unity project. For OCI, prefer digest-based reads and signatures/attestations, with distinct rights to push bytes and to move mutable tags.

## Rollbacks, exceptions and availability

- Cloudflare deployments have runtime rollback semantics; publishing `npm@version` or UPM `name@version` generally cannot safely be undone with an ordinary rollback. Prefer new patch versions and deprecation/yank only where the provider supports an explicit exceptional operation.
- OCI immutable manifests can be kept while a mutable `stable` tag returns to an earlier digest, if the target registry and policy allow it.
- TestFlight exposure can be stopped or changed subject to Apple's supported operations; previously installed builds and downstream caches cannot be treated as erased.
- App Store public release has Apple-managed review, phased rollout and customer-install realities. Runway cannot promise that reverting a pointer instantly uninstalls an app update. Releasing an older signed app build is not a generic rollback.
- Multi-registry fanout is a saga, not a transaction. If step 4 fails after three public publishes, preserve the three receipts, retain partial-publication status and require explicit remediation. Never auto-delete a successfully published package to hide partial success.

## Provider-specific qualification

1. **UPM private LevelForge pilot:** create a signed/sealed `com.levelforge.core` tarball and test clean Editor installation and dependency resolution from a private scoped registry. Reconcile version conflict and lost publish reply. No public registry or Apple credentials required.
2. **npm and OCI pilot:** publish a unique private npm test version and private OCI digest, check exact readback, separately test tag move. Test public visibility under a separate policy. Compare performance using Hetzner and Cloudflare managed builds; publication itself must remain fenced.
3. **Apple internal pilot:** use an isolated test app/team and macOS Xcode runner, upload signed IPA, reconcile processing, assign internal testers. Test a duplicate build-number conflict and lost upload acknowledgement.
4. **Apple external/public pilot:** qualify external TestFlight review, App Review submission, manual release, delayed provider decisions, review rejection, and optional phased release. Public rollout only after separate real approvals and provider evidence.
5. **Customer registries:** private npm-compatible service via Workers + R2 + scoped auth/metadata coordinator and OCI Distribution API implementation, only after client-conformance, multi-tenant and maintenance economics justify owning a registry. Initially integrate established public/private registries via adapters.

## Required failure fixtures

Wrong registered target/team/namespace; unauthorized public transition; different bytes under the same version; tampered digest; wrong Apple build number or bundle ID; missing compliance metadata; provider review rejection; new policy or identity revision after approval; expired permit while awaiting external review; two agents racing a tag; lost provider acknowledgement; readback inconsistency; package deleted or denied after local success; registry outage; partial fanout; late provider webhook; Webhook spoofing; credential revoked during publish; out-of-budget Mac runner; package consumer install/test failure. Every case needs an observable, reconciled outcome and no invented success.

## UI and MCP

Add a responsive **Distribution** view beside Flights/Manifests/Secrets/Clearances, with compact multi-channel lanes: destination, package/version, immutable digest, release channel, present provider state, OpenApproval gate, current external reviewer, and next action. Drill into an attempt for complete provider events and receipts. Distinguish synthetic examples from live data.

Suggested provider-neutral MCP tools (future, not deployed): `runway_distribution_targets`, `runway_distribution_plan`, `runway_distribution_submit`, `runway_distribution_get`, `runway_distribution_events`, `runway_distribution_cancel`, `runway_distribution_reconcile`. Use durable Tasks for asynchronous waits where negotiated; Events are replayable observations, not authorization. Manual reviews link to a trusted OpenApproval page rather than an MCP "approve for me" tool.

## Source documentation

- Apple App Store Connect API: https://developer.apple.com/documentation/appstoreconnectapi/
- Apple build upload: https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/
- Apple beta review: https://developer.apple.com/documentation/appstoreconnectapi/beta-app-review-submissions
- Apple Review Submissions (current API): https://developer.apple.com/documentation/appstoreconnectapi/review-submissions
- Apple release requests: https://developer.apple.com/documentation/appstoreconnectapi/app-store-version-release-requests
- Apple phased release: https://developer.apple.com/help/app-store-connect/update-your-app/release-a-version-update-in-phases
- npm trusted publishing: https://docs.npmjs.com/trusted-publishers/
- npm staged publishing: https://docs.npmjs.com/staged-publishing/
- npm token migration and January 2027 cutoff: https://docs.npmjs.com/getting-started/working_with_tokens/
- Unity scoped registries: https://docs.unity.cn/6000.2/Documentation/Manual/upm-scoped.html
- Unity Git dependencies: https://docs.unity.com/en-us/engine/6000.0/manual/packages-list/upm-git
- Unity private registry auth: https://docs.unity.com/en-us/engine/6000.6/manual/packages-list/upm-scoped/upm-config-scoped
- OCI Distribution specification: https://github.com/opencontainers/distribution-spec/blob/main/spec.md
