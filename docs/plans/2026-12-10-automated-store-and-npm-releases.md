# Runway automated publishing: Verify + OpenApproval + native providers

**Status:** implementation proposal with executable, transport-independent domain guards and tests in PR #82. The native build/storage and public package/store provider adapters are NOT deployed. Do not call the existing v1 Runway deployment API with a v2 release plan.

## North star

A run starting from an accepted Kanbanger SHIP/PRD and exact Source revision should be able to assemble and release a version **without human intervention** when all checks and policy requirements are satisfied. Every release is auditable, bound to immutable artifacts, and observable after an external provider acts. If the policy requires human review, or Apple/Google requires review, the flight remains async and resumes on authoritative evidence. An agent is not a human reviewer, and a pending gate is not permission to publish.

**One release authority:** Runway owns build, test, signing, publication, rollout and reconciliation. Verify owns evidence/verdicts; OpenApproval owns automatic and human policy decisions/one-use claims; Gatekeeper+Nathan own runtime resource authorization; Source/Verify supply immutable inputs; Dataflare supplies adoption/health.

## Concrete release legs

| Target | Build/test legs | Verify checks | OpenApproval / dispatch | Observed completion |
| --- | --- | --- | --- | --- |
| TestFlight internal | macOS Xcode simulator build → Maestro iOS; archive build → isolated sign | XCTest/Maestro, binary identity, signing, app/team, backend API compatibility | Routine beta can auto-allow under published policy, one-use upload claim | Apple build processed and assigned to intended internal tester cohort |
| TestFlight external | As above plus beta metadata/constraints | Beta readiness, crash/performance, privacy/external testing rules | Auto only within reviewed envelope; beta App Review may be required | External testers can actually install |
| App Store submit for review | Same verified signed IPA, metadata/privacy diff | Binary/config and store listing/entitlement/metadata checks, full regression policy | Request/claim exact submit-review action; human exception when policy demands | App Review submission status accepted as **submitted**, not public availability |
| App Store public release | Previously approved exact binary plus release plan | Verify revision, Apple review approval, region/pricing/phased policy, Dataflare health | Separate one-use exact release action; phased/automatic/manual chosen under policy | App Store storefront availability for requested region/audience, not merely API 200 |
| Google Play testing or production | Emulator APK → Maestro, separate signed AAB | Exact app identity, signing, API/backward compatibility, Play track constraints | Track-specific gate; staged rollout policy and automatic health halt | Track availability/adoption/rollout separately observed |
| npm stable/canary | Pinned `npm pack` tarball → install-from-tarball tests, typecheck, supply-chain checks | Package/version identity, exact tarball digest, lockfile/SBOM/provenance eligibility, semver/compatibility | Auto-approve bounded release channels; exact version/dist-tag claim | Registry package version and dist-tag present, tarball identity independently verified |

### First-class v2 domain contracts in this PR

- [Native multi-platform Flight Plan v2](../../packages/delivery/src/mobile-flight-plan-v2.ts) now supports `npm-pack`, `npm-test` and `npm-publish`, in addition to mobile `build`, `maestro`, `sign`, `verify`, and `store`.
- `npm-pack` and `npm-test` each declare actual OS/CPU/RAM/disk/toolchain capabilities through Runway runner admission. They create exact, distinct tarball/evidence outputs in the same DAG.
- `npm-publish` requires a single verified tarball producer, downstream Verify evidence from **that tarball**, a unique package/version writer, explicit tag/registry, and a registered hosted trusted-publisher workflow **and pinned workflow content digest**. A same-version second publisher is rejected before execution.
- [Release automation adapter](../../packages/delivery/src/release-automation.ts) composes current-trust-checked Verify, exact OpenApproval `ensure`/`claim`/`observe`/`uncertain` and a trusted provider executor/readback. Claim replay, approval pending, denied or unavailable cannot dispatch. An uncertain claimed operation is reconciled under the **same** operation identity.
- Unit tests cover Apple review versus availability, TestFlight tester availability, npm publish, stale/mismatched evidence, policy mismatch, one-use claim, provider timeout, missing provider observation, and immutable source/destination digests.
- The separate v1 production delivery control plane **does not yet call this v2 helper**. No external release is triggered by this PR.

## Why OpenApproval must be a real one-use gate

