# Measured upstream comparison gate

This directory supplies an independent raw-result format, a matched-cohort analyzer, a command-line gate, and a real local Bazel smoke collector. It is deliberately separate from the runner adapter: a local process, a remote invocation, and an accepted Source → Flightdeck → Verify result have different measurement scopes.

**No bundled performance result establishes a platform speedup.** Unit-test inputs are invented fixtures. The local collector records actual process observations and never measures remote admission, Source transfer, durable artifact publication, or Verify acceptance. Its default two-pair sample is for collector qualification. Comparing an upstream binary with itself is a sanity check.

## Run the analyzer

Use Node 22 or newer. There are no third-party JavaScript dependencies.

```sh
node build-runtime/benchmark/cli.mjs analyze \
  --policy /absolute/experiment-policy.json \
  --input /absolute/observations.jsonl \
  --output /absolute/new-report.json

node --test build-runtime/test/benchmark.test.mjs
```

Input can be a JSON array or strict JSONL. An empty input produces `no_measurements`. Malformed lines, invalid records, duplicate arms, changed experiment pins, missing planned runs, wrong order, mismatched fingerprints, and incomplete evidence never disappear from the gate. Existing output files are not overwritten. Input files are bounded to 64 MiB, with at most 10,000 planned pairs.

CLI exit codes are **0** for `measured_benefit`, **3** for a valid report permitting no benefit claim, and **2** for malformed input, unavailable files, or a collector/setup error. Exit 3 does not mean a measured build necessarily failed; a correct two-pair smoke experiment also lacks the evidence needed for a performance claim.

The ESM interface is:

```js
import {
  analyzeExperiment,
  policyDigest,
  validatePolicy,
  validateRun,
} from "./build-runtime/benchmark/analysis.mjs";

const report = analyzeExperiment({ policy, runs });
```

The analyzer authenticates no provider and grants no release authority. Every report is `authority:"local-advisory"`, `mergeEligible:false`. `provenance.kind:"observed"` is an assertion by the record producer; an integration must verify its referenced receipts and current applicability through the trusted domain/Verify boundary. A JSON label cannot establish execution authenticity.

## Freeze the experiment before collecting

A schema 1 policy contains these fields:

| Field                       | Meaning                                                                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `experimentId`, `createdAt` | Stable experiment identity and precollection timestamp                                                                                            |
| `purpose`                   | `comparison` or `sanity`; sanity runs cannot establish benefit                                                                                    |
| `design`                    | Explicit booleans `independentBlocksQualified`, `measurementScopeQualified`, `correctnessOracleQualified`                                         |
| `baseline`, `candidate`     | Treatment descriptors containing `kind`, `label`, exact `engineVersion`, and SHA256 `binaryDigest`, `configurationDigest`, `implementationDigest` |
| `statistics`                | `confidence`, `bootstrapIterations`, `minimumPairs`, `minimumBlocks`, `minimumTailObservations`, deterministic `seed`                             |
| `primary`                   | Predeclared `cohortId`, `metric`, `quantile`, and `minimumImprovement` fraction                                                                   |
| `cohorts`                   | IDs, complete comparable fingerprints, expected outcomes, and required metric guardrails                                                          |
| `pairs`                     | Every planned `{id,cohortId,blockId,order}`; order contains baseline/candidate exactly once                                                       |

The baseline must identify upstream Bazel. Changes to the engine binary or implementation belong in treatment descriptors, rather than being hidden from the comparison. A label-only change does not count as a new treatment. All SHA256 fields use `sha256:<64 lowercase hex>`.

Each cohort fingerprint binds `sourceDigest`, `targetsDigest`, `toolchainDigest`, `resourceDigest`, `testPolicyDigest`, `loadProfileDigest`, `correctnessContractDigest`, `platform`, `cacheState`, `measurementScope`, and `timeoutMs`. It must match exactly in every record assigned to that cohort. Separate cold, warm-cache, warm-daemon, edit, negative-test, contention, or platform workloads into separately declared cohorts. Do not pool incomparable workloads into an attractive average.

Hashes must reference actual retained documents or bytes in the collecting system. Do not hash a convenient label such as “same machine” to conceal an unmeasured resource difference. `resourceDigest` should cover the observed quota and hardware envelope. The source and target identities must include generated inputs and the exact required test set. A proposed fork may intentionally change the engine treatment; it must preserve the workload, compiler/toolchain, environment, and correctness contract unless the experiment explicitly evaluates a larger treatment and describes that scope.

