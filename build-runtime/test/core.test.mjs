import test from "node:test";
import assert from "node:assert/strict";
import {
  canonical,
  sha256,
  validateSpec,
  validateDraft,
  validateExecute,
  validateSubject,
  validateResolvedOperation,
  validateSnapshot,
  createBuild,
  claimEffect,
  applyEffect,
  effectFailed,
  ensureSameRequest,
  cancelBuild,
  retryBuild,
  tick,
  nextAlarm,
  eventPage,
  publicBuild,
  makeReceipt,
  operationView,
  scopedId,
} from "../src/core.mjs";
import {
  h,
  spec,
  subject,
  registry,
  operation,
  state,
  runner,
  artifactResult,
  cleanup,
  sourceReady,
  running,
  operationState,
} from "./fixtures.mjs";

test("canonical hashing agrees across object key order and rejects non-JSON values", async () => {
  assert.equal(
    canonical({ z: [2, 1], a: { y: true, x: null } }),
    '{"a":{"x":null,"y":true},"z":[2,1]}',
  );
  assert.equal(await sha256({ b: 2, a: 1 }), await sha256({ a: 1, b: 2 }));
  for (const value of [undefined, NaN, Infinity, 1n, { x: undefined }, new Date(), Array(2)])
    assert.throws(() => canonical(value));
});

test("runnable specs reject partial source, unsupported bounds, traversal, flags, and fake tree digests", () => {
  validateSpec(spec());
  for (const mutate of [
    (s) => (s.source.complete = false),
    (s) => (s.source.fileCount = 513),
    (s) => (s.source.totalBytes = 4 * 1024 * 1024 + 1),
    (s) => (s.source.manifestDigest = s.source.treeOid),
    (s) => (s.targets = ["//safe/../..."]),
    (s) => (s.targets = ["--config=attacker"]),
    (s) => (s.options.shell = "echo unsafe"),
    (s) => (s.plugins = [{ id: "download-and-run", version: "1" }]),
  ]) {
    const s = spec();
    mutate(s);
    assert.throws(() => validateSpec(s));
  }
  const draft = {
    source: { repositoryId: "repo_1", revision: "main" },
    targets: ["//safe/../..."],
    profileId: "balanced",
    plugins: [],
  };
  assert.throws(() => validateDraft(draft));
});

test("source snapshot proof must bind every complete snapshot field", async () => {
  const s = await state();
  assert.throws(() =>
    validateSnapshot(
      {
        verified: true,
        snapshot: { ...s.spec.source, revision: "0".repeat(40) },
        snapshotHandle: "handle",
      },
      s.spec,
    ),
  );
  assert.throws(() =>
    validateSnapshot(
      { verified: false, snapshot: s.spec.source, snapshotHandle: "handle" },
      s.spec,
    ),
  );
});

test("same idempotency identity rejects different input and immutable spec cannot be changed through returned view", async () => {
  const input = spec(),
    s = await state(1000, input);
  ensureSameRequest(s, s.requestDigest);
  assert.throws(() => ensureSameRequest(s, h("0")), { code: "IDEMPOTENCY_CONFLICT" });
  input.targets.push("//evil:target");
  const view = publicBuild(s);
  view.spec.targets.push("//also:evil");
  assert.deepEqual(s.spec.targets, ["//..."]);
});

test("runner exit zero cannot create success before complete evidence is registered", async () => {
  const s = running(await state());
  let e = claimEffect(s, 4000);
  assert.throws(() => applyEffect(s, e, runner(s, "succeeded", { bepComplete: false }), 4001), {
    code: "INCOMPLETE_EVIDENCE",
  });
  applyEffect(s, e, runner(s, "succeeded"), 4002);
  assert.equal(s.phase, "collecting");
  assert.equal(s.outcome, null);
  e = claimEffect(s, 4003);
  const bad = artifactResult(s);
  bad.artifact.sourceTreeDigest = h("0");
  assert.throws(() => applyEffect(s, e, bad, 4004));
  applyEffect(s, e, artifactResult(s), 4005);
  assert.equal(s.outcome, "succeeded");
  assert.equal(s.verification.status, "not_requested");
  assert.equal(s.release.status, "not_evaluated");
});