The actual OpenApproval approval-gates reference is in `gmackie/open-approval/packages/approval-gates` and `server/approval-gates`. Its contract is `openapproval.gate-intent.v1` and stable `ensure → claim → observe/uncertain`, not a boolean `approved: true` from a UI, an agent or a stale cache.

Runway's release intent binds:
- Workspace, run, leg, operation ID, exact plan revision, source and configuration digests.
- Immutable distributed artifact digest, environment fencing epoch, destination and requested audience/track, npm tag+package version or Apple app/team/review action.
- Verify verdict ID, exact Verify policy revision, required checks and immutable evidence.
- OpenApproval gate ID, active policy revision, applicant and beneficiary authority, exact intent digest and original idempotency key.

OpenApproval can decide `auto_allow` for a routine, bounded release, `await_attestation` for missing facts, `human_review` for exceptional changes or `deny` for prohibited operations. In its gate API, these map to a *ready*, *pending*, or *rejected* gate response. **Ready is not the dispatch permit.** Only a fresh `claim` carrying the exact intent/operation and `dispatchAllowed: true` may be passed to the executor, and the executor independently enforces the same scope/epoch. Claims with an uncertain effect stay consumed; retries fetch status rather than publishing again.

If Verify or OpenApproval cannot supply current authoritative information, the release is held. There is no local allow, no artificial human vote, and no implicit callback/HTTP success. Release records distinguish accepted upload, processing, review, tester availability, staged rollout, storefront exposure and observed client adoption.

## npm trusted publishing implementation boundary

As of December 10, 2026, [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) supports selected **hosted** GitHub Actions, GitLab and CircleCI runners (not arbitrary Hetzner/self-hosted hosts). For this proposal the versioned contract selects GitHub Actions or GitLab with a specific registered hosted workflow. That workflow must:

1. Be registered by the npm package owner for the exact package and workflow identity, with scoped permissions and a **trusted** build-release chain.
2. Download the release's immutable tarball by digest from a trusted artifact store, then independently hash-check it against the Runway Flight Manifest. Never build a new unreviewed tarball after approval.
3. Verify the release gate's fresh, audience/action-bound one-use claim with the authoritative Runway/OpenApproval bridge **before** `npm publish`; check that the claimed operation ID is the workflow's exact immutable job identity.
4. Publish the **exact tarball** with `npm publish <tarball> --tag <tag>` in the authorized OIDC workflow, without long-lived publishing tokens in untrusted jobs.
5. Read back the registry version and dist-tag, compare tarball integrity, record the registry reference and provenance status. The registry's package version is immutable; do not "retry" by overwriting the same version.
6. Only report provenance as present when the provider actually issued the attestation. npm automatically generates provenance for qualifying public packages from public repositories in GitHub Actions and GitLab trusted publishing; a private monorepo **cannot** assert that same generated provenance. CircleCI trusted publishing does not currently provide npm provenance.

The Runway native fleet can build/test/cache tarballs on Hetzner/Cloudflare-supported compute; the final OIDC publish leg runs in a supported hosted CI identity. Keep the handoff content-addressed and policy-bound. The private `gmackie/mono` repository therefore needs explicit provenance policy decisions before public npm publishing.

## Apple App Store / TestFlight stages

Use a Mac runner with Xcode or Apple Transporter for binary upload and an App Store Connect API credential available only to the isolated publish process. Apple upload, processing, TestFlight group availability, App Review submission, review acceptance and public release are **different observed states**. App Store Connect APIs support automating these steps, but Apple makes review decisions independently and region/storefront availability is asynchronous. Do not substitute beta review for App Review or assume release at the moment a request succeeds.

An internal TestFlight upload may be auto-approved with a short bounded permit. An App Store release can be auto-approved after real Apple approval, current Verify, and the active production policy. New app identities, team transfers, unreviewed entitlement/privacy changes, broad signing-key rotation and emergency/first release paths should escalate to the policy's accountable reviewers. A separate policy controls phased deployment and automatic health stop.

Reference: [Apple build upload](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds), [App Review submission](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/submit-an-app), and [App Store publishing](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/overview-of-publishing-your-app-on-the-app-store).

## Recommended default policies

