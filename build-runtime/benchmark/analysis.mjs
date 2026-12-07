import { createHash } from "node:crypto";

export const SCHEMA_VERSION = 1;
export const VARIANTS = ["baseline", "candidate"];
export const METRICS = ["latencyMs", "costUsd", "transferredBytes"];
const OUTCOMES = [
  "succeeded",
  "build_failed",
  "test_failed",
  "timed_out",
  "infra_error",
  "cancelled",
  "unknown",
];
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const MAX_PAIRS = 10_000;

export class BenchmarkInputError extends Error {
  constructor(message) {
    super(message);
    this.name = "BenchmarkInputError";
  }
}
function check(condition, message) {
  if (!condition) throw new BenchmarkInputError(message);
}
function object(value, name) {
  check(value && typeof value === "object" && !Array.isArray(value), `${name} must be an object`);
}
function text(value, name) {
  check(
    typeof value === "string" && value.length > 0 && value.length <= 2048,
    `${name} must be a bounded nonempty string`,
  );
}
function finite(value, name, min = 0, max = Number.MAX_SAFE_INTEGER) {
  check(
    Number.isFinite(value) && value >= min && value <= max,
    `${name} must be finite in [${min}, ${max}]`,
  );
}
function integer(value, name, min, max) {
  finite(value, name, min, max);
  check(Number.isSafeInteger(value), `${name} must be an integer`);
}
function digest(value, name) {
  check(typeof value === "string" && DIGEST.test(value), `${name} must be a SHA-256 digest`);
}
function timestamp(value, name) {
  text(value, name);
  check(Number.isFinite(Date.parse(value)), `${name} must be a timestamp`);
}

