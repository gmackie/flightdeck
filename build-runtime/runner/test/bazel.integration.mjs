/* Opt-in real Bazel execution. This does not qualify Cloudflare Containers or UID isolation. */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { sha256 } from "../../src/core.mjs";
import { RunnerSupervisor } from "../supervisor.mjs";
import {
  h,
  identity,
  provider,
  snapshot,
  submission,
  waitUntil,
  writableTree,
} from "./fixtures.mjs";

test("real pinned Bazel executes verified Source plus a separately pinned toolchain lock", {
  timeout: 180_000,
}, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "flightdeck-real-runner-"));
  const sourceRoot =
    process.env.FLIGHTDECK_BAZEL_FIXTURE ?? "/tmp/flightdeck-bazel-dependency-prefetch/workspace";
  const toolchainRoot =
    process.env.FLIGHTDECK_BAZEL_TOOLCHAIN ?? "/tmp/flightdeck-runner-dependencies";
  const policy = {
    schemaVersion: 1,
    repositoryCacheDigest:
      "sha256:d0e1612b16385ebcf3e3b16cca82a11e47d5080d0bcba669246ee661d9b31b3f",
    moduleDigest: "sha256:e1656124824bdd7d59c7bda1fb35681e1ed835a68e092218e21e5afbd0d92b96",
    moduleLockDigest: "sha256:dda0020b3e780ad7acf5db8d6d88a151911b0ef61d7d5200a80029341bc2cbba",
  };
  const supervisor = new RunnerSupervisor({
    workspaceId: "ws_fixture",
    stateDir: path.join(root, "state"),
    workRoot: path.join(root, "work"),
    executable:
      process.env.FLIGHTDECK_BAZEL_BINARY ?? "/tmp/flightdeck-bazel-bin/bazel-9.3.3-linux-x86_64",
    binaryDigest: "sha256:24f30faa845410547a4fdeaa8d083e2eb9e95438b996ca76a0102ff8ef171334",
    bazelVersion: "9.3.3",
    imageDigest: h("1"),
    recipeDigests: [h("2")],
    localQualification: true,
    maxProcesses: 4096,
    jobs: 1,
    heapMb: 512,
    toolchainRoot,
    toolchainPolicy: policy,
    tickMs: 250,
  });
  let renew;
  try {
    await supervisor.ready;
    const contents = {};
    for (const filename of ["MODULE.bazel", "BUILD.bazel", "fixture.bzl"])
      contents[filename] = await readFile(path.join(sourceRoot, filename), "utf8");
    const record = await snapshot(contents),
      admitted = await submission(record, {
        command: "test",
        leaseMs: 60_000,
        plugins: [
          { id: "bep", version: "1" },
          { id: "profile", version: "1" },
          { id: "junit", version: "1" },
          { id: "artifact-manifest", version: "1" },
        ],
      });
    admitted.spec.targets = ["//..."];
    admitted.spec.limits.timeoutSeconds = 120;
    admitted.specDigest = await sha256(admitted.spec);
    await supervisor.submit(admitted, record, provider());
    renew = setInterval(() => {
      supervisor
        .poll(admitted.lease.id, { ...identity(admitted), expiresAt: Date.now() + 60_000 })
        .catch(() => {});
    }, 2000);
    await waitUntil(
      () => supervisor.record.processStopped && supervisor.record.finishedAt,
      150_000,
    );
    await supervisor.runPromise;
    const observed = await supervisor.readback(admitted.lease.id, identity(admitted));
    const evidence = supervisor.record.exportReady
      ? await supervisor.export(admitted.lease.id, identity(admitted))
      : null;
    const reportRoot =
      process.env.FLIGHTDECK_RUNNER_REPORT ?? "/tmp/flightdeck-runner-qualification";
    await mkdir(reportRoot, { recursive: true });
    const report = {
      kind: "real-local-bazel-supervisor-qualification",
      nativeContainerQualified: false,
      uidIsolationQualified: false,
      networkIsolationQualified: false,
      engine: "bazel",
      version: "9.3.3",
      binaryDigest: supervisor.options.binaryDigest,
      source: record.source,
      sourceFiles: record.files.map((f) => ({ path: f.path, digest: f.digest })),
      toolchainPolicy: policy,
      observed,
      evidence: evidence?.metadata ?? null,
      outputs: evidence?.files.map(({ contentBase64: _contentBase64, ...file }) => file) ?? [],
    };
    await writeFile(path.join(reportRoot, "report.json"), JSON.stringify(report, null, 2) + "\n");
    await writeFile(
      path.join(reportRoot, `${observed.providerReference.replace(":", "-")}.json`),
      JSON.stringify(report, null, 2) + "\n",
    );
    if (evidence)
      for (const file of evidence.files) {
        const target = path.join(reportRoot, file.path);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, Buffer.from(file.contentBase64, "base64"));
      }
    if (observed.status !== "succeeded") {
      const stderr = await readFile(supervisor.paths.stderr, "utf8").catch(() => "");
      assert.fail(`Real Bazel outcome ${JSON.stringify(observed)}\n${stderr.slice(-5000)}`);
    }
    assert.equal(observed.engine, "bazel");
    assert.equal(observed.exitCode, 0);
    assert.equal(observed.bepComplete, true);
    assert.equal(evidence.metadata.engine.toolchainOverlay.kind, "declared-toolchain-overlay");
    assert.equal(evidence.metadata.engine.toolchainOverlay.sourceManifestUnchanged, true);
    assert.equal(
      record.files.some((f) => f.path === "MODULE.bazel.lock"),
      false,
    );
    assert.ok(
      evidence.metadata.testResults.some(
        (result) => result.status === "PASSED" && !result.cachedLocally && !result.cachedRemotely,
      ),
    );
    assert.ok(
      evidence.files.some(
        (file) =>
          file.digest === "sha256:da62b587eccd3ad71a0854fbceec677ecf484cc6848953f9d77db84ace1cd10c",
      ),
    );
  } finally {
    clearInterval(renew);
    await supervisor.close();
    await writableTree(root);
    await rm(root, { recursive: true, force: true });
  }
});