Block IDs represent genuinely independent collection units, such as a defined runner/time block. Renaming repeated observations does not make them independent. Plan sequential pairs in a randomized order before collection. The analyzer checks that both arms are present and their timestamps obey the planned nonoverlapping order. It cannot prove randomization quality, clock accuracy, or hardware independence from IDs alone.

The ordinary defaults used by the fixture collector are 95% family confidence, 2,000 bootstrap draws, 100 pairs, 20 independent blocks, at least 5 expected observations beyond the selected quantile, and a 20% p95 latency improvement threshold. These are configurable experiment choices, not a power calculation. At p99 the same tail floor requires 500 pairs. Choose a larger sample or a more precise study when effect size, tail variance, dependence, or stakes warrant it.

## Raw observation contract

Every schema 1 run includes:

| Group      | Required fields                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Identity   | `runId`, `experimentId`, `cohortId`, `pairId`, `blockId`, `variant`, `policyDigest`                                          |
| Inputs     | Exact `treatment` descriptor and cohort `fingerprint`                                                                        |
| Time       | `startedAt`, `endedAt`; monotonic elapsed duration in `metrics.latencyMs`                                                    |
| Provenance | `kind:"observed"` or `"synthetic"`, `producer`, `receiptRef`, and bounded `{ref,digest}` evidence references                 |
| Outcome    | `status`, `correctness`, `evidenceComplete`, `cleanupConfirmed`, `artifactDigest` or explicit null                           |
| Metrics    | Positive `latencyMs`; `costUsd` and `transferredBytes` as measured nonnegative numbers or explicit null; optional `stagesMs` |

Outcomes are `succeeded`, `build_failed`, `test_failed`, `timed_out`, `infra_error`, `cancelled`, or `unknown`. Correctness is `passed`, `failed`, or `not_evaluated`. A negative fixture may deliberately expect `build_failed` or `test_failed`; its independent oracle must establish that the expected failure occurred. An unexpected failure, timeout, unknown result, failed correctness check, incomplete required evidence, or unconfirmed cleanup blocks benefit claims in either arm.

Schema 1 requires exact artifact parity across each pair. A successful, correctness-passing run must identify its artifact digest. Compiler outputs that legitimately differ require a future qualified semantic-comparison contract; do not quietly discard differing bytes or replace the digest with a success flag. A negative fixture can have null artifact identity if its retained oracle evidence covers the declared failure.

Test freshness belongs in the pinned test policy. A new invocation or BEP timestamp does not establish that a cached test reran. Preserve original execution times/cache status in trusted receipts and require actual reruns when the requirement calls for them. The local fixture explicitly uses `--cache_test_results=no` and rejects observed cached test results.

Latency means the interval named by `measurementScope`. Stages can overlap and are never summed into elapsed time. Costs include failed attempts, idle/warm resources and cleanup when the selected scope incurs them. Bytes mean observed transfer, not input file sizes or assumed savings. Unknown values stay null. The summary exposes known-only counts plus missing counts; complete totals and cost/bytes per accepted result are null when any relevant measurement is missing.

## How a claim is decided

The analyzer reports per-arm outcome counts, correctness and evidence failures, censored observations, accepted results, and latency/cost/byte p50, p95 and p99. Descriptive quantiles are labeled by their sample counts; their presence alone does not pass a tail claim.

For a declared comparison it resamples whole paired blocks, preserving both arms and all within-block observations. It estimates `1 - candidateQuantile / baselineQuantile`, with a percentile interval. Bonferroni adjustment covers the primary comparison and every declared guardrail. An insufficient number of bootstrap draws in an adjusted tail also prevents qualification. The deterministic seed makes analysis reproducible; raw observation order and the policy pin are retained.

The primary interval's **lower bound** must meet the declared practical improvement. A guardrail's lower improvement bound must be at least the negative of its maximum permitted regression. Thus a lower latency point estimate alone cannot pass. Missing required cost/byte measurements block those guardrails. A zero denominator that makes relative improvement undefined does not become an infinite win.

Any missing planned arm, invalid fingerprint, correctness problem, unresolved/censored outcome, synthetic-only observation, unqualified study design, inadequate sample, or identical treatment forbids a speedup claim. Failures and timeouts remain in accounting; the implementation does not compute a success-only victory by dropping them. A passing report describes only its declared workload and scope. It does not prove a universal speedup, representativeness, causal independence, or a customer deployment SLO.

## Run the actual Bazel fixture

`fixture/` pins Bazel 9.3.3 and defines a small Starlark-produced artifact plus a real executable test that checks its contents. It is a smoke fixture for execution, evidence collection and comparison plumbing, not a representative TS/Rust/Go/Python build or monorepo benchmark.

