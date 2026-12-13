import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  gitObjectIdentity,
  gitTreeIdentity,
  hashSource,
  publicFile,
  snapshotHandle,
} from "../../adapters/source/snapshot.mjs";
import { sha256 } from "../../src/core.mjs";
import { fileDigest, RunnerSupervisor } from "../supervisor.mjs";

export const h = (digit) => `sha256:${digit.repeat(64)}`;
export async function snapshot(
  contents = {
    "BUILD.bazel": "# a source fixture, not the process fixture implementation\n",
    "hello.txt": "verified bytes\n",
  },
) {
  const files = [];
  for (const [filename, value] of Object.entries(contents)) {
    const content = typeof value === "string" ? value : value.content;
    files.push({
      path: filename,
      mode: value.mode ?? "100644",
      ...(await gitObjectIdentity("blob", new TextEncoder().encode(content))),
      content,
    });
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifest = files.map(publicFile),
    treeOid = await gitTreeIdentity(manifest);
  const body = `tree ${treeOid}\nauthor Runner Fixture <runner@example.invalid> 0 +0000\ncommitter Runner Fixture <runner@example.invalid> 0 +0000\n\nLocal test fixture\n`;
  const identity = await gitObjectIdentity("commit", new TextEncoder().encode(body));
  const source = {
    repositoryId: "repo_fixture",
    revision: identity.oid,
    treeOid,
    manifestDigest: await hashSource(manifest),
    complete: true,
    fileCount: files.length,
    totalBytes: files.reduce((n, f) => n + f.size, 0),
  };
  return {
    schemaVersion: 1,
    workspaceId: "ws_fixture",
    sourceAuthority: "local-runner-test-fixture",
    source,
    files,
    commit: { ...identity, type: "commit", bodyBase64: Buffer.from(body).toString("base64") },
    provenance: { kind: "test-fixture", qualifiedSourceProvider: false },
  };
}
export async function submission(
  record,
  { leaseMs = 30_000, command = "build", plugins = [] } = {},
) {
  const spec = {
    schemaVersion: 1,
    source: record.source,
    command,
    targets: ["//:fixture"],
    profileId: "balanced",
    bazelVersion: "9.3.3",
    toolchainImageDigest: h("1"),
    recipeDigest: h("2"),
    configurationDigest: h("3"),
    plugins,
    options: { compilationMode: "fastbuild", remoteDownloadOutputs: "toplevel", keepGoing: true },
    limits: { timeoutSeconds: 30, maxAttempts: 2 },
  };
  return {
    workspaceId: record.workspaceId,
    buildId: "build_fixture",
    attemptId: "attempt_1",
    specDigest: await sha256(spec),
    spec,
    snapshotHandle: await snapshotHandle(record),
    lease: { id: "lease_fixture", fence: 1, expiresAt: Date.now() + leaseMs },
  };
}
export const identity = (body) => ({
  workspaceId: body.workspaceId,
  attemptId: body.attemptId,
  fence: body.lease.fence,
});
export const provider = () => `runner-job:${randomUUID()}`;
export async function waitUntil(predicate, timeoutMs = 5000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const result = await predicate();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Timed out waiting for an observed runner state");
}
export async function writableTree(directory) {
  await chmod(directory, 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true }))
    if (entry.isDirectory()) await writableTree(path.join(directory, entry.name));
}
export async function createFixtureRunner(mode = "complete", extra = {}) {
  const root = await mkdtemp(path.join(tmpdir(), "flightdeck-runner-fixture-"));
  const options = {
    stateDir: path.join(root, "state"),
    workRoot: path.join(root, "work"),
    workspaceId: "ws_fixture",
    executable: process.execPath,
    binaryDigest: await fileDigest(process.execPath),
    bazelVersion: "9.3.3",
    imageDigest: h("1"),
    recipeDigests: [h("2")],
    fixture: true,
    engineKind: "subprocess-fixture",
    tickMs: 50,
    killGraceMs: 80,
    maxProcesses: 4096,
    argumentFactory: (_spec, paths) => [
      fileURLToPath(new URL("./fixture-child.mjs", import.meta.url)),
      mode,
      JSON.stringify(paths),
    ],
    ...extra,
  };
  const runner = new RunnerSupervisor(options);
  await runner.ready;
  return {
    runner,
    options,
    root,
    async dispose() {
      await runner.close();
      await writableTree(root);
      await rm(root, { recursive: true, force: true });
    },
  };
}