export function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number") {
    check(Number.isFinite(value), "Non-finite JSON number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  object(value, "Canonical JSON value");
  check(
    Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null,
    "Expected a plain JSON object",
  );
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
    .join(",")}}`;
}
export function sha256(value) {
  return `sha256:${createHash("sha256")
    .update(typeof value === "string" ? value : canonical(value))
    .digest("hex")}`;
}
export function policyDigest(policy) {
  validatePolicy(policy);
  return sha256(policy);
}

function validateVariant(value, name) {
  object(value, name);
  text(value.label, `${name}.label`);
  text(value.engineVersion, `${name}.engineVersion`);
  check(["upstream", "candidate"].includes(value.kind), `${name}.kind is invalid`);
  for (const field of ["binaryDigest", "configurationDigest", "implementationDigest"])
    digest(value[field], `${name}.${field}`);
}
function validateFingerprint(value, name) {
  object(value, name);
  for (const field of [
    "sourceDigest",
    "targetsDigest",
    "toolchainDigest",
    "resourceDigest",
    "testPolicyDigest",
    "loadProfileDigest",
    "correctnessContractDigest",
  ])
    digest(value[field], `${name}.${field}`);
  for (const field of ["platform", "cacheState", "measurementScope"])
    text(value[field], `${name}.${field}`);
  integer(value.timeoutMs, `${name}.timeoutMs`, 1, 86_400_000);
}

/** A policy is frozen before measurements and enumerates every scheduled pair. */
export function validatePolicy(policy) {
  object(policy, "policy");
  check(policy.schemaVersion === SCHEMA_VERSION, "Unsupported policy schemaVersion");
  text(policy.experimentId, "policy.experimentId");
  timestamp(policy.createdAt, "policy.createdAt");
  check(
    ["comparison", "sanity"].includes(policy.purpose),
    "policy.purpose must be comparison or sanity",
  );
  object(policy.design, "policy.design");
  for (const field of [
    "independentBlocksQualified",
    "measurementScopeQualified",
    "correctnessOracleQualified",
  ]) {
    check(typeof policy.design[field] === "boolean", `policy.design.${field} must be explicit`);
  }
  for (const variant of VARIANTS) validateVariant(policy[variant], `policy.${variant}`);
  check(
    policy.baseline.kind === "upstream",
    "The baseline must identify the qualified upstream treatment",
  );
  object(policy.statistics, "policy.statistics");
  const s = policy.statistics;
  finite(s.confidence, "statistics.confidence", 0.8, 0.999);
  integer(s.bootstrapIterations, "statistics.bootstrapIterations", 1000, 20_000);
  integer(s.minimumPairs, "statistics.minimumPairs", 30, MAX_PAIRS);
  integer(s.minimumBlocks, "statistics.minimumBlocks", 2, MAX_PAIRS);
  integer(s.minimumTailObservations, "statistics.minimumTailObservations", 5, 100);
  integer(s.seed, "statistics.seed", 1, 0xffffffff);
  check(
    Array.isArray(policy.cohorts) && policy.cohorts.length > 0 && policy.cohorts.length <= 32,
    "policy.cohorts must contain 1..32 cohorts",
  );
  const cohorts = new Map();
  for (const c of policy.cohorts) {
    object(c, "cohort");
    text(c.id, "cohort.id");
    check(!cohorts.has(c.id), `Duplicate cohort ${c.id}`);
    cohorts.set(c.id, c);
    validateFingerprint(c.fingerprint, `cohort ${c.id}.fingerprint`);
    check(
      ["succeeded", "build_failed", "test_failed"].includes(c.expectedOutcome),
      `cohort ${c.id}.expectedOutcome is invalid`,
    );
    check(
      Array.isArray(c.guardrails) && c.guardrails.length <= 3,
      `cohort ${c.id}.guardrails must be an array`,
    );
    const seen = new Set();
    for (const g of c.guardrails) {
      object(g, "guardrail");
      check(
        METRICS.includes(g.metric) && !seen.has(g.metric),
        "Guardrail metrics must be known and unique per cohort",
      );
      seen.add(g.metric);
      finite(g.quantile, "guardrail.quantile", 0.5, 0.99);
      finite(g.maximumRegression, "guardrail.maximumRegression", 0, 1);
    }
  }
  object(policy.primary, "policy.primary");
  check(cohorts.has(policy.primary.cohortId), "primary.cohortId must identify a declared cohort");
  check(METRICS.includes(policy.primary.metric), "primary.metric is invalid");
  finite(policy.primary.quantile, "primary.quantile", 0.5, 0.99);
  finite(policy.primary.minimumImprovement, "primary.minimumImprovement", 0, 0.99);
  check(
    Array.isArray(policy.pairs) && policy.pairs.length > 0 && policy.pairs.length <= MAX_PAIRS,
    `policy.pairs must contain 1..${MAX_PAIRS} pairs`,
  );
  const ids = new Set();
  for (const p of policy.pairs) {
    object(p, "pair");
    text(p.id, "pair.id");
    text(p.blockId, "pair.blockId");
    check(!ids.has(p.id), `Duplicate pair ${p.id}`);
    ids.add(p.id);
    check(cohorts.has(p.cohortId), `Pair ${p.id} has an unknown cohort`);
    check(
      canonical(p.order) === '["baseline","candidate"]' ||
        canonical(p.order) === '["candidate","baseline"]',
      `Pair ${p.id} must prescribe both variants in order`,
    );
  }
  for (const id of cohorts.keys())
    check(
      policy.pairs.some((p) => p.cohortId === id),
      `Cohort ${id} has no planned pairs`,
    );
  return policy;
}

export function validateRun(run) {
  object(run, "run");
  check(run.schemaVersion === SCHEMA_VERSION, "Unsupported run schemaVersion");
  for (const field of ["runId", "experimentId", "cohortId", "pairId", "blockId"])
    text(run[field], `run.${field}`);
  digest(run.policyDigest, "run.policyDigest");
  check(VARIANTS.includes(run.variant), "run.variant must be baseline or candidate");
  validateVariant(run.treatment, "run.treatment");
  validateFingerprint(run.fingerprint, "run.fingerprint");
  timestamp(run.startedAt, "run.startedAt");
  timestamp(run.endedAt, "run.endedAt");
  check(Date.parse(run.endedAt) >= Date.parse(run.startedAt), "run.endedAt precedes startedAt");
  object(run.provenance, "run.provenance");
  check(
    ["observed", "synthetic"].includes(run.provenance.kind),
    "run.provenance.kind must be explicit",
  );
  text(run.provenance.producer, "run.provenance.producer");
  text(run.provenance.receiptRef, "run.provenance.receiptRef");
  check(
    Array.isArray(run.provenance.evidence) && run.provenance.evidence.length <= 64,
    "run.provenance.evidence must be bounded",
  );
  for (const e of run.provenance.evidence) {
    object(e, "evidence");
    text(e.ref, "evidence.ref");
    digest(e.digest, "evidence.digest");
  }
  object(run.outcome, "run.outcome");
  check(OUTCOMES.includes(run.outcome.status), "run.outcome.status is invalid");
  check(
    ["passed", "failed", "not_evaluated"].includes(run.outcome.correctness),
    "run.outcome.correctness is invalid",
  );
  check(
    typeof run.outcome.evidenceComplete === "boolean",
    "run.outcome.evidenceComplete must be boolean",
  );
  check(
    typeof run.outcome.cleanupConfirmed === "boolean",
    "run.outcome.cleanupConfirmed must be boolean",
  );
  if (run.outcome.artifactDigest !== null)
    digest(run.outcome.artifactDigest, "run.outcome.artifactDigest");
  if (run.outcome.correctness === "passed") {
    check(run.provenance.evidence.length > 0, "Passed correctness requires evidence references");
    if (run.outcome.status === "succeeded")
      digest(run.outcome.artifactDigest, "Successful correctness requires an artifact digest");
  }
  object(run.metrics, "run.metrics");
  finite(run.metrics.latencyMs, "run.metrics.latencyMs", Number.MIN_VALUE);
  for (const metric of ["costUsd", "transferredBytes"]) {
    check(
      Object.hasOwn(run.metrics, metric),
      `${metric} must be explicit; use null when unmeasured`,
    );
    if (run.metrics[metric] !== null) finite(run.metrics[metric], `run.metrics.${metric}`);
  }
  if (run.metrics.transferredBytes !== null)
    integer(run.metrics.transferredBytes, "transferredBytes", 0, Number.MAX_SAFE_INTEGER);
  if (run.metrics.stagesMs !== undefined) {
    object(run.metrics.stagesMs, "run.metrics.stagesMs");
    check(Object.keys(run.metrics.stagesMs).length <= 32, "Too many timing stages");
    for (const [name, value] of Object.entries(run.metrics.stagesMs)) {
      text(name, "stage name");
      if (value !== null) finite(value, `stage ${name}`);
    }
  }
  return run;
}

export function quantile(values, q) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * q;
  const lower = Math.floor(index),
    weight = index - lower;
  return sorted[lower] * (1 - weight) + sorted[Math.min(lower + 1, sorted.length - 1)] * weight;
}
export function seededRandom(seed) {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0x100000000;
  };
}
function describe(values) {
  return {
    count: values.length,
    total: values.length ? values.reduce((a, b) => a + b, 0) : null,
    p50: quantile(values, 0.5),
    p95: quantile(values, 0.95),
    p99: quantile(values, 0.99),
  };
}
function aggregate(runs, expectedOutcome) {
  const outcomes = Object.fromEntries(OUTCOMES.map((o) => [o, 0]));
  for (const run of runs) outcomes[run.outcome.status]++;
  const accepted = runs.filter(
    (r) =>
      r.outcome.status === expectedOutcome &&
      r.outcome.correctness === "passed" &&
      r.outcome.evidenceComplete &&
      r.outcome.cleanupConfirmed,
  ).length;
  const metrics = Object.fromEntries(
    METRICS.map((metric) => {
      const known = runs.map((r) => r.metrics[metric]).filter((n) => n !== null);
      const allKnown = known.length === runs.length && runs.length > 0;
      return [
        metric,
        {
          ...describe(known),
          missingCount: runs.length - known.length,
          completeTotal: allKnown ? known.reduce((a, b) => a + b, 0) : null,
          perAcceptedResult:
            allKnown && accepted > 0 ? known.reduce((a, b) => a + b, 0) / accepted : null,
        },
      ];
    }),
  );
  return {
    count: runs.length,
    acceptedCount: accepted,
    outcomes,
    correctnessFailures: runs.filter((r) => r.outcome.correctness === "failed").length,
    evidenceIncomplete: runs.filter((r) => !r.outcome.evidenceComplete).length,
    cleanupUnconfirmed: runs.filter((r) => !r.outcome.cleanupConfirmed).length,
    censoredCount: runs.filter((r) =>
      ["timed_out", "cancelled", "unknown"].includes(r.outcome.status),
    ).length,
    metrics,
  };
}
function improvement(base, candidate) {
  return base === 0 ? (candidate === 0 ? 0 : null) : 1 - candidate / base;
}

function compareMetric(pairs, metric, q, statistics, familySize, seedOffset) {
  const complete = pairs.filter(
    (p) => p.baseline.metrics[metric] !== null && p.candidate.metrics[metric] !== null,
  );
  const groups = new Map();
  for (const pair of complete) {
    const group = groups.get(pair.plan.blockId) ?? [];
    group.push(pair);
    groups.set(pair.plan.blockId, group);
  }
  const requiredPairs = Math.max(
    statistics.minimumPairs,
    Math.ceil(statistics.minimumTailObservations / (1 - q) - 1e-9),
  );
  const a = complete.map((p) => p.baseline.metrics[metric]),
    b = complete.map((p) => p.candidate.metrics[metric]);
  const baseline = quantile(a, q),
    candidate = quantile(b, q);
  const estimate = baseline === null ? null : improvement(baseline, candidate);
  const report = {
    metric,
    quantile: q,
    pairCount: complete.length,
    missingPairCount: pairs.length - complete.length,
    blockCount: groups.size,
    requiredPairs,
    requiredBlocks: statistics.minimumBlocks,
    baseline,
    candidate,
    absoluteChange: baseline === null ? null : candidate - baseline,
    improvement: estimate,
    interval: null,
    status: "insufficient_samples",
  };
  if (complete.length !== pairs.length) return { ...report, status: "missing_measurements" };
  if (complete.length < requiredPairs || groups.size < statistics.minimumBlocks) return report;
  if (estimate === null) return { ...report, status: "zero_baseline" };
  const alpha = (1 - statistics.confidence) / familySize;
  if ((statistics.bootstrapIterations * alpha) / 2 < 5)
    return { ...report, status: "insufficient_bootstrap_precision" };
  const blocks = [...groups.values()];
  const random = seededRandom((statistics.seed + seedOffset) >>> 0 || 1);
  const estimates = [];
  // Resample whole paired blocks, retaining within-block dependence and both arms.
  for (let i = 0; i < statistics.bootstrapIterations; i++) {
    const sampleA = [],
      sampleB = [];
    for (let j = 0; j < blocks.length; j++) {
      for (const pair of blocks[Math.floor(random() * blocks.length)]) {
        sampleA.push(pair.baseline.metrics[metric]);
        sampleB.push(pair.candidate.metrics[metric]);
      }
    }
    const value = improvement(quantile(sampleA, q), quantile(sampleB, q));
    if (value === null) return { ...report, status: "zero_baseline" };
    estimates.push(value);
  }
  return {
    ...report,
    status: "estimated",
    interval: {
      lower: quantile(estimates, alpha / 2),
      upper: quantile(estimates, 1 - alpha / 2),
      method: "paired-block-percentile-bootstrap",
      iterations: statistics.bootstrapIterations,
      familyConfidence: statistics.confidence,
      comparisonConfidence: 1 - alpha,
      familySize,
    },
  };
}

/** Pure analysis: supplied provenance is reported, never upgraded to a Verify attestation. */
export function analyzeExperiment({ policy, runs }) {
  validatePolicy(policy);
  check(Array.isArray(runs) && runs.length <= MAX_PAIRS * 2, "runs must be a bounded array");
  const pin = policyDigest(policy),
    issues = [],
    parsed = [],
    runIds = new Set(),
    slots = new Map();
  const plans = new Map(policy.pairs.map((p) => [p.id, p]));
  const cohorts = new Map(policy.cohorts.map((c) => [c.id, c]));
  const issue = (code, detail) => issues.push({ code, detail });
  for (let i = 0; i < runs.length; i++) {
    let run;
    try {
      run = validateRun(runs[i]);
    } catch (error) {
      issue("invalid_run", `Record ${i + 1}: ${error.message}`);
      continue;
    }
    parsed.push(run);
    if (runIds.has(run.runId)) issue("duplicate_run", run.runId);
    runIds.add(run.runId);
    const plan = plans.get(run.pairId),
      cohort = cohorts.get(run.cohortId);
    if (!plan || !cohort || run.cohortId !== plan.cohortId || run.blockId !== plan.blockId) {
      issue("unplanned_run", run.runId);
      continue;
    }
    if (run.experimentId !== policy.experimentId || run.policyDigest !== pin)
      issue("policy_mismatch", run.runId);
    if (Date.parse(run.startedAt) < Date.parse(policy.createdAt))
      issue("policy_not_predeclared", run.runId);
    if (canonical(run.treatment) !== canonical(policy[run.variant]))
      issue("treatment_mismatch", run.runId);
    if (canonical(run.fingerprint) !== canonical(cohort.fingerprint))
      issue("fingerprint_mismatch", run.runId);
    const key = `${run.pairId}\0${run.variant}`;
    if (slots.has(key)) issue("duplicate_pair_variant", `${run.pairId}/${run.variant}`);
    else slots.set(key, run);
    if (run.provenance.kind !== "observed") issue("synthetic_measurements", run.runId);
    if (run.outcome.correctness === "failed") issue("correctness_failure", run.runId);
    if (run.outcome.correctness === "not_evaluated") issue("correctness_unverified", run.runId);
    if (run.outcome.status !== cohort.expectedOutcome)
      issue("unexpected_outcome", `${run.runId}: ${run.outcome.status}`);
    if (!run.outcome.evidenceComplete) issue("incomplete_evidence", run.runId);
    if (!run.outcome.cleanupConfirmed) issue("unconfirmed_cleanup", run.runId);
  }
  const matched = [];
  for (const plan of policy.pairs) {
    const baseline = slots.get(`${plan.id}\0baseline`),
      candidate = slots.get(`${plan.id}\0candidate`);
    if (!baseline || !candidate) {
      issue(
        "missing_planned_run",
        `${plan.id}: ${!baseline ? "baseline" : ""}${!baseline && !candidate ? "," : ""}${!candidate ? "candidate" : ""}`,
      );
      continue;
    }
    const first = plan.order[0] === "baseline" ? baseline : candidate,
      second = plan.order[1] === "baseline" ? baseline : candidate;
    if (Date.parse(first.endedAt) > Date.parse(second.startedAt))
      issue("pair_order_or_overlap", plan.id);
    if (baseline.outcome.artifactDigest !== candidate.outcome.artifactDigest)
      issue("artifact_mismatch", plan.id);
    matched.push({ plan, baseline, candidate });
  }
  const identicalTreatments = ["binaryDigest", "configurationDigest", "implementationDigest"].every(
    (key) => policy.baseline[key] === policy.candidate[key],
  );
  if (identicalTreatments)
    issue(
      "identical_treatments",
      "No implementation, binary, or configuration change is under comparison",
    );
  if (policy.purpose === "sanity")
    issue("sanity_only", "A sanity experiment cannot establish a product benefit");
  for (const [field, qualified] of Object.entries(policy.design))
    if (qualified === false) issue("unqualified_design", field);
  const familySize = 1 + policy.cohorts.reduce((n, c) => n + c.guardrails.length, 0);
  let seedOffset = 0;
  const comparisons = [];
  const summaries = policy.cohorts.map((cohort) => {
    const cohortPairs = matched.filter((p) => p.plan.cohortId === cohort.id);
    const arms = Object.fromEntries(
      VARIANTS.map((v) => [
        v,
        aggregate(
          parsed.filter((r) => r.cohortId === cohort.id && r.variant === v),
          cohort.expectedOutcome,
        ),
      ]),
    );
    const checks = [];
    if (policy.primary.cohortId === cohort.id) {
      const p = policy.primary;
      const comparison = compareMetric(
        cohortPairs,
        p.metric,
        p.quantile,
        policy.statistics,
        familySize,
        ++seedOffset,
      );
      const verdict =
        comparison.status !== "estimated"
          ? comparison.status
          : comparison.interval.lower >= p.minimumImprovement
            ? "passed"
            : comparison.interval.upper < p.minimumImprovement
              ? "benefit_not_demonstrated"
              : "inconclusive";
      checks.push({
        role: "primary",
        minimumImprovement: p.minimumImprovement,
        verdict,
        ...comparison,
      });
    }
    for (const guardrail of cohort.guardrails) {
      const comparison = compareMetric(
        cohortPairs,
        guardrail.metric,
        guardrail.quantile,
        policy.statistics,
        familySize,
        ++seedOffset,
      );
      const verdict =
        comparison.status !== "estimated"
          ? comparison.status
          : comparison.interval.lower >= -guardrail.maximumRegression
            ? "passed"
            : comparison.interval.upper < -guardrail.maximumRegression
              ? "regression"
              : "inconclusive";
      checks.push({
        role: "guardrail",
        maximumRegression: guardrail.maximumRegression,
        verdict,
        ...comparison,
      });
    }
    comparisons.push(...checks);
    return {
      id: cohort.id,
      fingerprint: cohort.fingerprint,
      expectedOutcome: cohort.expectedOutcome,
      plannedPairCount: policy.pairs.filter((p) => p.cohortId === cohort.id).length,
      matchedPairCount: cohortPairs.length,
      ...arms,
      checks,
    };
  });
  let status;
  if (!runs.length) status = "no_measurements";
  else if (
    issues.some((i) =>
      [
        "invalid_run",
        "duplicate_run",
        "unplanned_run",
        "policy_mismatch",
        "policy_not_predeclared",
        "treatment_mismatch",
        "fingerprint_mismatch",
        "duplicate_pair_variant",
        "pair_order_or_overlap",
      ].includes(i.code),
    )
  )
    status = "incomparable";
  else if (
    issues.some((i) =>
      [
        "correctness_failure",
        "artifact_mismatch",
        "unexpected_outcome",
        "correctness_unverified",
        "incomplete_evidence",
        "unconfirmed_cleanup",
      ].includes(i.code),
    )
  )
    status = "correctness_or_completion_blocked";
  else if (issues.some((i) => i.code === "synthetic_measurements")) status = "synthetic_only";
  else if (issues.some((i) => i.code === "missing_planned_run")) status = "incomplete_experiment";
  else if (
    comparisons.some((c) =>
      ["insufficient_samples", "insufficient_bootstrap_precision"].includes(c.verdict),
    )
  )
    status = "insufficient_samples";
  else if (comparisons.some((c) => ["missing_measurements", "zero_baseline"].includes(c.verdict)))
    status = "insufficient_measurements";
  else if (issues.some((i) => i.code === "unqualified_design"))
    status = "unqualified_experiment_design";
  else if (identicalTreatments || policy.purpose === "sanity") status = "sanity_only";
  else if (comparisons.some((c) => ["benefit_not_demonstrated", "regression"].includes(c.verdict)))
    status = "benefit_not_demonstrated";
  else if (comparisons.some((c) => c.verdict === "inconclusive")) status = "inconclusive";
  else status = "measured_benefit";
  return {
    schemaVersion: SCHEMA_VERSION,
    experimentId: policy.experimentId,
    policyDigest: pin,
    status,
    speedupClaim: status === "measured_benefit" && policy.primary.metric === "latencyMs",
    claim:
      status === "measured_benefit"
        ? "Measured benefit for the declared cohort and scope only"
        : "No speedup claim",
    authority: "local-advisory",
    mergeEligible: false,
    recordCount: runs.length,
    validRecordCount: parsed.length,
    plannedRunCount: policy.pairs.length * 2,
    observedRecordCount: parsed.filter((r) => r.provenance.kind === "observed").length,
    syntheticRecordCount: parsed.filter((r) => r.provenance.kind === "synthetic").length,
    inputDigest: sha256(runs),
    issues,
    cohorts: summaries,
    limitations: [
      "Ingested provenance is a producer assertion; this analyzer does not authenticate execution receipts or grant Verify admission.",
      "Independent blocks and resource equivalence must be established by the experiment operator, not inferred from identifiers.",
      "Quantiles summarize observed elapsed durations; timed-out, cancelled, or unknown results are not completed-build latency and block benefit claims.",
      "Unknown costs and transfer bytes remain null. Known-only summaries are incomplete when missingCount is nonzero.",
      "Stages may overlap; they are never summed into end-to-end latency. Local command measurements do not establish remote or accepted-build performance.",
      "Sample floors are screening safeguards, not a power calculation or proof of representativeness; interval estimates remain conditional on the design.",
      "Confidence intervals use paired block resampling and Bonferroni adjustment across all predeclared comparisons.",
    ],
  };
}
