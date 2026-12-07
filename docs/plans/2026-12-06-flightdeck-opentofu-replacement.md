# Flightdeck-owned engine: directly replacing OpenTofu

**Product direction:** OpenTofu itself is in the replacement scope. A permanent Terraform/OpenTofu command wrapper is not the destination.

**Implementation status:** proposed design and work packages; no engine has been imported, implemented or qualified by this change.

**Relationship:** this decision updates the sequencing in the [deprecation assurance plan](2026-12-06-flightdeck-deprecation-assurance-plan.md). Its ownership, security, state and recovery requirements still apply. The [qualification ledger](flightdeck-deprecation-qualification.json) remains entirely unqualified.

## 1. The accelerated route

Flightdeck should own and ship its resource engine directly, beginning with a provenance-preserving **OpenTofu-derived Go core**. Reuse the established semantic implementation and provider ecosystem, then replace its execution, persistence and authoring boundaries behind explicit contracts. An unmodified pinned OpenTofu release remains a reference for compatibility testing. Optional legacy runners serve bounded migrations; they are not a prerequisite for starting native work or a permanent implementation hidden behind the UI.

The result is a maintained derived engine. It is not a clean-room rewrite, and retaining useful upstream code is compatible with replacing the original product and executable. We own releases, supported semantics, state migration, security fixes, diagnostics, APIs and qualification. Any future removal of inherited components must justify its benefit against its regression and maintenance cost.

| Approach | Role in Flightdeck |
| --- | --- |
| Run the original `tofu`/`terraform` executable | Optional, visibly labeled migration adapter; unmodified reference runs for testing |
| Fork/refactor the semantic core into `flightdeck-engine` | Recommended direct implementation: own binary and typed service contract, preserving mature behavior |
| Build a new engine from HCL/value libraries and provider RPCs | Possible later work, after a narrow independently qualified replacement exists; not the fastest route to broad correctness |
| Rewrite everything in Rust | No default requirement. Introduce Rust at a measured boundary where it improves the product and passes the same contract |

Native here describes Flightdeck's authority and engine interface. It does not imply that every cloud operation executes inside a Worker. The control plane stays Cloudflare-native; isolated Go engine jobs run in a qualified execution environment.

## 2. Verified source baseline and reuse seams

The source candidate is **OpenTofu v1.13.11**, released November 30, 2026, at commit **`6658f545663281227105d6de888dacedc2010bd2`**. Freeze the complete dependency closure and verified source/binary identities when importing it. This is a candidate baseline, not a claim that the fork's release process is already established. [S1]

The stable `internal/tofu.Context` is an actual integration seam: its options include plugin library, encryption, external modules, hooks and parallelism. Configuration loading, resource evaluation, graph execution, provider behavior, state and diagnostics are substantial reusable machinery. These are Go `internal` packages rather than a supported external SDK; the new facade belongs inside a controlled fork/module or an explicitly extracted internal library. [S2][S3]

The pinned dependency file also contains replacements: the apparent HCL requirement resolves to an OpenTofu HCL fork. Preserve the resolved dependency graph, checksums and replacements, not only the visible `require` versions. [S4]

| Reuse initially | Replace or extract deliberately |
| --- | --- |
| HCL parsing/evaluation, typed values, expressions and instance addressing | A versioned machine interface with explicit inputs and bounded diagnostics |
| Stable planning/apply semantics, resource graph and provider consistency checks | Flightdeck admission, clearance subjects, capability issuance and execution receipts |
| Provider discovery/protocol behavior under a pinned supported profile | Provider distribution policy, isolated process supervision and scoped credentials |
| State identity, private bytes, schema evolution and migration behavior | A qualified managed-state adapter and immutable checkpoint protocol |
| Existing regression fixtures and tests | Independent acceptance, differential, security and destructive recovery qualification |

### A critical extraction trap

