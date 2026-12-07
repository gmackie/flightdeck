import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { sha256 } from "../../src/core.mjs";
import { inspectBep } from "../evidence.mjs";
import { materializeSnapshot } from "../materialize.mjs";
import { linuxProcesses } from "../processes.mjs";
import { buildArguments, cleanEnvironment } from "../protocol.mjs";
import { RunnerSupervisor } from "../supervisor.mjs";
import {
  createFixtureRunner,
  identity,
  provider,
  snapshot,
  submission,
  waitUntil,
  writableTree,
} from "./fixtures.mjs";

test("materialization verifies exact Git/SHA bytes, safe paths, and executable modes", async () => {
  const base = await mkdtemp(path.join(tmpdir(), "flightdeck-source-test-"));
  try {
    const record = await snapshot({
      "nested/hello.txt": "exact\n",
      "run.sh": { content: "#!/bin/sh\nexit 0\n", mode: "100755" },
    });
    const admitted = await submission(record),
      destination = path.join(base, "workspace");
    await materializeSnapshot(record, admitted, destination);
    assert.equal(await readFile(path.join(destination, "nested/hello.txt"), "utf8"), "exact\n");
    assert.equal((await stat(path.join(destination, "run.sh"))).mode & 0o777, 0o555);
    assert.equal((await stat(path.join(destination, "nested/hello.txt"))).mode & 0o777, 0o444);
    await assert.rejects(materializeSnapshot(record, admitted, destination), {
      code: "WORKSPACE_EXISTS",
    });
  } finally {
    await writableTree(base);
    await rm(base, { recursive: true, force: true });
  }
});

