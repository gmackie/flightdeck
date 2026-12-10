import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  MigrationError,
  type OwnershipTransferInput,
  planForgeGraphImport,
  planOwnershipTransfer,
} from "../src/migration.ts";

const hash = (character: string) => `sha256:${character.repeat(64)}`;
const configuration = () => ({
  app: "example",
  server: "https://forge.example",
  stages: [
    {
      name: "production",
      url: "https://app.example",
      targets: [
        {
          name: "web",
          platform: "cloudflare-workers",
          config: {
            accountId: "a".repeat(32),
            workerName: "example-web",
            appDir: "apps/web",
            deployTool: "cf",
            buildCommand: "npm run build",
            syncSecrets: false,
            secretRefs: [{ name: "api", reference: "secret://workspace/service/api@v1" }],
          },
        },
        {
          name: "jobs",
          platform: "hetzner-systemd",
          nodeId: "node-1",
          config: { serviceName: "jobs", workingDir: "apps/jobs" },
        },
        { name: "mobile", platform: "expo-eas", config: {} },
      ],
    },
  ],
});
const importConfig = (config: unknown) =>
  planForgeGraphImport({ workspaceId: "example-workspace", configuration: config });
async function transferInput(): Promise<OwnershipTransferInput> {
  const plan = await importConfig(configuration());
  const target = plan.targets.find((target) => target.name === "web")!;
  return {
    target,
    direction: "to-runway",
    nextEpoch: 8,
    proofs: [],
    observation: {
      targetId: target.id,
      physicalTarget: target.physicalTarget!,
      writer: "forgegraph",
      liveRevision: "b".repeat(40),
      configurationDigest: target.configurationDigest,
      epoch: 7,
      observedAt: 100_000,
      activeOperations: 0,
      unknownOutcomes: 0,
    },
  };
}
async function completeProofs(input: OwnershipTransferInput, now = 100_000) {
  const draft = await planOwnershipTransfer(input, now);
  input.proofs = draft.requiredProofs.map((kind, index) => ({
    kind,
    reference: `urn:evidence:${kind}`,
    subjectDigest: draft.subjectDigest,
    observedAt: now - draft.requiredProofs.length + index + 1,
  }));
  return input;
}

test("import maps explicit mixed targets without granting a new writer", async () => {
  const plan = await importConfig(configuration());
  assert.equal(plan.mode, "import-only");
  assert.equal(plan.canExecute, false);
  assert.deepEqual(
    plan.targets.map((target) => target.runtime),
    ["private-fleet", "unsupported", "cloudflare-workers"],
  );
  assert.ok(
    plan.targets.every(
      (target) => target.currentWriter === "forgegraph" && !target.executionEnabled,
    ),
  );
  assert.equal(plan.targets.find((target) => target.name === "web")!.deployTool, "cf");
  assert.match(
    plan.targets.find((target) => target.name === "mobile")!.blockers[0]!,
    /qualified adapter/u,
  );
  assert.equal(
    plan.targets.find((target) => target.name === "jobs")!.physicalTarget,
    "fleet:node-1:service:jobs",
  );
});

test("canonical digests survive object-key order and bind command/configuration changes", async () => {
  const source = configuration();
  const first = await importConfig(source);
  const reordered = { stages: source.stages, server: source.server, app: source.app };
  assert.equal((await importConfig(reordered)).configurationDigest, first.configurationDigest);
  source.stages[0]!.targets[0]!.config.buildCommand = "npm run build:release";
  const changed = await importConfig(source);
  assert.notEqual(changed.configurationDigest, first.configurationDigest);
  assert.notEqual(
    changed.targets.find((x) => x.name === "web")!.configurationDigest,
    first.targets.find((x) => x.name === "web")!.configurationDigest,
  );
});

test("the public-style Workers config stays unresolved until its exact account is mapped", async () => {
  const plan = await importConfig({
    app: "example",
    stages: [
      {
        name: "production",
        targets: [
          {
            name: "worker",
            platform: "cloudflare-workers",
            nodeId: "build-node",
            config: {
              workerName: "example",
              appDir: "apps/web",
              deployTool: "cf",
              syncSecrets: false,
            },
          },
        ],
      },
    ],
  });
  assert.equal(plan.targets[0]!.physicalTarget, null);
  assert.match(plan.targets[0]!.blockers[0]!, /exact account/u);
  assert.equal(plan.targets[0]!.currentWriter, "forgegraph");
});