test("cancel wins over an in-flight submit and cleanup remains independent", async () => {
  const s = sourceReady(await state());
  const submission = claimEffect(s, 1010),
    late = runner(s, "succeeded");
  cancelBuild(s, "constructor", "User requested cancellation", 1011);
  assert.equal(s.outcome, "cancelled");
  assert.equal(s.cleanup.status, "pending");
  assert.equal(applyEffect(s, submission, late, 1012), false);
  assert.throws(() => retryBuild(s, "retry_1", 1013), { code: "RETRY_UNSAFE" });
  const cancel = claimEffect(s, 1014);
  assert.equal(cancel.kind, "cancel");
  effectFailed(s, cancel, new Error("network outage"), 1015);
  assert.equal(s.cleanup.status, "unconfirmed");
  const retryCancel = claimEffect(s, 4000);
  applyEffect(s, retryCancel, cleanup(s), 4001);
  assert.equal(s.cleanup.status, "confirmed");
  assert.equal(s.outcome, "cancelled");
});

test("explicit retry retains one build, appends attempt, and fences prior responses", async () => {
  const s = running(await state()),
    oldPoll = claimEffect(s, 4000),
    oldResponse = runner(s, "succeeded");
  cancelBuild(s, "cancel_1", "Stop", 4001);
  applyEffect(s, claimEffect(s, 4002), cleanup(s), 4003);
  retryBuild(s, "retry_1", 4004);
  retryBuild(s, "retry_1", 4005);
  assert.equal(s.id, "b_test");
  assert.equal(s.attempts.length, 2);
  assert.ok(s.attempts[1].fence > s.attempts[0].fence);
  assert.equal(applyEffect(s, oldPoll, oldResponse, 4006), false);
  assert.equal(s.phase, "preparing");
});

test("known failed attempt can retry without repeating a successful operation", async () => {
  const s = running(await state());
  applyEffect(s, claimEffect(s, 4000), runner(s, "failed"), 4001);
  retryBuild(s, "retry_1", 4002);
  assert.equal(s.attempts.length, 2);
  const op = running(await operationState());
  assert.throws(() => cancelBuild(op, "cancel_1", "Stop", 4000), { code: "OPERATION_OWNED" });
  assert.throws(() => retryBuild(op, "retry_1", 4000), { code: "OPERATION_OWNED" });
});

test("deadline crossing during adapter I/O revokes the result before it can complete", async () => {
  const input = spec();
  input.limits.timeoutSeconds = 30;
  const s = running(await state(1000, input)),
    e = claimEffect(s, 4000),
    result = runner(s, "succeeded");
  assert.equal(applyEffect(s, e, result, 31_001), false);
  assert.equal(s.outcome, "timed_out");
  assert.equal(s.cleanup.status, "pending");
});

test("a stopped successful process can finish artifact registration after execution deadline", async () => {
  const input = spec();
  input.limits.timeoutSeconds = 30;
  const s = running(await state(1000, input));
  applyEffect(s, claimEffect(s, 4000), runner(s, "succeeded"), 4001);
  const e = claimEffect(s, 40_000);
  assert.equal(e.kind, "finalize_artifact");
  applyEffect(s, e, artifactResult(s), 40_001);
  assert.equal(s.outcome, "succeeded");
});

test("slow source validation cannot send an already expired initial lease", async () => {
  const s = await state(),
    e = claimEffect(s, 1001);
  effectFailed(s, e, new Error("Source temporarily unavailable"), 1002);
  const retried = claimEffect(s, 69_999);
  applyEffect(
    s,
    retried,
    { verified: true, snapshot: s.spec.source, snapshotHandle: "handle" },
    70_000,
  );
  claimEffect(s, 70_001);
  assert.equal(s.attempts[0].leaseExpiresAt, 121_000);
});

test("durable claims recover after crash and preserve recipient idempotency identity", async () => {
  let s = await state();
  const first = claimEffect(s, 1001);
  s = JSON.parse(JSON.stringify(s));
  assert.equal(claimEffect(s, 1002), null);
  tick(s, first.claimUntil + 1);
  const second = claimEffect(s, first.claimUntil + 2);
  assert.equal(second.id, first.id);
  assert.equal(second.tries, 2);
  assert.equal(
    applyEffect(
      s,
      first,
      { verified: true, snapshot: s.spec.source, snapshotHandle: "old" },
      first.claimUntil + 3,
    ),
    false,
  );
  assert.ok(nextAlarm(s, first.claimUntil + 4) > first.claimUntil + 4);
});

test("unknown runner readback is never recast as failed/no-effect", async () => {
  const s = running(await state());
  applyEffect(s, claimEffect(s, 4000), runner(s, "unknown"), 4001);
  assert.equal(s.outcome, null);
  assert.ok(s.outbox.some((x) => x.kind === "poll"));
});

