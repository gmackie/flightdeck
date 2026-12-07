# Bazel profiles, execution modes, and qualification

Research and planning date: 2026-12-07.

Status: implementation plan. The existing [Flightdeck PR 76](https://github.com/gmackie/flightdeck/pull/76) supplies a durable orchestration prototype, profiles, plugin contracts and gateway tests. It does not qualify a real runner, an enterprise Source snapshot, a shared cache, or Verify evidence ingestion. Requirements below describe work to build and prove, except where explicitly identified as the inspected baseline.

The product boundary is a reproducible, observable build from pinned inputs to retained artifacts and applicable evidence. Bazel compatibility lets Flightdeck improve that experience while Source remains the input authority and Verify remains the acceptance authority. A core fork is a conditional optimization, not a prerequisite for the platform.

## 1. Compatibility policy

The upstream release endpoint resolves to **Bazel 9.3.3**, a patch LTS release dated 2026-11-19. This agrees with the prototype's provisional Bazel pin. It is a starting qualification candidate, not evidence that every repository or language combination works. [Upstream release](https://github.com/bazelbuild/bazel/releases/tag/9.3.3).

Publish a compatibility catalog whose entries bind the Bazel binary digest, embedded runtime, runner image, host/execution/target platforms, rule versions, compiler versions, module lockfile format, collectors, and backend capabilities. A repository selects a qualified entry or requests a canary qualification. A version string without retained binary and recipe identities is insufficient.

The first supported lane is Linux x86-64 with whole-invocation execution. Linux ARM64 becomes supported only after its compiler, native dependency, cache and artifact fixtures pass. macOS and Windows require their own execution adapters and qualification; adding those platform names to a schema does not supply a fleet. Keep the platform model extensible for the mobile build system without making those runners a dependency of the first Cloudflare-native service.

Use three release channels: `qualified`, `canary`, and `deprecated`. Upgrades create a new catalog revision and recipe digest. Existing admitted builds retain their original recipe. Security revocation is a separate operation that blocks affected new admissions and identifies evidence requiring reassessment. Maintain an explicit support window and owner for each qualified combination rather than promising compatibility with all historical Bazel releases.

Remote-compatible rules must declare tools and inputs through Bazel's rule/toolchain mechanisms. Host-installed compilers, implicit compiler state, and host-dependent repository setup require scrutiny. Bazel documents these as common sources of remote-execution incompatibility. [Rule adaptation requirements](https://bazel.build/remote/rules).

## 2. Resolve the complete build before admission

Retain a canonical `BuildSpecV2` with the following fields, as defined in the control-plane chapter. Reserve the recipe document/digest for its reusable engine, toolchain, plugin, and configuration distribution; the complete specification binds that recipe to source, targets, execution limits, and evidence requirements. These are requirements for the planned schema; they are not a claim that the prototype already resolves every field.

| Group | Required identity and behavior |
| --- | --- |
| Source | Repository, committed revision/tree or immutable base-plus-overlay identity, complete resulting snapshot-manifest digest and retention pin |
| Targets | Requested intent, expanded labels, exclusions with reasons, expansion digest and optional impact-plan identity |
| Engine | Bazel version and binary digest, startup options, ordered effective command arguments |
| Rules and dependencies | Module lockfile, rule/toolchain set, external-repository acquisition manifest, approved registries and mirrors |
| Execution | Image digest, host/execution/target platform, environment allowlist, network policy, resources and deadlines |
| Cache | Trust namespace, read/write permissions, backend and negotiated capability revision |
| Plugins | Immutable packages, configuration digests, output schemas and required collectors |
| Evidence | Required execution observations, effective test-cache/freshness policy, artifact contract, collector versions and retained policy-evaluation reference |

A complete Source checkout is necessary but does not include every external build dependency. Acquisition must resolve and retain external repositories and toolchains separately. For release recipes, use a frozen module-resolution policy and a qualified acquisition step. Bazel's lockfile `error` mode rejects missing or stale resolution information, but reproducible module extensions may still perform network requests; it is not an offline guarantee. [Bazel lockfile semantics](https://bazel.build/external/lockfile).

Resolve configuration in this order: organization constraints, qualified recipe distribution, repository profile, permitted invocation overrides. Record expanded repository configuration and allowed includes. Disable uncontrolled home/system configuration in the runner. Preserve argument order because flags can be order-dependent. Record non-secret environment inputs; credentials remain scoped runtime capabilities rather than exposed command arguments or artifact contents.

The current `//...` target default is an explicit convenience for supported small repositories. At monorepo scale, expose named suites, package targets, candidate-required checks and full-repository validation as separate intents. An impact plan records its algorithm, graph/configuration identity, included targets, exclusions and uncertainty. Unknown impact expands checks conservatively. Query results are useful planning inputs; they do not independently prove that omitted files or tests are irrelevant.

## 3. Defaults are versioned product choices

The inspected prototype presets are:

| Profile | Command | Compilation mode | Output-download policy | Execution timeout | Attempt budget |
| --- | --- | --- | --- | --- | --- |
| Balanced | `test` | `fastbuild` | `toplevel` | 30 minutes | 2 |
| Fast feedback | `test` | `fastbuild` | `minimal` | 15 minutes | 1 |
| Release | `test` | `opt` | `toplevel` | 60 minutes | 1 |

These are provisional defaults, not measured optimal settings. Download policies become meaningful under a qualified remote backend; their presence does not establish that one is connected. The attempt budget limits attempts and does not authorize blind retries after uncertain submission. Explicit retry requires a safe terminal/cleanup state and the appropriate operation authority.

Add an explicit effective test-cache policy to each qualified profile. Bazel defaults `--cache_test_results` to `auto`; a new invocation can reuse successful prior tests. Preserve cache status and original execution age rather than refreshing evidence at BEP/receipt upload time. When Verify requires fresh execution and provenance or age is unavailable or expired, force the required tests through a qualified rerun path. Include an otherwise reusable but expired cached-test result in the qualification corpus. [Test-cache option](https://bazel.build/reference/command-line-reference#flag--cache_test_results)

Add a profile compatibility report showing the effective recipe, differences from repository defaults, required evidence, expected artifact families, network requirements and resource ceilings. A profile update cannot mutate an admitted build. A release profile requests a build suitable for subsequent release assessment; it does not itself grant deployment clearance.

Separate execution outcome from diagnostic completeness. Required BEP and artifact registration remain baseline obligations. A failed test is retained evidence, not an infrastructure outage to erase through retries. Optional profiling failures may leave the build outcome intact while clearly identifying missing diagnostics.

## 4. Language distributions

Ship each language profile as a qualified distribution with migration instructions, generated examples, a representative fixture corpus and a maintainer. Support is a matrix of versions and behaviors, not one language badge.

### TypeScript and JavaScript

Start with a qualified `rules_js`/TypeScript rules combination and explicit bundle, declaration, typecheck and test targets. Aspect's `rules_ts` permits separating transpilation from typechecking; its default build outputs can succeed even when a dedicated typecheck target fails. Therefore Verify's required check set must include the appropriate typecheck targets. Bundle success alone cannot satisfy the type-correctness claim. [rules_ts behavior](https://github.com/aspect-build/rules_ts/blob/main/docs/transpiler.md).

Maintain a reference compiler lane and a native TypeScript candidate lane. Microsoft's native compiler work is Go-based; avoid calling it a Rust compiler. Qualify the exact package/version against the reference lane rather than inferring compatibility from the implementation language or a headline speed claim. [Microsoft native TypeScript repository](https://github.com/microsoft/typescript-go).

Fixtures cover ESM/CJS, package exports, project references, path mapping, declaration emit, decorators, source maps, generated files, pnpm symlink layouts, native dependencies and Worker ambient types. Evaluate faster transpilers independently from typecheck semantics. Required artifact contracts include the Worker ESM bundle, static asset manifest, source maps where retained, and declared binding/migration metadata. Deployment remains a separate Flightdeck operation.

### Rust

Use qualified `rules_rust` and `crate_universe` versions with pinned compiler, target triples, dependency resolution and native linkers. Crate Universe provides the Cargo dependency bridge and toolchain integration; retain its generated resolution inputs instead of silently repinning during execution. [Crate Universe documentation](https://bazelbuild.github.io/rules_rust/crate_universe_bzlmod.html).

Fixtures cover procedural macros, `build.rs`, native libraries, feature combinations, generated code, workspace dependency changes and WASM/native outputs. A build script's downloaded or host-discovered input must enter the declared acquisition/toolchain contract or block the hermetic lane. Treat compiler-generated metadata and debug-path normalization as explicit reproducibility decisions.

### Go

Use `rules_go`, Gazelle and a pinned SDK selected from the effective recipe. Preserve `go.mod`, `go.sum`, toolchain selection and generated BUILD changes. The official rules support SDK selection through Bzlmod and discourage relying on a host SDK whose upgrades occur outside Bazel's control. [Go with Bzlmod](https://github.com/bazel-contrib/rules_go/blob/master/docs/go/core/bzlmod.md).

Fixtures cover pure Go, cgo, generated protobufs, build tags, cross-compilation, race/coverage modes and generated BUILD drift. The cgo lane additionally pins the C/C++ compiler and libc. Generators must run as declared work or produce a reviewed Source candidate; agents must not silently rewrite repository build metadata inside an admitted immutable snapshot.

### Python

Use a qualified `rules_python` release, hermetic interpreter and locked dependencies. Current upstream documentation supports requirements locks and `uv.lock`, with explicit platform selection and caveats around cross-building native source distributions. [Python dependency acquisition](https://rules-python.readthedocs.io/en/stable/pypi/download.html).

Fixtures cover wheel ABI/platform selection, interpreter consistency, native extensions, sdist builds, runtime data, generated code and deployment packaging. Start with wheel-only dependency sets where appropriate; add native compilation as its own qualified lane. An environment that imports successfully on the acquisition host is not proof that the produced artifact works on the target platform.

## 5. Plugin contract and lifecycle

The prototype names four collector contracts: `bep`, `profile`, `junit`, and `artifact-manifest`. Expand the registry into rule/toolchain packs, target adapters, evidence collectors, analyzers and presentation extensions. Keep these classes explicit because their trust and invalidation consequences differ.

A plugin manifest binds package digest, version, supported engine/runner/API ranges, input/output schemas, capability requests, resource bounds, network requirements, provenance and conformance-suite identity. Result-affecting plugins enter the build recipe. A post-build analyzer receives an independently versioned analysis record linked to retained inputs; adding it need not recompile unchanged code.

The lifecycle is `draft → qualifying → canary → active → deprecated`, with `revoked` as an independent trust transition. Activation requires schema validation, isolation checks, known-good/known-bad fixtures, resource bounds and output determinism where promised. Preserve historical packages or sufficient reproducible interpretation data for retained evidence. Deprecation prevents accidental new selection; revocation identifies affected recipes, evidence and cache trust scopes.

Collectors receive bounded filesystem paths and scoped network capabilities. A client-supplied plugin ID cannot select arbitrary code, shell commands or callback destinations. Required-collector failure prevents the corresponding completeness claim. Optional-collector failure is visible without inventing missing results. Compromised-collector output is quarantined and reassessed under policy, rather than being treated as an ordinary retryable diagnostic error.

## 6. Artifact promotion and reuse

Build once from an admitted recipe, register actual output bytes and their manifest, and promote the same immutable artifact identities through preview, staging and production. Promotion creates a new environment-specific decision and deployment record. It does not rewrite the artifact's producer, source identity, test history or recipe.

Separate reusable compilation output, artifact retention, and evidence applicability. A cached object can be physically reusable while requiring new tests or policy evaluation. A new acceptance policy need not force recompilation if the inputs and artifact remain applicable; Verify must make that determination explicitly. Signing, packaging or embedding environment configuration that changes bytes creates a new artifact with its own transformation provenance.

For merge cohorts, do not relabel a candidate artifact as if it were built from the final merge commit. Reconcile the merged tree, recipe, target set and relevant build inputs against the original producer, then request applicability evaluation. Changed inputs trigger the required rebuild or checks. Keep the original provider identity even when an artifact serves several consumers.

Release retention pins must outlive opportunistic cache eviction. An action-cache entry is a performance aid; it cannot be the only durable record of release evidence. Source retention, artifact retention and policy retention need coordinated references and independently observable deletion outcomes.

## 7. Execution and cache progression

Cache hits must be visible in execution evidence. Native AC/CAS does not provide an original Flightdeck per-action receipt. Qualify a trusted publication index when policy requires that provenance, or explicitly select a cache-authority trust policy without inventing an original producer record. A newly generated BEP/receipt does not prove cached actions or tests ran again. Whole-build retained-result reuse keeps its original receipt; required test freshness follows the explicit policy in section 3.

Whole-invocation execution runs Bazel's loading, analysis and scheduling inside the leased Linux runner. Remote action execution distributes individual actions through REAPI and is a separate capability. Bazel documents the latter as a gRPC-based action execution model with rule requirements. [Remote execution overview](https://bazel.build/remote/rbe).

Keep source-object caching, repository/dependency caching, action-cache/CAS reuse and persistent Bazel state as separate measurements and namespaces. Bazel's shared cache contains action-result metadata and content-addressed output data; it also documents risks from source mutation during a build and untracked host tools. [Remote caching](https://bazel.build/remote/caching).

Freeze a candidate's workspace during execution. Permit one active invocation per mutable output base and lease it by tenant/trust, repository, engine startup options, platform and toolchain compatibility. Materialize source changes atomically between invocations. An available filesystem snapshot does not establish a retained JVM analysis graph. Report the actual warm level and observed reuse.

In P4, several logical BuildDO records may consume a qualified shared execution or retained artifact. They retain separate intent, authorization, deadlines and acceptance. Coalescing requires equivalent effective inputs and explicit producer identity. One consumer's cancellation detaches its interest; stopping shared work must respect remaining consumers and execution ownership. Do not merge unrelated history merely to reduce object counts.

P6 requires a compatibility matrix for capabilities, AC/CAS, large-blob transfer, missing inputs, execution operations, reconnect/readback, platform selection and quotas. REAPI explicitly permits duplicate physical execution. Flightdeck must promise fenced result authority and reconciliation, not exactly-once physical actions. The specification also recommends keeping CAS blobs available when returning an action-cache result. [REAPI protocol](https://github.com/bazelbuild/remote-apis/blob/main/build/bazel/remote/execution/v2/remote_execution.proto).

## 8. Established backends to evaluate

Use an adapter bakeoff before building a new action scheduler. Cloudflare remains the control-plane and default deployment direction. An external product is optional, and a Linux service running in a container is not automatically qualified for Cloudflare Containers. Evaluate actual transport, storage, readiness and lifecycle behavior.

| Candidate | Verified upstream scope | Evaluation role and unresolved work |
| --- | --- | --- |
| [bazel-remote](https://github.com/buchgr/bazel-remote) | HTTP and gRPC remote cache, disk retention, proxy backends; AC/CAS/capabilities and ByteStream support | P2 cache reference or hosted component; it is not a complete execution scheduler. Its documented HTTP CAS instance prefix is ignored, so tenancy must not depend on that path component. |
| [Buildbarn](https://github.com/buildbarn/bb-remote-execution) | Separate storage, scheduler, worker and runner components | P6 self-hosted execution candidate; assess storage topology, component deployment, privilege separation and runner adaptation. |
| [Buildfarm](https://github.com/buildfarm/buildfarm) | REAPI cache/execution service with a published capability matrix; maintained quick start uses Redis | P6 reference and self-hosted candidate; Redis and other operational dependencies must be accounted for, not assumed interchangeable with DOs. |
| [NativeLink](https://github.com/TraceMachina/nativelink) | Cache and remote execution server with configurable components | Technical evaluation candidate subject to version-specific licensing review. Its current README declares FSL-1.1-Apache-2.0 with future Apache conversion; do not describe current code as unconditionally Apache-2.0. |
| [BuildBuddy](https://www.buildbuddy.io/docs/remote-build-execution/) | Managed and on-prem remote execution offerings | Commercial comparison for support, operation cost, execution features and time to deployment; verify edition, export and hosting terms for the intended product. |

A purpose-built Workers/R2 HTTP cache is a separate implementation candidate, with the established cache serving as a conformance reference. Require measured justification before owning protocol details already handled elsewhere. Compare total operating effort, data ownership, customer deployment, quotas, failure behavior, evidence export, version support and three-year maintenance assumptions. Vendor performance claims are hypotheses for our workload, not results.

## 9. Benchmark design and statistical gates

Measure time from accepted intent to usable, verified artifact. Break it into prewarm admission/readiness, source acquisition, dependency acquisition, loading/analysis, queue/execution, durable artifact registration and Verify assessment. Preserve causal trace links without collapsing build, attempt, runner, action and verdict identities.

Bazel supplies BEP, target/configured-target/action queries, profiles and execution logs for this analysis. Its benchmark tooling can compare project commits or Bazel versions, and resource variability matters. [Performance metrics](https://bazel.build/advanced/performance/build-performance-metrics). JSON profiles expose analysis, critical-path and execution timing useful for diagnosing which stage an optimization changes. [Trace profiles](https://bazel.build/advanced/performance/json-trace-profile).

| Cohort | Purpose |
| --- | --- |
| Clean cold build | Full provisioning, acquisition and execution cost |
| Cold runner, warm shared cache | Output-reuse benefit independent of daemon warmth |
| Warm runner, unchanged source | No-op overhead and retained analysis behavior |
| Small leaf edit | Common interactive feedback |
| Shared-library edit | Fan-out and critical path |
| Rules/toolchain/configuration change | Invalidation and compatibility |
| Branch switch and merge cohort | State-reuse correctness |
| Concurrent agent swarm | Fairness, coalescing, saturation and speculative waste |
| Failed tests and typechecks | Time to actionable diagnostics and retained failure evidence |

Record p50/p95/p99 with sample counts and uncertainty, CPU/memory/I/O, transferred bytes per cache tier, analysis and queue time, action hit/miss counts, critical path, idle warm cost, discarded speculation, cleanup lag, and cost per accepted result. A high cache-hit percentage can coexist with a slow critical path; never use it as the sole success metric.

Predeclare primary metrics, cohorts, exclusions and guardrails. Run randomized paired comparisons with equivalent source, toolchains, resources, load and correctly labeled cache state. Keep independent cache namespaces where contamination would bias an experiment. Thirty repetitions may screen a candidate; tail-latency claims require a larger sample sized for the desired precision. Report confidence intervals and runner/time clustering rather than treating thousands of correlated actions as independent experiments.

Use both controlled baseline runs and production-shaped contention. Retain failing and timed-out runs; disclose censoring instead of reporting only successes. Separate statistical evidence from practical value: a tiny reliable improvement may not justify a costly scheduler, while a useful improvement with wide uncertainty needs more measurement.

## 10. Qualification fixtures and injected failures

Maintain a small canonical suite centered on system invariants, plus a larger versioned compatibility corpus and temporary diagnostic experiments. Temporary probes can be submitted to Verify with their source, inputs, output and expiry without becoming permanent repository tests. Retained evidence must still identify exactly what ran.

| Fixture or fault | Required observation |
| --- | --- |
| Wrong snapshot bytes or manifest | Execution blocked before unverified inputs are used |
| Input changes during command | No trusted cache publication from an inconsistent input view |
| Lost submit acknowledgement | Same operation readback; no blind duplicate admission |
| Runner dies or restarts | Durable unknown/reconciliation state and preserved attempt history |
| Late result after cancellation | Old generation cannot publish an authoritative success |
| Cleanup cannot be confirmed | CPU/process cleanup remains visibly unresolved |
| Corrupted CAS data or mismatched digest | Rejection/quarantine, never successful artifact reuse |
| AC result references evicted blobs | Honest miss or qualified recovery; no fabricated output |
| Equivalent action yields different outputs | Nondeterminism investigation and trust quarantine |
| Tenant mismatch or forged recipe | No unauthorized runner, cache or evidence access |
| BEP truncation or artifact registration failure | No complete-success/evidence claim |
| Bad TypeScript types with valid bundle | Required typecheck claim fails |
| REAPI stream disconnect or duplicate action | Reconnect/readback and correct result attribution |
| Plugin revocation | New affected admissions blocked; impacted evidence identifiable |

P1 must run critical lifecycle faults on the real runner and native DO storage. Node shims and fake adapters remain useful contract tests but cannot certify that production processes stop, bytes persist, or alarms recover after a real runtime restart.

## 11. Phase acceptance and conditional fork

| Phase | Required result for this chapter |
| --- | --- |
| P0 contracts | Retained recipe schema, artifact contract, plugin lifecycle, compatibility catalog and baseline fixtures agreed |
| P1 real small-repo end-to-end path | Actual pinned `bazel test`, retained artifacts, Verify applicability and real lifecycle-fault observations |
| P2 binary Source and trusted cache | Qualified richer source materialization and independent-runner cache reuse with isolation/integrity tests |
| P3 warm fleet and languages | Measured warm states and qualified TypeScript, Rust, Go and Python distributions |
| P4 swarm/shared execution | Equivalent-work coalescing, bounded speculation, independent consumer records and fairness under contention |
| P5 customer deployment and full MCP UX | Exportable recipes/evidence, self-host qualification report, version support and truthful capabilities in UI/MCP |
| P6 optional REAPI | Backend bakeoff and protocol conformance justify action-level execution; no prerequisite for earlier product value |
| P7 conditional core fork | A specific engine bottleneck passes the decision gate below |

Before P7, reproduce the bottleneck and test configuration, rules, graph shape, compiler choice, runner placement, caching and standard remote execution. A fork proposal names a small patch set, owner, upstream strategy, supported matrix, security-update process, rebase-cost budget and retirement condition. Compare upstream and the experiment behind the same recipe/runner/evidence interface.

Require differential clean and incremental correctness, changed-input invalidation, cold/warm cache behavior, negative fixtures and applicable platform results. Isolate cache namespaces whenever action identity or semantics could change. Rollback must select the upstream recipe without rewriting previous producers or evidence.

A proposed internal threshold is a sustained **20% improvement in an agreed important end-to-end p95 cohort**, with no material regression in other protected cohorts, confidence intervals supporting the direction, no correctness failures, and maintenance effort inside an explicit budget. This is a decision proposal, not an observed result or universal economic rule. A correctness or capability blocker may justify a different documented gate.

AI assistance can accelerate adapters, rule migrations, diagnostics and bounded experiments. It does not remove ownership of invalidation, action identity, cache safety or ecosystem compatibility. The platform should earn a fork through evidence while delivering useful upstream-compatible remote builds throughout the earlier phases.