Calling `Context.Apply` directly does not inherit every safety check performed by the surrounding backend. In the pinned implementation, the local backend validates saved-plan configuration/dependency selections and state lineage/serial. Apply orchestration installs state hooks, coordinates state locking and handles final persistence/recovery. Those obligations must be ported into the Flightdeck facade before bypassing the CLI/backend layer. [S5][S6]

The first extraction therefore includes a **guard ledger**: for each upstream check or persistence obligation, record its source, destination implementation, acceptance scenario and evidence. A thin RPC method around `Context.Apply` without those protections is an incomplete replacement.

Hooks are useful observations, but they are in-process callbacks. They are not a durable continuation, an external-effect fence, or proof of exactly-once cloud execution. A process crash still needs current-state and effect reconciliation.

### Do not promote the experimental engine by accident

The release source includes newer evaluation/planning/applying packages and an experimental-runtime shim. The shim explicitly describes an implementation under development and allows development breakage; the newer path also has incomplete operation coverage. Study these boundaries in a separate spike. Preserve stable semantics for the first supported engine profile and promote new internals only after independent qualification. [S7]

## 3. Target architecture

```mermaid
flowchart TD
  AUTHOR[Existing HCL and Effect authoring]
  API[Effect API and MCP]
  AUTH[DO admission and ownership]
  JOB[Isolated Flightdeck engine job]
  GUARD[Plan, state and capability guards]
  CORE[Derived stable Go semantic core]
  PROVIDER[Qualified provider processes]
  CLOUD[Cloud APIs]
  STATE[Managed state and effect journal]
  EVENTS[Structured events and evidence]
  AUTHOR --> API
  API --> AUTH
  AUTH --> JOB
  JOB --> GUARD
  GUARD --> CORE
  CORE --> PROVIDER
  PROVIDER --> CLOUD
  CORE --> STATE
  STATE --> AUTH
  CORE --> EVENTS
  EVENTS --> API
```

Use one isolated process/container per engine job initially. Do not infer safe tenant multiplexing from a mutex inside `Context`: global logging, environment variables, filesystem state, caches and provider processes need independent analysis. Share only qualified immutable caches, with separate writable job layers and secret boundaries.

The semantic core initially retains responsibility for the complete resource graph within an engine operation. Do not distribute individual graph nodes across DOs by intercepting hooks and assuming the Go call stack can resume elsewhere. Durable per-resource continuation is a separately proved architectural change.

### Proposed repository boundaries

| Boundary | Purpose |
| --- | --- |
| `engine/kernel/` | Isolated Go module containing the audited derived core and its applicable licenses/tests |
| `engine/kernel/cmd/flightdeck-engine/` | New bounded machine entrypoint inside the module's internal-package boundary |
| `engine/kernel/flightdeck/` | Plan, apply, observe, import and recovery facade; ported backend guards; versioned diagnostics/events |
| `engine/conformance/` | Independently defined scenarios, comparison rules and immutable failure corpus |
| `engine/reference/` | Acquisition manifests for an unmodified pinned upstream oracle; no credentials or production state |
| `packages/engine-contract/` | Shared wire schemas for jobs, artifacts, state preconditions, capabilities and outcomes |
| Existing delivery service | Effect policy/admission, clearances, operations, UI/MCP and evidence integration |

These are proposed paths. The current repository does not acquire those services merely because the plan names them.

### Engine interface

Expose typed operations such as `validate`, `plan`, `inspect_plan`, `apply_plan`, `observe`, `import`, `move`, `detach`, `cancel_request` and `reconcile`. Support depends on the qualified profile. Every mutation requires the authority's job/target/clearance references, expected state revision and capability; it cannot accept arbitrary shell arguments or caller-authored proof of approval.

A sealed plan binds the Flightdeck engine build and schema, upstream ancestry, source/module closure, provider binaries and schemas, state lineage/revision, target ownership generation, significant inputs, policy and review digest. Cross-build or cross-engine saved-plan compatibility is a separate supported claim. Migration normally invalidates old saved plans and creates a newly reviewed Flightdeck plan.