| Action | Ordinary decision | Exceptions |
| --- | --- | --- |
| Build from accepted exact revision; run CI; collect evidence | Automatic under tenant CPU/RAM/disk/cost/identity envelope | Trust failure, unapproved source, excessive budget |
| Reserve healthy enrolled native runner, clean sandbox, repair cache | Automatic if capacity/host/device leases and Verify health pass | Unknown cleanup, unhealthy attestation or signing isolation |
| TestFlight internal beta | Automatic for qualified app/variant, approved team, bounded audience | New team/app, missing privacy data, unqualified signer |
| External TestFlight | Automatic once beta metadata and required Apple review are established | Sensitive audience, new app identity, manual review required |
| App Store submit | Automatic only if complete metadata, intended version, exact trusted proof and published policy | First release, breaking/regulated change, incomplete account agreements |
| App Store release | Automatic only if Apple's review is approved and health/rollout conditions meet published policy | High risk, phased rollout reversal, prior rejection |
| npm canary and stable | Automatic within exact package owner, semver policy, provenance rules and trusted hosted workflow | New package, scope transfer, major version if policy requires review, provenance unavailability |
| Signer or privileged agent credential changes | Policy-controlled reviewed operation | Dual authorization / break glass as appropriate |
| Force retire/quarantine runner | Protection/deny path automatically fences new work; removal checked before reuse | Active unsafe effects require independent reconciliation |

Human review is an exception, not a platform default, but **no request may change the policy to avoid an approval**. Policy release or approval group changes are themselves governed by the prior, stronger authority.

## Long-running workflow/recovery semantics

Runway should persist `flight/run/leg/attempt`, provider operation reference, phase/observation timestamp, stale/suspended reasons, OpenApproval ID, Verify verdict/policy, target epoch, artifact digest, and event/outbox ID at every step.

The delivery coordinator must handle:
- `verify.pending` and `approval.pending`: async resume on authoritative event or bounded poll with the same operation/intent.
- `approval.claimed`: exactly one dispatch to the provider adapter; a retry reads back the original operation.
- `upload.processing`, `review.waiting`, `rollout.partial`: asynchronous provider observation; do not release dependent legs on HTTP success.
- `provider.unknown`: hold original target/host/resource lock, keep OpenApproval claim consumed, reconcile by the provider's stable operation ID, then append observed success/failure.
- `verify.invalidated`, `policy.withdrawn`, `budget.exceeded`: revoke unused grants, halt future legs, preserve already applied effects with honest readback.
- `release.available`: Dataflare begins version/cohort health analysis and post-release rollback/mitigation tasks under their own guard.

This applies to mobile release, npm, Workers/DO/container deployment and infrastructure Flight Legs. The policy gate is one product-wide mechanism, not a special case only for Preflight.

## Additional registries and private release endpoints

Runway's v2 plan domain now also supports [first-class multi-registry publishing](2026-12-10-runway-multi-registry-publishing.md): OCI images and Helm charts (GHCR, Docker Hub, GitLab OCI, ECR, GAR, ACR, Harbor, Quay, private OCI), PyPI/TestPyPI, crates.io/private Cargo, Maven Central/private Maven, NuGet.org/Azure Artifacts, RubyGems, npm-compatible private GitHub/GitLab Packages, and Unity UPM-compatible registries. Each uses native registry-pack, registry-test, registry-publish legs with exact tested multi-artifact sets, a registered immutable registry connection, supported credential mode, Verify evidence and OpenApproval one-use release claim. OCI tag mutations require a prior-state precondition and provider-specific race safety; plain user-supplied endpoints and plaintext tokens are rejected. Go module publishing is a separate Source-tag/proxy-observation recipe.

The new code is plan validation and a transport-independent release guard, **not** a production registry connector or authenticated publishing endpoint.

## Remaining concrete work

1. Qualify deployed Verify verdicts that include policy revision, check receipts, current producer trust, and subject digest matching the v2 release contract.
2. Deploy OpenApproval's gate authority with Nathan/Gatekeeper machine grants; wire `ensure/claim/status/observe/uncertain` into the v2 Runway delivery DO with durable command/outbox records.
3. Build native production adapters: Xcode/Transporter, TestFlight cohorts, App Store Connect review/availability; npm hosted trusted-publish workflow, registry integrity readback; Google Play tracks.
4. Upgrade the v1 single-artifact flight coordinator into versioned multi-artifact runtime, with bounded reentrant work, approvals, runner capacity reserves, and provider readback.
5. Add first-class v2 REST/MCP tasks, release events, mobile/web console status, failure repair intents and auditable policy decisions.
6. Test against actual qualified Mac/Android hosts and hosted OIDC publishing, then start authorized per-app beta/package trials; **do not** cut over Preflight until all qualification gates pass.
