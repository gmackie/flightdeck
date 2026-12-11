import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  applyCommand,
  clearanceSubject,
  publishPlan,
  startFlight,
} from "../../../packages/delivery/src/index.ts";

// Optional cross-repository conformance check. It uses actual domain services and
// SQLite, with explicit test principals/authorization; it performs no provider I/O.
const verifyServer = process.argv[2];
assert(
  verifyServer,
  "Usage: node --experimental-transform-types scripts/check-verify-contract.mjs /path/to/verify/server",
);
const moduleAt = (path) => import(pathToFileURL(join(resolve(verifyServer), path)).href);
const [{ VerifyService }, { Repository }, { SqliteDatabase }, verifyHash, verifyIntegrations] =
  await Promise.all([
    moduleAt("src/service.ts"),
    moduleAt("src/repository.ts"),
    moduleAt("tests/sqlite.ts"),
    moduleAt("src/canonical.ts"),
    moduleAt("src/integration-providers.ts"),
  ]);
const db = new SqliteDatabase();
const now = 1_800_000_000_000;
const H = (letter) => `sha256:${letter.repeat(64)}`;
const workspaceId = "contract-check";
const owner = {
  issuer: "https://nathan.example/api/auth",
  subject: "owner",
  kind: "agent",
  clientId: "conformance",
  scopes: [],
};
const runner = { ...owner, subject: "runner" };
let sequence = 0;
const verify = new VerifyService(
  new Repository(db),
  {
    async authorize(_actor, workspace) {
      assert.equal(workspace, workspaceId);
    },
  },
  () => now,
  () => `contract-${++sequence}`,
);
try {
  const policy = await verify.publishPolicy(
    owner,
    {
      workspaceId,
      id: "delivery-policy",
      name: "Delivery contract",
      checks: [
        { id: "unit", name: "Unit", producerIds: ["ci"], freshnessMs: 60000, allowWaiver: false },
      ],
      maxVerdictAgeMs: 30000,
    },
    "policy-publish",
  );
  const producer = {
    workspaceId,
    id: "ci",
    name: "Conformance CI",
    principal: { issuer: runner.issuer, subject: runner.subject },
    checkIds: ["unit"],
    active: true,
  };
  await verify.putProducer(owner, producer, 0, "producer-register");
  const actor = { issuer: owner.issuer, subject: owner.subject };
  const plan = await publishPlan({
    workspaceId,
    id: "release",
    name: "Contract flight",
    maxConcurrentLegs: 1,
    legs: [
      {
        id: "deploy",
        name: "Deploy",
        kind: "deploy",
        dependsOn: [],
        environmentId: "staging",
        adapter: { id: "fixture-executor", revision: "v1" },
        requiredChecks: ["unit"],
        clearance: {
          mode: "auto",
          requiredApprovals: 0,
          policyRevision: policy.revision,
          maxAgeSeconds: 60,
        },
        maxAttempts: 2,
      },
    ],
  });
  const run = await startFlight(plan, {
    id: "contract-flight",
    actor,
    now,
    inputs: {
      specification: {
        workspaceId,
        authority: "kanbanger",
        kind: "specification",
        id: "spec-1",
        revision: "r1",
      },
      candidate: {
        repositoryId: "repository-1",
        baseRevision: "a".repeat(40),
        headRevision: "b".repeat(40),
        treeDigest: H("c"),
      },
      configurationDigest: H("d"),
      artifact: {
        digest: H("a"),
        buildRecipeDigest: H("b"),
        sourceTreeDigest: H("c"),
        manifestRef: {
          workspaceId,
          authority: "flightdeck",
          kind: "artifact",
          id: "artifact-1",
          revision: H("a"),
        },
      },
    },
  });
  const environment = { id: "staging", epoch: 7 };
  const binding = await clearanceSubject(run, "deploy", environment);
  assert.equal(await verifyHash.digest(binding.subject), binding.subjectDigest);
  let evaluation = await verify.create(
    owner,
    { workspaceId, subject: binding.subject, policyId: policy.id, policyRevision: policy.revision },
    "evaluation-create",
  );
  assert.equal(evaluation.subjectDigest, binding.subjectDigest);
  evaluation = await verify.record(
    runner,
    workspaceId,
    evaluation.id,
    {
      checkId: "unit",
      status: "pass",
      subjectDigest: binding.subjectDigest,
      observedAt: now,
      expiresAt: now + 60000,
      sourceRevision: run.inputs.candidate.headRevision,
      artifactDigest: run.inputs.artifact.digest,
      contentDigest: H("e"),
      contentRef: "fixture:conformance-check",
      summary: "Explicit conformance fixture; not a production CI result.",
    },
    evaluation.version,
    "evidence-record",
  );
  const issued = await verify.issueVerdict(
    owner,
    workspaceId,
    evaluation.id,
    evaluation.version,
    "verdict-issue",
  );
  const verdict = await verify.verdict(owner, workspaceId, issued.id);
  const cleared = await applyCommand(run, {
    type: "grant",
    commandId: "grant",
    expectedVersion: run.version,
    actor,
    now: now + 1,
    legId: "deploy",
    subjectDigest: binding.subjectDigest,
    proofs: { verdict, approvals: [], environment },
  });
  assert.equal(cleared.run.legs[0].current.clearance.status, "granted");
  const changed = structuredClone(run);
  changed.inputs.configurationDigest = H("f");
  const changedBinding = await clearanceSubject(changed, "deploy", environment);
  await assert.rejects(
    applyCommand(changed, {
      type: "grant",
      commandId: "grant-changed",
      expectedVersion: changed.version,
      actor,
      now: now + 1,
      legId: "deploy",
      subjectDigest: changedBinding.subjectDigest,
      proofs: { verdict, approvals: [], environment },
    }),
    { code: "verification_required" },
  );
  await verify.putProducer(owner, { ...producer, active: false }, 1, "producer-revoke");
  await assert.rejects(verify.verdict(owner, workspaceId, issued.id), { code: "conflict" });
  // Source's real caller-owned acquire_plan wrapper plus Runway's disconnected
  // build_plan_create request draft. This inspects identifiers only; it never
  // grants a Verify verdict, Source publication or Runway execution lease.
  const sourceTreeOid = "d".repeat(40);
  const sourceManifestDigest = H("c");
  const sourceAcquisition = {
    synthetic: false,
    observedAt: new Date(now).toISOString(),
    provenance: "caller-owned-source-runtime",
    productionQualified: false,
    data: {
      repositoryId: run.inputs.candidate.repositoryId,
      revision: run.inputs.candidate.headRevision,
      treeOid: sourceTreeOid,
      manifestDigest: sourceManifestDigest,
      paths: [],
      files: [
        { path: "BUILD.bazel", mode: "100644", oid: "e".repeat(40), digest: H("e"), size: 3 },
      ],
      selectedCount: 1,
      totalFiles: 1,
      selectedBytes: 3,
      totalBytes: 3,
      completeSnapshot: true,
      missingPaths: [],
      historyComplete: true,
      mode: "full-snapshot",
      dependencyClosure: "Caller-selected paths only; no language dependency inference.",
    },
  };
  const planDraft = {
    ok: true,
    plan: {
      id: "draft-1",
      digest: H("7"),
      requestDigest: H("7"),
      digestKind: "requested-inputs",
      spec: null,
      specDigest: null,
      repositoryId: run.inputs.candidate.repositoryId,
      revision: run.inputs.candidate.headRevision,
      treeOid: sourceTreeOid,
      manifestDigest: sourceManifestDigest,
      targets: ["//..."],
      profileId: "balanced",
      plugins: ["bep"],
      input: {
        repositoryId: run.inputs.candidate.repositoryId,
        revision: run.inputs.candidate.headRevision,
        treeOid: sourceTreeOid,
        manifestDigest: sourceManifestDigest,
        targets: ["//..."],
        profileId: "balanced",
        plugins: ["bep"],
      },
      source: { status: "unverified", authority: "Source" },
      ready: false,
      provenance: { kind: "local-request-review", executionStarted: false },
    },
    connection: { configured: false },
  };
  const inspected = await verifyIntegrations.inspectSourceRunwayBuildPlan(
    sourceAcquisition,
    planDraft,
    {
      workspaceId,
      repositoryId: run.inputs.candidate.repositoryId,
      revision: run.inputs.candidate.headRevision,
      treeOid: sourceTreeOid,
      manifestDigest: sourceManifestDigest,
    },
  );
  assert.equal(inspected.matchingSource, true);
  assert.equal(inspected.executionAuthorized, false);
  assert.equal(inspected.readyForExecution, false);
  assert.equal(inspected.source.bytesVerified, false);
  assert.deepEqual(inspected.build.targets, ["//..."]);
  for (const field of ["revision", "treeOid", "manifestDigest"]) {
    await assert.rejects(
      verifyIntegrations.inspectSourceRunwayBuildPlan(
        sourceAcquisition,
        {
          ...planDraft,
          plan: {
            ...planDraft.plan,
            input: {
              ...planDraft.plan.input,
              [field]: field === "manifestDigest" ? H("f") : "f".repeat(40),
            },
          },
        },
        {
          workspaceId,
          repositoryId: run.inputs.candidate.repositoryId,
          revision: run.inputs.candidate.headRevision,
          treeOid: sourceTreeOid,
          manifestDigest: sourceManifestDigest,
        },
      ),
      { code: "conflict" },
    );
  }
  const fixtureUrl = new URL(
    "../../../packages/delivery/fixtures/clearance-v1.json",
    import.meta.url,
  );
  assert.deepEqual(JSON.parse(await readFile(fixtureUrl, "utf8")), {
    description: "Conformance fixture only; generated from Flightdeck and checked by Verify.",
    verifyPolicy: policy,
    ...binding,
    verdict,
  });
  console.log(
    JSON.stringify({
      passed: true,
      checks: [
        "canonical-digest-parity",
        "policy-binding",
        "immutable-verdict-to-clearance",
        "changed-input-rejection",
        "live-producer-revocation",
        "source-runway-build-plan-identity-and-authority",
      ],
      subjectDigest: binding.subjectDigest,
    }),
  );
} finally {
  db.close();
}
