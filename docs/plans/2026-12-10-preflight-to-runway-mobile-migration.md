# RFC: Absorb Preflight into Runway mobile delivery

**Status:** proposed migration; implementation phase 0 underway  
**Decision date:** December 10, 2026  
**Canonical platform:** Runway (currently implemented in `gmackie/flightdeck`, eventually `gmackie/mono`)  
**Retiring product:** Preflight; not a first-class service in the new monorepo

## 1. Decision and non-goals

Runway becomes the product and control plane for builds, artifacts, tests, signing, approvals, delivery, rollout, observation, and recovery across **web, Workers/Durable Objects, container, iOS, Android, and OTA update** targets. This includes Preflight's native build/test/release functionality. There is one Flight Plan/Flight Manifest conceptual model, a single Runway UI, and first-class web/mobile/MCP surfaces.

Do **not** equate the product merge with an immediate physical migration. Keep existing Preflight app identities, runner credentials, active workflows and release history available until each migration gate passes. No live runner, app identity, Apple/Google account, secret, store target or release is switched by this RFC. The existing Preflight sources and current Store/runner adapters are not verified as accessible from this repository; do not invent imports from inaccessible repositories or assert production support.

Runway's native existing release authority remains authoritative for its current, qualified behavior. The standalone Go engine is locally qualified for the features stated in its README, not production mobile CI or store delivery. This RFC does not activate its unqualified provider paths.

**Non-goals:** forcing Expo as the build system; replacing SimLock's device lifecycle; dropping existing bundle IDs, Play package IDs or Apple team mappings; turning successful upload into an assertion of store availability; deploying unverified new mobile service bindings; changing existing store production releases during migration.

## 2. Ownership after consolidation

| Responsibility | Authority |
| --- | --- |
| Application/product registry; service type, owners and web/mobile/MCP presence | **Create**; published to Atlas |
| Repositories and exact source trees | **Source** (retain prior ForgeGraph/GitHub bindings until proven migrated) |
| Plans, artifact bundles, native build scheduling, fleet reservations, signing operations, store and OTA release, recovery | **Runway** |
| Required tests, evidence, rule evaluations and verified candidate verdicts | **Verify** |
| Policy-based automatic decisions and auditable human clearances, two-person rules, break glass | **OpenApproval** |
| Identity, people/groups, resource entitlements, ABAC enforcement | **Nathan, People and Gatekeeper** |
| Mobile crash, version/cohort, and rollout health telemetry | **Dataflare** |
| Intent, PRD/SHIP, work items and satisfaction/acceptance gates | **Kanbanger + agent-SDLC** |
| Secret material and short-lived provider grants | **Runway secret subsystem**, with policy from OpenApproval |
| Simulator lease ownership and lifecycle | **SimLock**; Runway coordinates the native runner and retains assignment/evidence |

Preflight becomes an **import/projection adapter** used during transition and then is archived. Do not keep a permanent parallel Preflight source of truth. The fleet agents/host daemons remain distinct low-level executors, not separate customer-facing products.

## 3. One manifest for every release