Install the official upstream binary and verify its release checksum separately. The collector requires direct Linux ELF binaries; it rejects launchers that might silently download another version. It checks the baseline's reported 9.3.3 version and hashes both binaries.

```sh
node build-runtime/benchmark/cli.mjs measure-fixture \
  --baseline-bazel /absolute/bazel-9.3.3 \
  --candidate-bazel /absolute/bazel-candidate \
  --output /absolute/new-fixture-results \
  --pairs 2 --blocks 1 --timeout-ms 60000
```

The collector prepares each unique immutable Bazel installation outside the measured interval and records preparation separately. Each measured arm receives a fresh workspace/output base, `--batch`, one build/test job, no home/system/workspace Bazelrc, uncached tests, and no remote/disk action cache. Host page caches and ambient load remain uncontrolled. The chosen standalone execution strategy is local process execution, not a container isolation claim.

Bazel itself resolves built-in external modules even for this fixture. In a connected preparation environment, fetch those actual dependencies first, retain the resulting module lockfile, and provide the verified download cache:

```sh
node build-runtime/benchmark/cli.mjs measure-fixture \
  --baseline-bazel /absolute/bazel-9.3.3 \
  --candidate-bazel /absolute/bazel-candidate \
  --dependency-cache /absolute/prepared-repository-cache \
  --module-lockfile /absolute/prepared-fixture/MODULE.bazel.lock \
  --output /absolute/new-cached-fixture-results \
  --pairs 2 --blocks 1 --timeout-ms 60000
```

Both dependency arguments are required together. The collector verifies each SHA256 CAS payload against its native key, records a cache manifest, includes its digest in the toolchain fingerprint, and includes the lockfile in the source identity. The manifest also covers Bazel's exact zero-byte `id-<hash>` canonical-ID markers alongside each payload. Those markers preserve the native cache-origin matching contract; copying payload bytes alone can cause an offline cache miss. Markers must have the empty-content digest and a verified parent payload. Keep them when packaging the cache; do not substitute a flag that disables canonical-ID matching.

The collector disables the repository contents cache, uses lockfile error mode, and prohibits repository-rule downloads. It checks the cache again after collection. This flag does not establish network isolation: repository rules can run other network-capable programs, so a qualified release runner still needs its own enforced network policy. The bounded `inspectDependencyCache(directory)` export produces `{entries,bytes,digest}` for an installer to package the exact native cache files.

Every run retains command intent, stdout/stderr, BEP, profile where produced, a copied output artifact, and a local observation receipt. Completed ephemeral output bases are deleted after the evidence has been copied; logs and receipts remain. Timeout handling signals the initial process group, escalates termination, and records whether that group disappeared. This is a bounded process observation, not proof about all processes on a machine.

The output directory contains `policy.json`, strict append-only `runs.jsonl`, `report.json`, installation preparation, optional dependency manifest, and each run's evidence. An interrupted experiment retains its predeclared schedule and completed records; missing records cannot pass reanalysis. Cost and transfer metrics are null because this collector does not observe billing or network bytes. Collection batches are explicitly unqualified as independent study blocks, including when reanalyzed through the ordinary CLI.

## Qualification evidence and next integrations

The focused tests exercise empty data, matched benefit thresholds, changed inputs, duplicates, missing arms, failures/timeouts, artifact mismatch, cleanup uncertainty, synthetic data, insufficient pairs/blocks/tail observations, missing economics, guardrail regression, retrospective policy changes, randomized order, and CLI parsing. They verify gate behavior with test-only data. Real collector observations are separate evidence and must not be replaced by those fixtures.

Runner/Source/Verify adapters can emit the same raw format after they supply trusted receipt mapping, measured resource/byte/cost counters, original cached-test provenance, and an end-to-end clock boundary. Add real cold/warm/edit/contention cohorts only with predeclared pins and independent blocks. A custom Bazel fork or REAPI backend must win the same comparison against a qualified optimized upstream baseline before adoption.

Primary documentation: [Bazel 9.3.3 release](https://github.com/bazelbuild/bazel/releases/tag/9.3.3), [performance measurements](https://bazel.build/advanced/performance/build-performance-metrics), [trace profiles](https://bazel.build/advanced/performance/json-trace-profile), [test caching and repository options](https://bazel.build/reference/command-line-reference), [module lockfile semantics](https://bazel.build/external/lockfile), and [canonical-ID cache matching](https://bazel.build/rules/lib/repo/http#http_archive-canonical_id).
