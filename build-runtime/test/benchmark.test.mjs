import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  analyzeExperiment,
  canonical,
  policyDigest,
  sha256,
  validatePolicy,
  validateRun,
} from "../benchmark/analysis.mjs";
import { main, readRuns } from "../benchmark/cli.mjs";

// These are test-only invented inputs, never exported as measurements. Some tests
// deliberately assert observed provenance to exercise the gate's ingestion path.
function corpus({
  count = 100,
  blocks = 20,
  latency = 60,
  cost = 0.8,
  synthetic = false,
  costGuardrail = false,
} = {}) {
  const fingerprint = {
    sourceDigest: sha256("fixture-source"),
    targetsDigest: sha256("fixture-targets"),
    toolchainDigest: sha256("fixture-toolchain"),
    resourceDigest: sha256("fixture-resources"),
    platform: "linux-x64",
    cacheState: "declared-fixture-state",
    measurementScope: "unit-test-only",
    testPolicyDigest: sha256("fresh-tests"),
    loadProfileDigest: sha256("paired"),
    timeoutMs: 1000,
    correctnessContractDigest: sha256("exact-output"),
  };
  const treatment = {
    kind: "upstream",
    label: "baseline",
    engineVersion: "9.3.3",
    binaryDigest: sha256("upstream-test-binary"),
    configurationDigest: sha256("test-configuration"),
    implementationDigest: sha256("test-implementation"),
  };
  const policy = {
    schemaVersion: 1,
    experimentId: "unit-test-only",
    createdAt: "2020-01-01T00:00:00.000Z",
    purpose: "comparison",
    design: {
      independentBlocksQualified: true,
      measurementScopeQualified: true,
      correctnessOracleQualified: true,
    },
    baseline: treatment,
    candidate: {
      ...treatment,
      kind: "candidate",
      label: "candidate",
      binaryDigest: sha256("candidate-test-binary"),
    },
    statistics: {
      confidence: 0.95,
      bootstrapIterations: 1000,
      minimumPairs: 100,
      minimumBlocks: 20,
      minimumTailObservations: 5,
      seed: 42,
    },
    primary: {
      cohortId: "test-cohort",
      metric: "latencyMs",
      quantile: 0.95,
      minimumImprovement: 0.2,
    },
    cohorts: [
      {
        id: "test-cohort",
        fingerprint,
        expectedOutcome: "succeeded",
        guardrails: costGuardrail
          ? [{ metric: "costUsd", quantile: 0.95, maximumRegression: 0.05 }]
          : [],
      },
    ],
    pairs: Array.from({ length: count }, (_, i) => ({
      id: `pair-${i}`,
      cohortId: "test-cohort",
      blockId: `block-${i % blocks}`,
      order: i % 2 ? ["candidate", "baseline"] : ["baseline", "candidate"],
    })),
  };
  const pin = policyDigest(policy);
  const runs = policy.pairs.flatMap((p, i) =>
    p.order.map((variant, position) => {
      const start = Date.parse(policy.createdAt) + 1000 + i * 3000 + position * 1000;
      return {
        schemaVersion: 1,
        runId: `${p.id}-${variant}`,
        experimentId: policy.experimentId,
        cohortId: p.cohortId,
        pairId: p.id,
        blockId: p.blockId,
        variant,
        policyDigest: pin,
        treatment: structuredClone(policy[variant]),
        fingerprint: structuredClone(fingerprint),
        startedAt: new Date(start).toISOString(),
        endedAt: new Date(start + 200).toISOString(),
        provenance: {
          kind: synthetic ? "synthetic" : "observed",
          producer: "unit-test-fixture-not-real",
          receiptRef: "unit-test:receipt",
          evidence: [{ ref: "unit-test:correctness", digest: sha256("unit-test-assertion") }],
        },
        outcome: {
          status: "succeeded",
          correctness: "passed",
          evidenceComplete: true,
          cleanupConfirmed: true,
          artifactDigest: sha256("same-output"),
        },
        metrics: {
          latencyMs: variant === "baseline" ? 100 : latency,
          costUsd: variant === "baseline" ? 1 : cost,
          transferredBytes: variant === "baseline" ? 1000 : 700,
        },
      };
    }),
  );
  return { policy, runs };
}
function repin(data) {
  const pin = policyDigest(data.policy);
  for (const r of data.runs) r.policyDigest = pin;
  return data;
}
function candidate(data) {
  return data.runs.find((r) => r.variant === "candidate");
}