test("target digests bind inherited stage identity, origin and root health policy", async () => {
  const source = configuration();
  const baseline = await importConfig(source);
  const original = baseline.targets.find((target) => target.name === "web")!.configurationDigest;
  const changed = [
    { ...source, server: "https://new-forge.example" },
    { ...source, health: { url: "/ready", interval: 30, timeout: 5 } },
    { ...source, stages: [{ ...source.stages[0]!, url: "https://new-app.example" }] },
    { ...source, stages: [{ ...source.stages[0]!, node: "different-stage-node" }] },
    { ...source, stages: [{ ...source.stages[0]!, sortOrder: 30 }] },
  ];
  for (const config of changed) {
    const result = await importConfig(config);
    assert.notEqual(
      result.targets.find((target) => target.name === "web")!.configurationDigest,
      original,
    );
  }
});

test("malformed URL, escaped paths, raw secrets and unspecified stages fail explicitly", async () => {
  for (const bad of [
    { app: "example", server: "https://secret:password@forge.example", stages: [] },
    { app: "example", server: "http://forge.example", stages: [] },
    { app: "example", stages: [{ name: "production", targets: [] }] },
    ...["../outside", "/etc", "apps/../outside", "apps%2fprivate", "C:\\private"].map((appDir) => ({
      app: "example",
      stages: [
        {
          name: "production",
          targets: [{ name: "web", platform: "cloudflare-workers", config: { appDir } }],
        },
      ],
    })),
    {
      app: "example",
      stages: [
        {
          name: "production",
          targets: [
            { name: "web", platform: "cloudflare-workers", config: { apiToken: "do-not-import" } },
          ],
        },
      ],
    },
    {
      app: "example",
      stages: [
        {
          name: "production",
          targets: [{ name: "web", platform: "cloudflare-workers", config: { syncSecrets: true } }],
        },
      ],
    },
    {
      app: "example",
      stages: [
        {
          name: "production",
          targets: [
            {
              name: "web",
              platform: "cloudflare-workers",
              config: { environment: { TOKEN: "raw-secret" } },
            },
          ],
        },
      ],
    },
    {
      app: "example",
      stages: [
        {
          name: "production",
          targets: [
            {
              name: "web",
              platform: "cloudflare-workers",
              config: { routes: ["app.example/?token=raw-secret"] },
            },
          ],
        },
      ],
    },
  ])
    await assert.rejects(importConfig(bad), MigrationError);
});

test("duplicate names and two logical targets for one physical Worker are rejected", async () => {
  const duplicateTarget = configuration();
  duplicateTarget.stages[0]!.targets.push(duplicateTarget.stages[0]!.targets[0]!);
  await assert.rejects(importConfig(duplicateTarget), { code: "duplicate_target" });
  const duplicateStage = configuration();
  duplicateStage.stages.push(duplicateStage.stages[0]!);
  await assert.rejects(importConfig(duplicateStage), { code: "duplicate_stage" });
  const duplicatePhysical = configuration();
  duplicatePhysical.stages[0]!.targets.push({
    ...duplicatePhysical.stages[0]!.targets[0]!,
    name: "other-name",
  });
  await assert.rejects(importConfig(duplicatePhysical), { code: "duplicate_physical_target" });
});

test("rename or import never implies a cutover", async () => {
  const config = configuration();
  config.app = "runway";
  const plan = await importConfig(config);
  assert.ok(
    plan.targets.every(
      (target) => target.currentWriter === "forgegraph" && !target.executionEnabled,
    ),
  );
  const draft = await planOwnershipTransfer(await transferInput(), 100_000);
  assert.equal(draft.reviewReady, false);
  assert.equal(draft.canExecute, false);
  assert.equal(draft.currentWriter, "forgegraph");
  assert.ok(draft.blockers.some((message) => message.includes("revoke")));
});