test("corrupted and traversal snapshots cannot publish a workspace", async () => {
  const base = await mkdtemp(path.join(tmpdir(), "flightdeck-source-invalid-"));
  try {
    const record = await snapshot(),
      admitted = await submission(record);
    const corrupt = structuredClone(record);
    corrupt.files[0].content += "tampered";
    await assert.rejects(materializeSnapshot(corrupt, admitted, path.join(base, "corrupt")), {
      code: "SOURCE_CORRUPT",
    });
    const traversal = structuredClone(record);
    traversal.files[0].path = "../escape";
    await assert.rejects(materializeSnapshot(traversal, admitted, path.join(base, "traversal")), {
      code: "INVALID_SOURCE_PATH",
    });
    await assert.rejects(access(path.join(base, "corrupt")), { code: "ENOENT" });
    await assert.rejects(access(path.join(base, "escape")), { code: "ENOENT" });
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("the command ignores repository RC files, disables cached tests, and isolates environment", async () => {
  const record = await snapshot(),
    admitted = await submission(record, { command: "test" });
  const paths = {
    outputBase: "/work/output",
    outputUserRoot: "/work/user",
    bep: "/work/bep",
    home: "/work/home",
    tmp: "/work/tmp",
  };
  const args = buildArguments(admitted.spec, paths);
  assert.ok(args.includes("--batch"));
  assert.ok(args.includes("--ignore_all_rc_files"));
  assert.ok(args.includes("--cache_test_results=no"));
  assert.deepEqual(args.slice(-2), ["--", "//:fixture"]);
  process.env.FLIGHTDECK_FIXTURE_SECRET = "must-not-reach-build";
  try {
    assert.equal(cleanEnvironment(paths).FLIGHTDECK_FIXTURE_SECRET, undefined);
  } finally {
    delete process.env.FLIGHTDECK_FIXTURE_SECRET;
  }
});

test("BEP completeness requires all promised events and a matching observed exit", () => {
  const start = {
    id: { started: {} },
    started: { uuid: "fixture" },
    children: [{ buildFinished: {} }, { progress: { opaqueCount: 1 } }],
  };
  const finish = { id: { buildFinished: {} }, finished: { exitCode: {} }, lastMessage: true };
  assert.equal(
    inspectBep(Buffer.from([start, finish].map(JSON.stringify).join("\n")), 0).complete,
    false,
  );
  const valid = { ...start, children: [{ buildFinished: {} }] };
  assert.equal(
    inspectBep(Buffer.from([valid, finish].map(JSON.stringify).join("\n")), 0).complete,
    true,
  );
  assert.equal(
    inspectBep(Buffer.from([valid, finish].map(JSON.stringify).join("\n")), 7).complete,
    false,
  );
});

test("actual fixture subprocess deduplicates, retains evidence, and never labels itself Bazel", async () => {
  const fixture = await createFixtureRunner();
  try {
    const record = await snapshot(),
      admitted = await submission(record),
      reference = provider();
    process.env.FLIGHTDECK_FIXTURE_SECRET = "must-not-reach-child";
    const first = await fixture.runner.submit(admitted, record, reference);
    const second = await fixture.runner.submit(admitted, record, reference);
    assert.equal(first.providerReference, second.providerReference);
    await waitUntil(() => fixture.runner.record.status === "succeeded");
    const result = await fixture.runner.readback(admitted.lease.id, identity(admitted));
    assert.equal(result.exitCode, 0);
    assert.equal(result.processStopped, true);
    assert.equal(result.engine, "subprocess-fixture");
    const exported = await fixture.runner.export(admitted.lease.id, identity(admitted));
    assert.equal(exported.evidenceComplete, true);
    const stdout = Buffer.from(
      exported.files.find((f) => f.path === "evidence/stdout.log").contentBase64,
      "base64",
    ).toString();
    assert.equal(stdout.includes("must-not-reach-child"), false);
    assert.ok(exported.files.some((f) => f.kind === "artifact"));
    const changed = structuredClone(admitted);
    changed.spec.options.keepGoing = false;
    changed.specDigest = await sha256(changed.spec);
    await assert.rejects(fixture.runner.submit(changed, record, reference), {
      code: "IDEMPOTENCY_CONFLICT",
    });
  } finally {
    delete process.env.FLIGHTDECK_FIXTURE_SECRET;
    await fixture.dispose();
  }
});

test("exit zero without BEP is an incomplete unknown outcome", async () => {
  const fixture = await createFixtureRunner("missing-bep");
  try {
    const record = await snapshot(),
      admitted = await submission(record);
    await fixture.runner.submit(admitted, record, provider());
    await fixture.runner.runPromise;
    const result = await fixture.runner.readback(admitted.lease.id, identity(admitted));
    assert.equal(result.status, "unknown");
    assert.equal(result.exitCode, 0);
    assert.equal(result.bepComplete, false);
    assert.equal(result.processStopped, true);
  } finally {
    await fixture.dispose();
  }
});

test("actual nonzero process exit is retained as failure", async () => {
  const fixture = await createFixtureRunner("failed");
  try {
    const record = await snapshot(),
      admitted = await submission(record);
    await fixture.runner.submit(admitted, record, provider());
    await fixture.runner.runPromise;
    const result = await fixture.runner.readback(admitted.lease.id, identity(admitted));
    assert.equal(result.status, "failed");
    assert.equal(result.exitCode, 7);
    assert.equal(result.processStopped, true);
  } finally {
    await fixture.dispose();
  }
});

test("cancel-before-submit tombstone survives supervisor reconstruction", async () => {
  const fixture = await createFixtureRunner();
  try {
    const record = await snapshot(),
      admitted = await submission(record);
    const result = await fixture.runner.cancel(admitted.lease.id, {
      ...identity(admitted),
      revocationFence: 2,
    });
    assert.equal(result.providerReference, null);
    assert.equal(result.safeToRetry, true);
    await fixture.runner.close();
    const restored = new RunnerSupervisor(fixture.options);
    await restored.ready;
    try {
      await assert.rejects(restored.submit(admitted, record, provider()), {
        code: "LEASE_REVOKED",
      });
    } finally {
      await restored.close();
    }
  } finally {
    await fixture.dispose();
  }
});

test("cancellation kills an actual process group including its SIGTERM-ignoring child", async () => {
  const fixture = await createFixtureRunner("hold");
  try {
    const record = await snapshot(),
      admitted = await submission(record);
    await fixture.runner.submit(admitted, record, provider());
    await waitUntil(async () => {
      if (!fixture.runner.paths) return false;
      try {
        return Number(
          await readFile(path.join(fixture.runner.paths.outputBase, "child.pid"), "utf8"),
        );
      } catch {
        return false;
      }
    });
    const group = fixture.runner.child.pid;
    assert.ok((await linuxProcesses({ processGroup: group })).length >= 2);
    const cleanup = await fixture.runner.cancel(admitted.lease.id, {
      ...identity(admitted),
      revocationFence: 2,
    });
    assert.equal(cleanup.processStopped, true);
    assert.equal(cleanup.safeToRetry, true);
    assert.equal((await linuxProcesses({ processGroup: group })).length, 0);
    await fixture.runner.runPromise;
    assert.equal(
      (await fixture.runner.readback(admitted.lease.id, identity(admitted))).status,
      "unknown",
    );
  } finally {
    await fixture.dispose();
  }
});

test("the independent lease watchdog stops real work without another poll", async () => {
  const fixture = await createFixtureRunner("hold");
  try {
    const record = await snapshot(),
      admitted = await submission(record, { leaseMs: 800 });
    await fixture.runner.submit(admitted, record, provider());
    await waitUntil(() => fixture.runner.record.revoked && fixture.runner.record.processStopped);
    await fixture.runner.runPromise;
    assert.equal(fixture.runner.record.reason, "lease-or-execution-deadline");
    const old = fixture.runner.record.expiresAt;
    await fixture.runner.readback(admitted.lease.id, identity(admitted));
    assert.equal(fixture.runner.record.expiresAt, old);
    await assert.rejects(
      fixture.runner.submit(
        { ...admitted, lease: { ...admitted.lease, expiresAt: Date.now() + 30_000 } },
        record,
        provider(),
      ),
      { code: "LEASE_REVOKED" },
    );
  } finally {
    await fixture.dispose();
  }
});