test("benchmark: a predeclared empty experiment cannot claim measurements", () => {
  const { policy } = corpus();
  const report = analyzeExperiment({ policy, runs: [] });
  assert.equal(report.status, "no_measurements");
  assert.equal(report.speedupClaim, false);
  assert.equal(report.plannedRunCount, 200);
  assert.equal(report.claim, "No speedup claim");
});

test("benchmark: matched complete observations must clear the practical interval threshold", () => {
  const report = analyzeExperiment(corpus());
  assert.equal(report.status, "measured_benefit");
  assert.equal(report.speedupClaim, true);
  assert.equal(report.authority, "local-advisory");
  assert.equal(report.mergeEligible, false);
  assert.equal(report.cohorts[0].checks[0].interval.method, "paired-block-percentile-bootstrap");
  assert.ok(Math.abs(report.cohorts[0].checks[0].improvement - 0.4) < 1e-12);
  assert.equal(report.cohorts[0].checks[0].blockCount, 20);
});

test("benchmark: mismatched source/toolchain/cache fingerprints block comparison", () => {
  for (const field of [
    "sourceDigest",
    "toolchainDigest",
    "cacheState",
    "measurementScope",
    "testPolicyDigest",
  ]) {
    const data = corpus({ count: 2, blocks: 1 });
    candidate(data).fingerprint[field] = field.endsWith("Digest") ? sha256("changed") : "changed";
    const report = analyzeExperiment(data);
    assert.equal(report.status, "incomparable");
    assert.equal(report.speedupClaim, false);
    assert.ok(report.issues.some((i) => i.code === "fingerprint_mismatch"));
  }
});

test("benchmark: duplicate rows and missing scheduled arms cannot improve a sample", () => {
  const duplicate = corpus();
  duplicate.runs.push(structuredClone(duplicate.runs[0]));
  const d = analyzeExperiment(duplicate);
  assert.equal(d.status, "incomparable");
  assert.equal(d.recordCount, 201);
  const missing = corpus();
  missing.runs.pop();
  const m = analyzeExperiment(missing);
  assert.equal(m.status, "incomplete_experiment");
  assert.equal(m.recordCount, 199);
  assert.ok(m.issues.some((i) => i.code === "missing_planned_run"));
});

test("benchmark: timeouts remain in latency/cost/outcome accounting and prohibit wins", () => {
  const data = corpus();
  const run = candidate(data);
  run.outcome = {
    ...run.outcome,
    status: "timed_out",
    correctness: "not_evaluated",
    evidenceComplete: false,
  };
  run.metrics.latencyMs = 1200;
  run.metrics.costUsd = 2;
  const report = analyzeExperiment(data),
    arm = report.cohorts[0].candidate;
  assert.equal(report.status, "correctness_or_completion_blocked");
  assert.equal(report.speedupClaim, false);
  assert.equal(arm.count, 100);
  assert.equal(arm.censoredCount, 1);
  assert.equal(arm.outcomes.timed_out, 1);
  assert.equal(arm.acceptedCount, 99);
  assert.ok(Math.abs(arm.metrics.costUsd.completeTotal - 81.2) < 1e-9);
  assert.ok(Math.abs(arm.metrics.costUsd.perAcceptedResult - 81.2 / 99) < 1e-9);
});

test("benchmark: faster incorrect outputs and unconfirmed cleanup cannot pass", () => {
  const mismatch = corpus();
  candidate(mismatch).outcome.artifactDigest = sha256("wrong-output");
  assert.equal(analyzeExperiment(mismatch).status, "correctness_or_completion_blocked");
  const cleanup = corpus();
  candidate(cleanup).outcome.cleanupConfirmed = false;
  assert.equal(analyzeExperiment(cleanup).status, "correctness_or_completion_blocked");
});

test("benchmark: explicitly synthetic inputs never become measured speedups", () => {
  const report = analyzeExperiment(corpus({ synthetic: true }));
  assert.equal(report.status, "synthetic_only");
  assert.equal(report.speedupClaim, false);
  assert.equal(report.observedRecordCount, 0);
  assert.equal(report.syntheticRecordCount, 200);
});

test("benchmark: sample count and independent block count are separate gates", () => {
  assert.equal(analyzeExperiment(corpus({ count: 2, blocks: 1 })).status, "insufficient_samples");
  const report = analyzeExperiment(corpus({ blocks: 1 }));
  assert.equal(report.status, "insufficient_samples");
  assert.equal(report.cohorts[0].checks[0].pairCount, 100);
  assert.equal(report.cohorts[0].checks[0].blockCount, 1);
});