test("a fully bound transfer is reviewable but cannot execute or mint authority", async () => {
  const input = await completeProofs(await transferInput());
  const plan = await planOwnershipTransfer(input, 100_000);
  assert.equal(plan.reviewReady, true);
  assert.equal(plan.readOnly, true);
  assert.equal(plan.canExecute, false);
  assert.equal(plan.currentWriter, "forgegraph");
  assert.equal(plan.proposedWriter, "runway");
  assert.ok(plan.requiredProofs.includes("rollback-compatibility"));
  assert.ok(
    plan.steps.findIndex((step) => step.includes("recovery rehearsal")) <
      plan.steps.findIndex((step) => step.startsWith("Freeze")),
  );
  assert.ok(
    plan.steps.findIndex((step) => step.startsWith("Revoke")) <
      plan.steps.findIndex((step) => step.startsWith("Enable")),
  );
  assert.match(plan.steps[0]!, /authoritative producers/u);
});

test("forward transfer requires an exact fresh recovery rehearsal before freeze", async () => {
  const now = 400_000;
  for (const scenario of ["missing", "stale", "future", "misbound", "same-time", "after-freeze"]) {
    const input = await transferInput();
    input.observation.observedAt = now;
    await completeProofs(input, now);
    const recovery = input.proofs.find((proof) => proof.kind === "rollback-compatibility")!;
    const freeze = input.proofs.find((proof) => proof.kind === "freeze")!;
    if (scenario === "missing") input.proofs = input.proofs.filter((proof) => proof !== recovery);
    if (scenario === "stale") recovery.observedAt = now - 300_001;
    if (scenario === "future") recovery.observedAt = now + 1;
    if (scenario === "misbound") recovery.subjectDigest = hash("c");
    if (scenario === "same-time") recovery.observedAt = freeze.observedAt;
    if (scenario === "after-freeze") recovery.observedAt = freeze.observedAt + 1;
    const plan = await planOwnershipTransfer(input, now);
    assert.equal(plan.reviewReady, false, scenario);
    assert.equal(plan.canExecute, false, scenario);
    assert.ok(
      plan.blockers.some((message) => message.includes("rollback-compatibility")),
      scenario,
    );
  }
});

test("stale observations, active work and unknown outcomes block ownership transfer", async () => {
  for (const patch of [
    { observedAt: 1 },
    { observedAt: 100_001 },
    { activeOperations: 1 },
    { unknownOutcomes: 1 },
    { configurationDigest: hash("c") },
    { writer: "runway" as const },
    { physicalTarget: "fleet:other:service:jobs" },
  ]) {
    const input = await completeProofs(await transferInput());
    Object.assign(input.observation, patch);
    assert.equal(
      (await planOwnershipTransfer(input, 100_000)).reviewReady,
      false,
      JSON.stringify(patch),
    );
  }
});

test("proofs bind the exact live revision and advancing epoch", async () => {
  const revision = await completeProofs(await transferInput());
  revision.observation.liveRevision = "c".repeat(40);
  assert.ok(
    (await planOwnershipTransfer(revision, 100_000)).blockers.some((message) =>
      message.includes("exact transfer inputs"),
    ),
  );
  const epoch = await completeProofs(await transferInput());
  epoch.nextEpoch = 7;
  assert.ok(
    (await planOwnershipTransfer(epoch, 100_000)).blockers.some((message) =>
      message.includes("advance"),
    ),
  );
  const missing = await completeProofs(await transferInput());
  missing.proofs = missing.proofs.filter((proof) => proof.kind !== "revoke");
  assert.equal((await planOwnershipTransfer(missing, 100_000)).reviewReady, false);
  const ordering = await completeProofs(await transferInput());
  ordering.proofs.find((proof) => proof.kind === "accept")!.observedAt = 99_000;
  assert.ok(
    (await planOwnershipTransfer(ordering, 100_000)).blockers.some((message) =>
      message.includes("acceptance order"),
    ),
  );
});

test("returning ownership has its own handshake and does not claim application rollback", async () => {
  const input = await transferInput();
  input.direction = "restore-forgegraph";
  input.observation.writer = "runway";
  await completeProofs(input);
  const plan = await planOwnershipTransfer(input, 100_000);
  assert.equal(plan.reviewReady, true);
  assert.equal(plan.currentWriter, "runway");
  assert.equal(plan.proposedWriter, "forgegraph");
  assert.ok(plan.requiredProofs.includes("rollback-compatibility"));
  assert.match(plan.steps.at(-1)!, /application rollback is a separate operation/u);
  assert.equal(plan.canExecute, false);
});