Return structured resource changes, diagnostics and phase events. A compatibility CLI can consume this same interface later. The UI and MCP should never need to parse console prose to infer whether an effect happened.

### State persistence

The first qualification can retain the complete existing state representation and use a controlled state-manager adapter. A managed DO/R2 state service then replaces the backend boundary through explicit lock, freshness, partial-state and persistence contracts. Changing storage is not permission to discard provider-private bytes or identity metadata.

The durable journal distinguishes request issuance, uncertain effects, observed results, partial state and committed checkpoints. A provider RPC can itself issue several cloud API writes, so journaling that RPC does not create cloud-level atomicity or idempotency. A runner crash may require re-observation and a new plan; transparent continuation is advertised only where its recovery protocol is qualified. The authority retains affected scopes until recovery establishes a safe next action.

## 4. Authoring and compatibility

Existing HCL is valuable migration surface and should be preserved through the derived core's declared compatibility profile. It must be tested, not assumed compatible with every historical or future Terraform/OpenTofu release.

Effect-native authoring can compile into a sealed supported configuration bundle with source maps. Initially that may use the inherited configuration representation or generated HCL/JSON where its semantics are adequate. A direct typed intent representation is introduced only when its mapping of dependencies, unknowns, defaults and lifecycle behavior is qualified. TypeScript authoring must not silently bypass resource planning by directly calling cloud APIs.

Provider compatibility, configuration-language compatibility, state migration and saved-plan compatibility remain separate matrices. A native Cloudflare API adapter can coexist with a provider-backed path only under explicit ownership; converting between their states is a qualified migration, not an implicit cast.

The optional legacy adapter is clearly labeled in UI/MCP, has named targets and a retirement criterion, and never becomes an automatic fallback when the native engine rejects a feature. A new native target does not have to deploy Atlantis or an upstream CLI first.

## 5. Agent-assisted implementation and independent verification

Agents can accelerate interface extraction, mechanical refactors, schema generation, adapters, fixture expansion, differential triage and UI integration. Preserve traceable source and reviewed requirements while doing so. The implementation author cannot redefine a failing acceptance criterion in the same uncontrolled step.

Use four complementary evidence sources:

| Evidence | Question it answers |
| --- | --- |
| Retained upstream tests | Did the fork regress covered inherited behavior? |
| Unmodified pinned OpenTofu reference | Does the candidate disagree on supported shared semantics under matched inputs? |
| Independent contract/property/provider-effect models | Does it satisfy Flightdeck's invariants, including ones upstream never promises? |
| Real isolated provider accounts and fault injection | Do actual effects, permissions, propagation, state persistence and recovery meet the claim? |

Compare action kinds, identity, replacement reasons, typed values, dependency constraints, diagnostic severity, provider requests and state outcomes. Do not compare only terminal output or demand byte-identical opaque plans. Any normalization of timestamps, IDs or independent operation ordering is explicit and reviewed; it must not erase a destructive difference.

Use deterministic provider fixtures/transcripts for exact failure points, and separate equivalent disposable environments for live comparisons. Never let two engines mutate the same production target to produce a differential result. Freeze some independent scenarios and preserve every unexplained disagreement in a regression corpus.

Classify differences as a Flightdeck regression, an independently established upstream defect, an intentional reviewed behavior change, unsupported capability, or insufficient/nondeterministic evidence. Agreement is useful evidence, not universal correctness: both engines can share an inherited bug.

The existing 28 gates remain. Native evaluation requires applicable common A gates and E gates, with independent-oracle cases added to E01/E02/E03/E04/E08/E09/E12. Tests are requirements until evidence is attached; copying tests does not complete qualification.

## 6. Provenance, licensing and maintenance

The pinned OpenTofu source uses MPL-2.0. Retain its applicable notices and covered-source obligations when distributing the derived engine. Original separate Flightdeck files can have different terms; copied/refactored code does not acquire a new provenance merely because an agent rewrote it. Add an explicit repository license map when importing the core rather than applying the existing root MIT label to everything. Preserve source availability matching each distributed engine build. [S8][S9]

