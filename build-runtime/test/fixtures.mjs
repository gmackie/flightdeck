import { sha256, createBuild, claimEffect, applyEffect, createOperation } from "../src/core.mjs";
export const h = (c) => `sha256:${c.repeat(64)}`;
export const spec = () => ({
  schemaVersion: 1,
  source: {
    repositoryId: "repo_1",
    revision: "a".repeat(40),
    treeOid: "b".repeat(40),
    manifestDigest: h("c"),
    complete: true,
    fileCount: 2,
    totalBytes: 42,
  },
  command: "test",
  targets: ["//..."],
  profileId: "balanced",
  bazelVersion: "9.3.3",
  toolchainImageDigest: h("d"),
  recipeDigest: h("e"),
  configurationDigest: h("f"),
  plugins: [
    { id: "bep", version: "1" },
    { id: "artifact-manifest", version: "1" },
  ],
  options: { compilationMode: "fastbuild", remoteDownloadOutputs: "toplevel", keepGoing: true },
  limits: { timeoutSeconds: 120, maxAttempts: 3 },
});
export const registry = [{ id: "bazel-build", revision: "deploy:sha256:1234", kinds: ["build"] }];
export const subject = () => ({
  schemaVersion: 1,
  workspaceId: "ws_1",
  runId: "run/abc@main",
  plan: { id: "plan_1", revision: h("1") },
  leg: {
    id: "build",
    attempt: 1,
    kind: "build",
    adapter: { id: "bazel-build", revision: "deploy:sha256:1234" },
  },
  specification: {
    workspaceId: "ws_1",
    authority: "kanbanger",
    kind: "specification",
    id: "spec_1",
    revision: h("2"),
  },
  candidate: {
    repositoryId: "repo_1",
    baseRevision: "9".repeat(40),
    headRevision: "a".repeat(40),
    treeDigest: h("c"),
  },
  artifact: null,
  configurationDigest: h("f"),
  environment: null,
  predecessors: [],
  policy: { mode: "auto", requiredApprovals: 0, policyRevision: h("3"), maxAgeSeconds: 300 },
  requiredChecks: ["verify:source"],
});
export async function operation() {
  const s = subject();
  return {
    schemaVersion: 1,
    operationId: "operation:run/abc@main:build:1",
    workspaceId: "ws_1",
    subjectDigest: await sha256(s),
    subject: s,
  };
}
export async function state(now = 1000, buildSpec = spec()) {
  return createBuild({
    id: "b_test",
    workspaceId: "ws_1",
    requestDigest: await sha256(buildSpec),
    specDigest: await sha256(buildSpec),
    spec: buildSpec,
    now,
  });
}
export const snapshot = (s) => ({
  verified: true,
  snapshot: structuredClone(s.spec.source),
  snapshotHandle: "opaque-snapshot-handle",
});
export function runner(s, status = "running", overrides = {}) {
  const a = s.attempts.at(-1);
  return {
    leaseId: a.leaseId,
    attemptId: a.id,
    fence: a.fence,
    status,
    providerReference: "real-runner-job-42",
    ...(status === "succeeded"
      ? {
          exitCode: 0,
          bepComplete: true,
          processStopped: true,
          manifestHandle: "opaque-retained-manifest",
        }
      : status === "failed"
        ? { exitCode: 1, bepComplete: true, processStopped: true }
        : {}),
    ...overrides,
  };
}
export function artifactResult(s) {
  return {
    registered: true,
    buildId: s.id,
    attemptId: s.attempts.at(-1).id,
    specDigest: s.specDigest,
    artifact: {
      digest: h("4"),
      buildRecipeDigest: s.spec.recipeDigest,
      sourceTreeDigest: s.spec.source.manifestDigest,
      manifestRef: {
        workspaceId: s.workspaceId,
        authority: "flightdeck-artifacts",
        kind: "manifest",
        id: "manifest_1",
        revision: h("4"),
      },
    },
  };
}
export function cleanup(s, safeToRetry = true) {
  const a = s.attempts.at(-1);
  return {
    leaseId: a.leaseId,
    fence: a.fence,
    revoked: true,
    processStopped: true,
    safeToRetry,
    providerReference: a.providerReference,
  };
}
export function sourceReady(s, now = 1001) {
  const e = claimEffect(s, now);
  if (e.kind !== "validate_source") throw Error("Expected source validation");
  applyEffect(s, e, snapshot(s), now + 1);
  return s;
}
export function running(s, now = 1001) {
  sourceReady(s, now);
  const e = claimEffect(s, now + 2);
  applyEffect(s, e, runner(s), now + 3);
  return s;
}
export async function operationState(now = 1000) {
  const op = await operation(),
    s = createOperation({
      id: "op_test",
      workspaceId: "ws_1",
      requestDigest: await sha256(op),
      operation: op,
      now,
    });
  const resolved = {
    spec: spec(),
    binding: {
      subjectDigest: op.subjectDigest,
      specification: op.subject.specification,
      buildRecipeDigest: h("e"),
      configurationDigest: h("f"),
      sourceManifestDigest: h("c"),
      immutable: true,
    },
    specDigest: await sha256(spec()),
  };
  applyEffect(s, claimEffect(s, now), resolved, now + 1);
  return s;
}
