# Runway Flight Plan v2: native mobile builds and Maestro CI

**Status:** proposed plan-domain contract and validation tests only. The live v1 Runway delivery REST/MCP API and executor **do not accept or execute this schema**. Tracked by [Runway migration PR #82](https://github.com/gmackie/flightdeck/pull/82). 

## Required native compute

The planned v2 `build`, `maestro` and `sign` legs now each require a validated `compute` object: `os` (`macos/linux/windows`), `arch`, `pool`, exact `capabilities`, `resources` (`cpuMillicores`, `memoryMiB`, `scratchMiB`), and `isolation`. An optional exact `hostId` supports host affinity after SimLock chooses/leases a device. iOS requires macOS and a pinned Xcode capability; Android build legs require the Android SDK; Maestro requires its CLI and compatible simulator/emulator/device provider; credentialed signing uses isolated signing-capable compute.

The [Runway compute fleet specification](2026-12-10-runway-runner-compute-fleet.md) supplies the actual atomic resource reservation, heartbeat/health and cleanup/quarantine contract. This contract is **proposed v2 plan validation**, not a completed production runner dispatch adapter.

## Decision

A Flight Plan is a single versioned DAG of artifact-producing and evidence-producing **flight legs**. For a cross-platform app, Runway orchestrates iOS simulator and archive builds on Mac workers, Android emulator and bundle builds on the qualified Android/Linux fleet, independent Maestro CI legs, Verify decisions, native signing legs and TestFlight/Google Play release legs. No Preflight subprocess or independent Preflight release workflow is necessary after the verified migration.

The initial proposed typed contract is implemented as a **pure validator** in `packages/delivery/src/mobile-flight-plan-v2.ts` with tests. Its `schemaVersion: 2` is intentionally distinct from existing Runway v1. It includes explicit artifact and evidence output keys to make a multi-artifact graph possible. The complete v2 runtime with exact attempt/receipt bindings and immutable manifest sets must be implemented before dispatch.

## Sample flight DAG

```mermaid
flowchart TD
  S[Exact Source and Configuration] --> IS[iOS Simulator .app]
  S --> IA[iOS Archive]
  S --> AE[Android Emulator APK]
  S --> AB[Android Unsigned AAB]
  IS --> IT[Maestro iOS CI]
  AE --> SIGNI[Sign IPA]
  AE -->|same declared config| IT
  AB --> SIGNA[Sign AAB]
  AB -. same declared config .-> AT
  AE --> AT[Maestro Android CI]
  IT --> V[Verify Evidence]
  AT --> V
  SIGNI --> AI[App Store Connect / TestFlight]
  SIGNA --> GA[Google Play Internal]
  V --> AI
  V --> GA
```

**Diagram note:** both `ios-archive` and `ios-simulator` share the exact effective configuration digest, as do `android-bundle` and `android-emulator`. The actual Maestro test consumes only the simulator/emulator binary; the drawing's dotted conceptual alignment edges indicate configuration parity, not executable build dependencies. The v2 validator checks matching configuration digests, application identity and Create variant before declaring an eligible store leg.

### Recommended layout of legs and artifacts

| Leg | Platform | Inputs | Immutable output / evidence |
| --- | --- | --- | --- |
| `ios-simulator` | Mac/Xcode | Source + recipe + config | `ios-simulator-app` (.app) |
| `android-emulator` | Android-capable worker | Source + recipe + config | `android-emulator-apk` |
| `ios-maestro` | SimLock-owned Mac/iOS Simulator | `ios-simulator-app` + flow digest + device | `ios-maestro-results` |
| `android-maestro` | Emulator/qualified device | `android-emulator-apk` + flow digest + device | `android-maestro-results` |
| `ios-archive` | Mac/Xcode | Same source/config; archive recipe | `ios-archive-artifact` |
| `android-bundle` | Android-capable worker | Same source/config; bundle recipe | `android-upload-aab` |
| `ios-sign` | Isolated credentialed signer | `ios-archive-artifact` + signing grant | `ios-signed-ipa` |
| `android-sign` | Isolated credentialed signer | `android-upload-aab` + signing grant | `android-signed-aab` |
| `verify-maestro` | Verify authority | Exact evidence IDs from both Maestro legs | A specific immutable policy verdict |
| `ios-store` | App Store Connect adapter | Signed IPA + trusted Verify verdict | Upload/processing/availability observations |
| `android-store` | Play adapter | Signed AAB + trusted Verify verdict | Track upload/processing/availability observations |

The sample plan is directly exercised in `packages/delivery/tests/mobile-flight-plan-v2.test.ts`. Both platform build families run concurrently, and Maestro tests start only once their precise test binaries are installed on a qualified device. Signing can take place while tests run because authorization and credentials stay in a separately fenced context; publication still requires Verify's final decision and OpenApproval clearance.

## Maestro CI as a Runway native leg

`kind: "maestro"` is a **first-class leg**, not an opaque shell step in `kind: "build"`. It declares:

- `platform`, `variantId`, `applicationId`, the exact `inputArtifactKey` and `evidenceKey`.
- A repository-relative `suite.path` and pinned flow-tree `suite.digest`; source paths are not arbitrary remote URLs.
- A device matrix with stable logical IDs, kinds and bounded `shards`. iOS currently targets Xcode Simulators; Android supports appropriately qualified emulators or physical devices. IDs are **logical requested device identifiers**, not unverified runner UDIDs.
- The pinned adapter revision, dependency DAG, max attempts, required checks and clearance policy.

At runtime Runway must resolve a host reservation, then acquire a SimLock device lease on that *specific* host, bind the returned worker identity and device UDID, stage and hash-verify the simulator/emulator artifact and install it. Only then can it run Maestro on the device using its native executor. Never run a test command on a different Mac while holding someone else's simulator lease.

### Actual CLI invocation contract

Maestro's current CLI exposes `--device` **before** the `test` subcommand and can emit a JUnit XML report, debug output and screenshots/video in a designated results directory. A proposed runner execution on the lease's owning machine is:

```sh
maestro --device="${LEASED_DEVICE_ID}" \
  test \
  --format=junit \
  --output="results/junit.xml" \
  --test-output-dir="results/maestro" \
  --debug-output="results/debug" \
  -e "APP_ID=${VERIFIED_APPLICATION_ID}" \
  .maestro/
```

The exact run environment and platform-specific installation happen **before** this command. The quoted values are runner-provided references, not arbitrary agent strings; never put credentials or sensitive user fixtures in Maestro report data. Record the CLI version and plugin/checksum, device OS/model, app/bundle ID, assigned host+device lease, test data fixture reference, backend revision, flow digest, screenshots, videos, logs, timestamps and exit status. The JUnit report, screenshots and videos must have their own hashed artifact references. A zero exit is not by itself a trusted Verify verdict.

**Sharding:** one Maestro leg can be instantiated as bounded per-device/per-shard attempts; for local runners, `--shard-split` divides flow execution and `--shard-all` repeats all flows across devices. Make shard assignments explicit in the attempt binding and do not silently mark a partially missing shard as successful. Gate success requires all required shards and suites to report, not just the first passing one.

Sources: [Maestro CLI commands](https://docs.maestro.dev/maestro-cli/maestro-cli-commands-and-options), [Test reports and artifacts](https://docs.maestro.dev/maestro-flows/workspace-management/test-reports-and-artifacts), [Device selection](https://docs.maestro.dev/maestro-flows/flow-control-and-logic/specify-and-start-devices).

## Outcome and security model

Runway runtime must not implicitly convert a Maestro process exit into a satisfied SHIP, PRD or production gate. The implementation must produce:

1. An immutable attempt subject/receipt with pinned source, manifest/artifact, test suite digest, device lease and identity, backend config, runner version and outcome (success/failure/unknown).
2. Evidence manifest containing per-flow reports, screenshots/video, logs and digest-bearing references.
3. A Verify verdict that matches an exact published verification policy and all required evidence keys. A Verify `pass` on a different artifact, config, app identity, policy revision or run does not qualify.
4. OpenApproval policy and Gatekeeper authority for the exact signing/release audience and store track, with proper expiry and replay protection.
5. An idempotent provider operation and observed store processing/distribution state; a POST succeeding is not a released app.

Unknown host/device status, missing artifact, mismatch, incomplete shard, expired proof, or changed signing identity must hold downstream legs. An unknown provider or runner outcome must be read back under the original operation ID; a new attempt is not a shortcut to duplicate a submission.

## Agent workflow and customer UX

Agents can request an entire cross-platform flight, inspect per-leg progress and evidence, replay bounded events, and get human/auto clearance while keeping work anchored in Kanbanger intent/SHIP/PRD. Runway exposes the same plan DAG and verified state in mobile/web/MCP; expensive interactive device sessions are separate actions/leases, not part of loading a flight dashboard.

UI: a single Flight with two visible side-by-side lanes (`iOS`, `Android`), distinct `Build`, `Test`, `Verify`, `Sign` and `Store` markers; expand a Maestro leg into per-device progress, screenshots/videos, JUnit cases, logs and failures. A failing test links to exact device, screenshot frame and Source revision, with an agent-SDLC repair intent or retry action only when policy and observed cleanup allow it.

## Additional npm release legs

The v2 proposed Flight Plan also supports **`npm-pack`** (resource-budgeted Node/npm tarball build), **`npm-test`** (install/test the exact tarball), and **`npm-publish`** (unique package/version writer, downstream Verify, pinned hosted OIDC publisher workflow and provenance policy). It refuses untrusted self-hosted trusted-publisher environments, unverified tarballs, duplicate version writers and unsupported provenance claims. See the [automated release RFC](2026-12-10-automated-store-and-npm-releases.md).

## Registry publishing for other ecosystems

The v2 Flight Plan now also supports registry-pack / registry-test / registry-publish over an immutable registry connection with a full artifact set. This covers OCI images, Helm charts, Python wheels and sdists, Cargo, Maven, NuGet, RubyGems, GitHub/GitLab private npm and Unity UPM. Each publish requires downstream Verify evidence from the exact bundled artifacts. The [multi-registry RFC](2026-12-10-runway-multi-registry-publishing.md) defines supported providers, credential strategies, safe OCI tag preconditions and real adapter readback requirements.

## Next implementation steps

1. Integrate v2 typed plans into a versioned `Flight Manifest v2`, including a set of immutable artifact records and per-leg output references. Do not mutate the existing v1 `FlightInputs.artifact` or `OperationReceipt.artifact` semantics.
2. Extend v2 clearance subjects, executor receipt and storage codecs to bind output artifact keys, Maestro evidence, host/device identities and per-platform store targets. Add compatibility and anti-downgrade guards.
3. Port Preflight runner and SimLock integration behind Runway's fixed executor binding, qualifying host+device fencing, simulator install and JUnit/screenshots upload.
4. Implement actual iOS/Android build recipes, cache keys, SDK toolchains, isolated signing workers and store state observers.
5. Add first-class Maestro event/task/REST/MCP projections and responsive flight dashboard detail.
6. Test a representative iOS/Android Flight Plan with valid and failing Maestro flows, disappearing devices, duplicate runs, stale receipts, partial provider success and approval revocation. Run beta store publication only after authorized qualification.