Keep an import manifest mapping upstream repository/commit/path/blob/license to destination and modifications. Inventory provider and library licenses separately. Do not treat current HashiCorp Terraform source as interchangeable with the MPL source baseline. OpenTofu's own development guide identifies that provenance boundary and has a distinct upstream contribution policy; this proposal does not promise acceptance of generated patches upstream. [S10]

A maintained fork needs security intake, reviewed upstream updates, dependency/build attestations, release rollback boundaries and compatibility evidence for each supported profile. Retiring the upstream executable does not remove that maintenance work. The reference engine remains pinned until an independently reviewed change updates the comparison baseline.

## 7. Buildable slices

| Slice | Concrete output | Completion evidence |
| --- | --- | --- |
| N0. Reproducible source baseline | Audited source/dependency/license manifest, retained tests and unmodified reference acquisition | Candidate and reference identities independently verifiable; no source/provenance ambiguity |
| N1. Native validation and planning | `flightdeck-engine` calls the stable core through a typed facade, with structured changes and diagnostics | Matching supported planning semantics plus independent value/graph invariants; no original CLI in the candidate path |
| N2. Qualified native apply | Ported backend guards, isolated providers, state-manager integration, effect journal and recovery | Stale plan/state rejection, exact-plan execution, partial-state persistence and lost-response recovery against disposable resources |
| N3. Managed Flightdeck state | DO ownership/admission plus verified R2 plans/checkpoints and a qualified managed backend | Crash, conflicting writer, upload failure, restore and GC/pending-reference races pass |
| N4. Product integration | Native capability profiles, real change review, clearance, execution and recovery through UI/MCP | Equivalent policy/authority on every surface and source-linked evidence |
| N5. Native adoption and expansion | Two-sided incumbent handoff, no-op adoption, explicit unsupported behavior and broader qualified providers | Per-family retirement certificates and documented reverse-transfer or forward-repair boundary |

Authority hardening and N0/N1 can proceed in parallel. Native apply still waits for the applicable admission, isolation, state and recovery gates. Optional legacy migrations can proceed independently when useful; they do not define the critical path for the engine product.

The immediate engine milestone is **a reproducible Flightdeck-owned planning binary, with the inherited semantic core and independently checked output**. The next milestone is a real native apply that survives partial failure. This changes the build sequence from wrapper-first to direct engine ownership while retaining the safety requirements.

## Sources

- [S1] [OpenTofu v1.13.11 release](https://github.com/opentofu/opentofu/releases/tag/v1.13.11).
- [S2] [Pinned architecture](https://github.com/opentofu/opentofu/blob/6658f545663281227105d6de888dacedc2010bd2/docs/architecture.md).
- [S3] [Pinned Context and options](https://github.com/opentofu/opentofu/blob/6658f545663281227105d6de888dacedc2010bd2/internal/tofu/context.go).
- [S4] [Pinned dependency closure](https://github.com/opentofu/opentofu/blob/6658f545663281227105d6de888dacedc2010bd2/go.mod).
- [S5] [Saved-plan configuration/state guards](https://github.com/opentofu/opentofu/blob/6658f545663281227105d6de888dacedc2010bd2/internal/backend/local/backend_local.go).
- [S6] [Apply orchestration and state lifecycle](https://github.com/opentofu/opentofu/blob/6658f545663281227105d6de888dacedc2010bd2/internal/backend/local/backend_apply.go).
- [S7] [Experimental runtime boundary](https://github.com/opentofu/opentofu/blob/6658f545663281227105d6de888dacedc2010bd2/internal/tofu/context_temp_runtime.go).
- [S8] [Pinned source license](https://github.com/opentofu/opentofu/blob/6658f545663281227105d6de888dacedc2010bd2/LICENSE).
- [S9] [Mozilla MPL FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/).
- [S10] [Pinned development and provenance guidance](https://github.com/opentofu/opentofu/blob/6658f545663281227105d6de888dacedc2010bd2/contributing/DEVELOPING.md).