Retain the immutable Flight Plan (the template/policy graph) and introduce a **Flight Manifest v2** (the exact release candidate's artifact collection). The manifest identifies everything required for a release—not just a Docker image or Worker script.

```yaml
schemaVersion: runway.dev/flight-manifest/v2
application:
  catalogRef: create://apps/example
  ownershipRef: people://groups/mobile
  specificationRef: kanbanger://prds/example@sha256:...
source:
  repositoryRef: source://repositories/example
  commit: "<exact 40-character commit>"
  treeDigest: "sha256:<exact tree digest>"
configurationDigest: "sha256:<canonical configuration digest>"
targets:
  - id: api
    kind: cloudflare.worker
    artifactRef: "r2://runway-artifacts/<digest>"
  - id: ios-simulator
    kind: mobile.ios.simulator
    applicationId: com.example.app.dev
    artifactRef: "r2://runway-artifacts/<digest>"
  - id: ios-store
    kind: mobile.ios.distribution
    applicationId: com.example.app
    signingIdentityRef: secrets://apple/team/distribution
    artifactRef: "r2://runway-artifacts/<digest>"
  - id: android-store
    kind: mobile.android.distribution
    applicationId: com.example.app
    signingIdentityRef: secrets://google/play/upload
    artifactRef: "r2://runway-artifacts/<digest>"
  - id: js-ota
    kind: mobile.expo.ota
    runtimeVersion: "2.4.0"
    channel: production
    artifactRef: "r2://runway-artifacts/<digest>"
```

This is **proposed schema**, not an accepted Runway command, and the URLs are illustrative placeholders. The actual manifest uses immutable content-addressed references, bounded canonical serialization, a cryptographic digest, immutable signing/configuration/source provenance and a reviewable diff. The bundle includes dSYMs, Android symbols/mappings, Hermes/JS sourcemaps, test evidence and SBOM/attestations where appropriate.

Two different iOS outputs—simulator artifact and signed distribution IPA—are *not the same artifact*. Build numbers/Android version codes must be allocated under platform identity locks; no retries may increment them without an explicit new candidate outcome.

### Existing v1 mismatch to fix

The present `packages/delivery` model enforces **at most one `build` leg per flight**, and `FlightInputs` has exactly one nullable `artifact`. That cannot express backend + iOS + Android builds and artifact promotions as one authoritative flight. Do not shoehorn three artifacts into one artifact field or claim multi-platform equivalence.

A pure, fail-closed proposed v2 mobile plan graph validator now lives in [mobile-flight-plan-v2.ts](../../packages/delivery/src/mobile-flight-plan-v2.ts), with a concrete [native-build + Maestro CI flight-plan design](2026-12-10-mobile-ci-flight-plan-v2.md). The live v1 service still does not accept or execute those plans. Introduce versioned v2 fields for artifact sets, `artifactKey` on relevant legs, platform-specific target identity, derivation relationships (unsigned -> signed -> uploaded), and separately fenced store/rollout resources. Preserve v1 compatibility; explicitly reject v2 on v1 endpoints until adapters, validation, persistence, clearance hashing and executor receipts are upgraded. No partial semantics silently mapped onto v1.

Bridge path before v2 is complete: use **separate existing v1 flight runs per immutable artifact** and a read-only parent release grouping. Do not treat the grouping as a transaction, shared clearance or atomic store release.

## 4. Mobile target and recipe model

### Target matrix

| Family | Build/test output | Distribution |
| --- | --- | --- |
| iOS simulator | Xcode simulator app; arm64/x86_64 as applicable | SimLock-owned simulator; Maestro/XCTest |
| iOS device/development | Provisioned native .ipa | Registered internal devices/dev clients |
| iOS TestFlight | Signed store .ipa; dSYM | App Store Connect upload, processing, tester groups |
| iOS production | Same approved binary when supported | Review, release/scheduled/phased availability |
| Android emulator | APK; test-matrix-specific ABI | Emulator and Maestro/instrumented tests |
| Android internal/beta | Signed AAB/APK according to distribution | Play internal/closed/open test tracks |
| Android production | Approved AAB | Play managed rollout and health checks |
| JS OTA | Runtime-version- and channel-bound update | Expo Updates compatible service or a qualified owned adapter |

Native recipes: `xcodebuild` + pinned Xcode, CocoaPods/SwiftPM and Fastlane (optional), or Gradle + pinned JDK/SDK/NDK; Expo prebuild/dev-client and `eas build --local` are **optional providers**, never mandatory. `eas build --local` has documented caching/toolchain/version and secret-environment limitations. Native self-hosted mode needs explicit toolchain pinning and cache control. See https://docs.expo.dev/build-reference/local-builds/ and https://docs.expo.dev/develop/development-builds/introduction/.

Each recipe records toolchain digest, lockfile, plugin/config revisions, source+tree, app identity, effective environment, outputs, stdout/stderr redaction, artifact hash, and machine capabilities. Failure to prove output provenance blocks distribution.

### OTA rules

OTA updates must be compatible with the installed binary's declared `runtimeVersion` and channel. Require a separate Verify decision and OpenApproval policy for externally visible changes. An OTA JS bundle is not a replacement for a required native rebuild (new native modules, entitlements or config plugins). Capture backend min/max compatible API versions and rollback ability for future launches. Do not assume OTA rollback can remove a binary already installed.

## Runner fleet and monitored compute allocation

Runway now has an additive proposed resource-aware runner domain, SQLite Durable Object store, REST/MCP health telemetry and a responsive fleet tab. Every native build/Maestro/sign flight leg in proposed plan v2 declares OS, architecture, capabilities, CPU millicores, available memory MiB, scratch disk MiB, pool and workload isolation. See [Runner fleet architecture and qualification](2026-12-10-runway-runner-compute-fleet.md). The current live v1 executor does **not** yet acquire these reservations or dispatch to the Preflight/Mac worker fleet.

## Automated store and package releases

The v2 domain introduces [automated release admission](../../packages/delivery/src/release-automation.ts) via trusted Verify verdicts and OpenApproval one-use claims, plus native `npm-pack`/`npm-test`/`npm-publish` Flight Plan legs. The planned system covers TestFlight processing and tester availability, App Store review submission and observed storefront availability, Google Play tracks, and hosted-OIDC npm publishing. Routine bounded releases can be policy-auto-approved; high-impact changes and external platform review remain asynchronous. See [full automated release contracts](2026-12-10-automated-store-and-npm-releases.md). The v1 production executor has not implemented these v2 operations.

## 5. Cloudflare control plane, physical execution

Runway's Workers/SQLite Durable Objects remain the durable authority for plans, attempts, idempotency, orchestration, audit, candidate records, actor permissions, credential references and provider observations. R2 retains immutable artifacts, logs, screenshots and videos subject to retention/ACL policies. D1/read models are projections, not authority for completion or approval. Queues/workflows and event outbox provide asynchronous work with durable retries.

Native workloads go to attested/enrolled **Mac minis** for Xcode, simulators and Apple signing; Linux/Windows-compatible or Mac workers may execute Android as qualified. Existing Hetzner CI agents may host Linux workloads, with outbound cloudflared tunnels or existing Tailscale transport during migration. Cloudflare's own build workers/containers are viable for supported *non-Apple native* workloads; do not claim macOS/Xcode execution inside Workers or Cloudflare Containers.

Maintain three *separate* leases:
1. Runway operation/attempt claim fencing (only the current attempt can publish receipts);
2. Native host reservation for CPU/RAM/disk/toolchain/signing resource capacity and process cleanup;
3. SimLock device lease for one actual simulator/emulator and lifecycle control.

SimLock does not execute arbitrary test commands. Dispatch Maestro/XCTest via the native executor **on the same verified host** as the SimLock device; bind lease, host identity, UDID, installed artifact and test attempt. A lease expiry alone never proves that owned processes or keychain entries are cleaned. Quarantine host/device capacity after an uncertain cleanup until reconciled.

Before replacing runner registration, inventory current Preflight workers and heartbeats, OS/toolchains, disk pressure, available simulators, Xcode versions, signing capability, runner identity and network egress. No DNS/runner enrollment/traffic cutover based on heartbeat alone.

## 6. Secrets, store connections and approval boundaries

Runway secret management stores only sealed ciphertext, metadata/ACLs, provenance and rotation state in its control plane. Plaintext is delivered only through an approved, time-bounded operation to a specifically authorized build/signing process. It never enters manifests, source repos, logs, agent context, MCP tool outputs or generic environment variables of untrusted build code.

Separate **untrusted compile** from **credentialed sign/publish** jobs. Protect Apple team identity, distribution certs, provisioning profiles, keychain material, App Store Connect API keys, Google Play service account permissions, upload keystores and Expo provider tokens. Prefer scoped ephemeral grants and platform-specific signing services. Rotate/migrate service identities under explicit replay-safe approval and retain proof of access changes.

Clearance binds an exact plan, digest, source tree, build recipe, artifact, target, store account, audience/track, rollout %, policy revision, expiry and predecessor evidence. OpenApproval may automatically grant routine low-risk actions on sufficient evidence; two-person review remains possible for sensitive production/secret/account mutations. No human approval should be fabricated from an agent token.

Apple distinguishes upload, binary processing, TestFlight availability, review, distribution and later observed adoption (https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/). Google's tracks and rollout stages need their own observed states. Runway must preserve the provider response and read back operations by stable external IDs; never infer success from a successful HTTP POST or callback alone.

## 7. Store state, fleets and UI

Runway's app workspace should answer: what blocks a build; what exact source/config is running; where each binary/OTA version is distributed; what the store actually observed; what the runner fleet is doing; and what needs an agent or human decision.

Runway navigation:
- **Flights**: grouped application release progression, per-platform legs, exact manifest, clearance and readback.
- **Apps**: identity, variants, Expo/native recipes, channels, backend API compatibility, owners, readiness.
- **Builds & Artifacts**: immutable bundles, caches, symbol files, provenance, resource use and cost.
- **Device Lab**: SimLock lease status, live/recorded sessions, device matrix, Maestro/XCTest replay.
- **Fleet**: native workers/Hetzner capacity, health, trusted capabilities, drains, keychain isolation.
- **Connections & Secrets**: Apple/Google/Expo and Cloudflare account grants, readiness, expiration, policies.
- **Rollouts**: TestFlight, Play, phased availability, staged backend coordination, Dataflare cohort health.
- **History & Audit**: transitions, OpenApproval evidence, event history, manual interventions and reconciliation.

Responsive Kumo styling, dark/light, one-pane mobile and two-pane tablet. Promote diagnostics visually (segmented flight lanes, blockers, pending/unknown), without hiding exact evidence.

## 8. API, MCP, events and task contract

The existing `apps/delivery` REST/MCP APIs and Exact Clearance model remain the foundation. Add mobile domain endpoints and stable MCP tool families after a permissioned schema review:

- Registration: `runway.apps.list|get|reconcile`; `runway.mobile.targets.list|get|validate`
- Artifact operations: `runway.mobile.build.plan|submit|get|cancel|retry`, `runway.artifacts.get|verify`
- Native fleet: `runway.fleet.list|qualify|drain`; `runway.device.lease|release|session`
- E2E verification: `runway.mobile.test.plan|run|evidence`; Verify owns verdict issuance
- Store delivery: `runway.mobile.store.upload|reconcile|promote|rollout|halt`
- OTA: `runway.mobile.ota.plan|publish|reconcile|rollback`
- Auditing: `runway.clearance.read|request`; `runway.events.replay`; `runway.tasks.get|cancel`

These are **proposed tool names**, not deployed MCP extensions. Favor MCP tasks and domain events/subscriptions for operations that are not complete during a single request. Keep HTTP/MCP handlers thin over one command service; stream/replay revisioned event types (e.g. `runway.mobile.build.accepted`, `runway.device.lease.acquired`, `runway.store.processing.completed`, `runway.release.rollout.halted`). Consumers (Dataflare, Mailroom, agent-SDLC, Kanbanger) deduplicate events and may pre-cache authorized projections; never interpret a queued event as completion.

Every service/resource access requires Nathan+Gatekeeper ABAC validation, workspace/app ownership and audience-scoped operation checks. Opening an app in UI must not grant a connected MCP agent broader provider access than the user/operator has.

## 9. Migration contract and stages

The additive `packages/delivery/src/mobile-migration.ts` module is deliberately **read-only**. It sanitizes Preflight summaries into candidate iOS/Android target identities, flags missing platform IDs and active identity collisions, and labels source, signing, fleet and store capabilities **unknown**. It does not import secrets, move app rows, enqueue build jobs, or contact production stores. Tests cover sorted deterministic output, identity collisions, empty registrations, archived entries and no accidental extra-property copying.

**Stage 0 — Audit:** read Preflight app+variant registrations, source bindings, worker/host/toolchains, active/recent runs, provider connections, signing identities, store IDs, OTA channels and artifact digests. Compare with Create and Source. Record per-item old ID, new canonical ID, rewrite map, import cursor, last observed provider ID, confidence and unresolved blockers in a *private* migration ledger. Never place real credential details in the public repository.

**Stage 1 — Contract:** introduce versioned Flight Manifest v2, artifact set/derivation model, target-scoped events, migrations and canonical digest/receipt checks. Backward-compatible v1 reads and existing deployments remain unchanged. Run replay and migration tests before allowing writes.

**Stage 2 — Runner and lab:** enroll existing workers in Runway as legacy managed agents, preserving Preflight readback/operation IDs. Add host reservation and SimLock lease binding. Qualify one iOS simulator + Maestro path, then parallel Android. Physical signing/host cleanup and recovery evidence are mandatory.

**Stage 3 — Shadow builds:** for an app whose source and configuration are pinned, run the same commit/config under Preflight and Runway in isolated non-production lanes. Compare artifact identity, runtime behavior, test evidence, logs, hashes and costs; do not expect identical bytes when build reproducibility is not proven. Do not concurrently mutate a shared platform build number or provider target.

**Stage 4 — Beta releases:** migrate credentials via policy, not plaintext export. Qualify a low-risk TestFlight internal/Google Play internal build with stable provider IDs, upload readback and explicit user availability. Track asynchronous provider processing and retries. Demonstrate failure/unknown reconciliation without duplicate submissions.

**Stage 5 — Full flight:** coordinated backend + iOS + Android + OTA release using manifest v2, Verify, OpenApproval, Dataflare, Source and Kanbanger exact specs. Partial platform success, provider review delays, halted rollout and old app binary compatibility must be intentional states.

**Stage 6 — Retirement:** put Preflight write APIs and legacy worker dispatch into draining/read-only mode once shadow/production qualification passes. Keep read-only historical provenance and redirect links/CLI/MCP callers to Runway. Revoke or rotate now-unneeded Preflight credentials only after a backed-up/validated audit and no active operations. Archive Preflight UI/repositories later; do not delete receipts/artifacts required for support or compliance.

## 10. Qualification matrix (must pass before cutover)

| Gate | Success evidence |
| --- | --- |
| Identity and registration | All active, relevant Preflight app variants mapped to Create; conflicting bundle/package/store/team IDs reconciled; archived variants preserved |
| Source and provenance | Every candidate resolves to exact Source revision/tree, native recipe, configuration, signing identity and artifact digest |
| Mac/Android runners | Host and device leases fenced; liveness under long builds; lost heartbeat, cancellation, drain and uncertain cleanup rehearsed |
| Simulator tests | Known iOS and Android Maestro paths pass and failing tests retain video/logs and device identity; no host/lease mismatch |
| Release build | Source-pinned reproducible recipe plus separate simulator/signing artifacts; no unapproved credentials in compile job |
| Store upload and readback | TestFlight/Play internal flows observed through processing and tester availability; idempotency prevents duplicate upload |
| OTA | Channel and runtime compatibility guarded; rejected native mismatch and bounded rollback tested |
| Verify/OpenApproval/Gatekeeper | Exact evidence/clearance; automatic and two-person paths tested; stale or mismatched proofs denied |
| Event and MCP parity | Tools, tasks, replay cursors, authorization, store status and app/fleet reporting available in web and mobile |
| Production safety | Migration can roll back routing without duplicate writes, stale locks or lost audit; old executor remains as read-only/readback fallback during drain |

Neither the Preflight connector snapshot nor passing unit tests satisfy these gates. Explicitly record actual evidence, operator, observed timestamp and revision for every qualified capability. Cutover must be controlled per application, not by turning off the whole Preflight platform at once.

## 11. Dependencies, immediate blockers and implementation queue

Current inspected `gmackie/flightdeck` includes a real Runway delivery authority with an executor protocol, not a production mobile executor. Its README already documents unqualified mobile provider paths. The connected Runway build service required an authenticated native BuildDO runtime and did not provide build execution access during this review. The old Preflight source paths `gmackie/preflight-app` and `gmackie/preflight-runner` were previously recorded, but their GitHub sources returned 404 to the available connector on December 10, 2026. No code-level parity or import can be claimed until those sources are accessible. The Preflight read-only workspace can still supply a registration snapshot and recent workflow/worker observations.

Work items in dependency order:
1. Export authorized private legacy inventory, build/source bindings and credential **references only**; reconcile duplicate identities.
2. Land v2 multi-artifact schema and backwards-compatibility tests in `packages/delivery`.
3. Implement trusted `runway-native-executor` (Go or Effect 4) behind the existing fixed executor binding, including Mac enrollment, content-addressed build inputs and fenced readback.
4. Port Preflight native recipes, device/SimLock coordination and signing adapters, with contract/integration tests; do not reimplement SimLock device lifecycle.
5. Add Apple/Google store observation adapters, independent provider state machine and upload idempotency.
6. Build mobile-specific UI, REST and OAuth MCP tools/resources/tasks/events over the same authority.
7. Install into `gmackie/mono` at `apps/runway` and `packages/runway-*` after the monorepo import preserves Git history, package licensing and dependency validation.
8. Begin scoped app-by-app shadow and beta release migrations; archive Preflight only after live cutover evidence.

## References

- Runway delivery control plane: [apps/delivery/README.md](../../apps/delivery/README.md)
- Runway executor and operation fencing: [executor-contract.md](../../apps/delivery/docs/executor-contract.md)
- Runway Go engine qualification: [engine/README.md](../../engine/README.md)
- Expo local EAS constraints: https://docs.expo.dev/build-reference/local-builds/
- Expo development build alternatives: https://docs.expo.dev/develop/development-builds/introduction/
- Apple build uploads and processing: https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/
- Maestro CLI: https://docs.maestro.dev/maestro-cli