test("PR69 validates full subject, policy, registry, workspace, and canonical digest", async () => {
  const op = await operation();
  await validateExecute(op, "ws_1", registry);
  assert.equal((await scopedId("op_", "ws_1", "o".repeat(256))).length, 35);
  for (const mutate of [
    (s) => (s.plan.revision = "main"),
    (s) => (s.policy.requiredApprovals = 1),
    (s) => (s.policy.maxAgeSeconds = 9),
    (s) => (s.leg.kind = "test"),
    (s) => (s.leg.attempt = 11),
    (s) => (s.extra = true),
    (s) => (s.specification.workspaceId = "ws_other"),
    (s) => (s.specification.authority = "attacker"),
    (s) => (s.candidate.treeDigest = s.candidate.headRevision),
    (s) => (s.leg.adapter.revision = "floating"),
  ]) {
    const s = subject();
    mutate(s);
    assert.throws(() => validateSubject(s, "ws_1", registry));
  }
  const bad = await operation();
  bad.subject.configurationDigest = h("0");
  await assert.rejects(validateExecute(bad, "ws_1", registry), { code: "SUBJECT_DIGEST_MISMATCH" });
});

test("operation recipe resolution must bind exact source, specification, and configuration", async () => {
  const op = await operation(),
    result = {
      spec: spec(),
      binding: {
        subjectDigest: op.subjectDigest,
        specification: op.subject.specification,
        buildRecipeDigest: h("e"),
        configurationDigest: h("f"),
        sourceManifestDigest: h("c"),
        immutable: true,
      },
    };
  validateResolvedOperation(result, op);
  result.spec.configurationDigest = h("0");
  assert.throws(() => validateResolvedOperation(result, op), { code: "BINDING_MISMATCH" });
});

test("unknown receipt is immutable and same-provider readback can create a later authoritative receipt", async () => {
  const s = running(await operationState());
  tick(s, 62_000);
  assert.equal(s.outcome, "infra_error");
  let e = claimEffect(s, 62_001);
  assert.equal(e.kind, "cancel");
  applyEffect(s, e, cleanup(s), 62_002);
  e = claimEffect(s, 62_003);
  assert.equal(e.kind, "receipt");
  const unknown = await makeReceipt(s, 62_004);
  applyEffect(s, e, unknown, 62_005);
  assert.equal(operationView(s).status, "unknown");
  assert.equal(unknown.externalReference, "real-runner-job-42");
  e = claimEffect(s, 65_000);
  assert.equal(e.kind, "reconcile");
  applyEffect(s, e, runner(s, "failed"), 65_001);
  e = claimEffect(s, 65_002);
  const final = await makeReceipt(s, 65_003);
  applyEffect(s, e, final, 65_004);
  assert.equal(operationView(s).status, "failed");
  assert.equal(s.receipts.length, 2);
  assert.notEqual(final.id, unknown.id);
  assert.deepEqual(s.receipts[0], unknown);
  const { digest, ...body } = final;
  assert.equal(digest, await sha256(body));
  assert.equal(s.attempts.length, 1);
});

test("no runner provider reference means no manufactured executor receipt", async () => {
  const s = await operationState();
  tick(s, 122_000);
  await assert.rejects(makeReceipt(s, 122_001), { code: "PROVIDER_NOT_OBSERVED" });
  assert.equal(operationView(s).status, "running");
});

test("late operation resolution cannot resurrect a revoked generation", async () => {
  const op = await operation(),
    s = (await import("../src/core.mjs")).createOperation({
      id: "op_late",
      workspaceId: "ws_1",
      requestDigest: h("0"),
      operation: op,
      now: 1,
    });
  const e = claimEffect(s, 2);
  s.fence++;
  s.outcome = "cancelled";
  s.phase = "finished";
  assert.equal(applyEffect(s, e, {}, 3), false);
  assert.equal(s.attempts.length, 0);
});

test("bounded event cursor explicitly reports a retention gap and secrets stay out of public state", async () => {
  const s = await state();
  for (let i = 0; i < 310; i++) {
    const e = claimEffect(s, 1001 + i * 60_000);
    if (e) effectFailed(s, e, new Error("offline"), 1002 + i * 60_000);
  }
  // Explicit bounded-window fixture models a client reconnecting after retention.
  s.events = [
    { sequence: 42, type: "build.created" },
    { sequence: 43, type: "attempt.created" },
  ];
  s.latestSequence = 43;
  const page = eventPage(s, 1, 100);
  assert.equal(page.resyncRequired, true);
  assert.equal(page.cursorExpired, true);
  assert.equal(page.earliestSequence, 42);
  assert.throws(() => eventPage(s, 0, 101));
  assert.ok(!JSON.stringify(publicBuild(s)).includes("snapshotHandle"));
  assert.ok(!Object.hasOwn(publicBuild(s), "outbox"));
});