test("benchmark: unknown economic metrics remain null and block required guardrails", () => {
  const data = corpus({ costGuardrail: true });
  candidate(data).metrics.costUsd = null;
  const report = analyzeExperiment(data);
  assert.equal(report.status, "insufficient_measurements");
  assert.equal(report.speedupClaim, false);
  const metric = report.cohorts[0].candidate.metrics.costUsd;
  assert.equal(metric.missingCount, 1);
  assert.equal(metric.completeTotal, null);
  assert.equal(metric.perAcceptedResult, null);
  assert.equal(report.cohorts[0].checks[1].verdict, "missing_measurements");
});

test("benchmark: economic guardrails can reject an apparent latency benefit", () => {
  const report = analyzeExperiment(corpus({ cost: 2, costGuardrail: true }));
  assert.equal(report.status, "benefit_not_demonstrated");
  assert.equal(report.speedupClaim, false);
  assert.equal(report.cohorts[0].checks[1].verdict, "regression");
  assert.equal(report.cohorts[0].checks[0].interval.familySize, 2);
});

test("benchmark: changed policy and incorrect randomized order are not silently accepted", () => {
  const changed = corpus();
  changed.policy.primary.minimumImprovement = 0.1;
  assert.equal(analyzeExperiment(changed).status, "incomparable");
  const order = corpus();
  order.policy.pairs[0].order.reverse();
  repin(order);
  assert.equal(analyzeExperiment(order).status, "incomparable");
  const retrospective = corpus();
  retrospective.policy.createdAt = "2030-01-01T00:00:00.000Z";
  repin(retrospective);
  assert.ok(
    analyzeExperiment(retrospective).issues.some((i) => i.code === "policy_not_predeclared"),
  );
});

test("benchmark: p99 needs its own tail sample floor", () => {
  const data = corpus();
  data.policy.primary.quantile = 0.99;
  repin(data);
  const report = analyzeExperiment(data);
  assert.equal(report.status, "insufficient_samples");
  assert.equal(report.cohorts[0].checks[0].requiredPairs, 500);
  assert.equal(report.cohorts[0].checks[0].interval, null);
});

test("benchmark: unknown experiment independence stays unqualified after reanalysis", () => {
  const data = corpus();
  data.policy.design.independentBlocksQualified = false;
  repin(data);
  assert.equal(analyzeExperiment(data).status, "unqualified_experiment_design");
});

test("benchmark: identical treatments and null practical improvement cannot win", () => {
  assert.equal(analyzeExperiment(corpus({ latency: 100 })).status, "benefit_not_demonstrated");
  const data = corpus();
  data.policy.candidate.binaryDigest = data.policy.baseline.binaryDigest;
  for (const run of data.runs)
    if (run.variant === "candidate") run.treatment = structuredClone(data.policy.candidate);
  repin(data);
  assert.equal(analyzeExperiment(data).status, "sanity_only");
});

test("benchmark: malformed schemas and non-finite measurements are rejected", () => {
  const data = corpus();
  const run = candidate(data);
  run.metrics.latencyMs = NaN;
  assert.throws(() => validateRun(run), /finite/);
  const p = corpus().policy;
  p.pairs[0].order = ["baseline", "baseline"];
  assert.throws(() => validatePolicy(p), /both variants/);
  assert.throws(() => canonical({ value: undefined }), /object/);
});

test("benchmark CLI: raw JSONL ingestion is strict and no-data report exits3", async () => {
  const dir = await mkdtemp(join(tmpdir(), "flightdeck-benchmark-unit-"));
  try {
    const policyPath = join(dir, "policy.json"),
      inputPath = join(dir, "empty.jsonl"),
      outputPath = join(dir, "report.json");
    await writeFile(policyPath, JSON.stringify(corpus().policy));
    await writeFile(inputPath, "");
    assert.deepEqual(await readRuns(inputPath), []);
    assert.equal(
      await main(["analyze", "--policy", policyPath, "--input", inputPath, "--output", outputPath]),
      3,
    );
    assert.equal(JSON.parse(await readFile(outputPath, "utf8")).status, "no_measurements");
    await writeFile(inputPath, '{"schemaVersion":1}\n{"broken":');
    await assert.rejects(readRuns(inputPath), /line 2/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
