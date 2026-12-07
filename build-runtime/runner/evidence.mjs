import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { canonical, requireRunner, RUNNER_LIMITS } from "./protocol.mjs";

const hash = (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
export async function readRegularBounded(
  filename,
  root,
  maxBytes = RUNNER_LIMITS.maxOutputFileBytes,
) {
  const absolute = path.resolve(filename),
    base = path.resolve(root);
  requireRunner(
    absolute.startsWith(base + path.sep),
    "UNSAFE_ARTIFACT",
    "Evidence is outside the allowed output root.",
  );
  let current = base;
  const components = path.relative(base, absolute).split(path.sep);
  for (const component of components) {
    current = path.join(current, component);
    const stat = await lstat(current);
    requireRunner(
      !stat.isSymbolicLink(),
      "UNSAFE_ARTIFACT",
      "Evidence paths may not traverse symlinks.",
    );
  }
  requireRunner(
    (await realpath(absolute)) === absolute,
    "UNSAFE_ARTIFACT",
    "Evidence path identity changed.",
  );
  const fd = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await fd.stat();
    requireRunner(
      before.isFile() && before.nlink === 1 && before.size <= maxBytes,
      "ARTIFACT_LIMIT",
      "Evidence must be a bounded regular file without hard links.",
      413,
    );
    const bytes = await fd.readFile();
    const after = await fd.stat();
    requireRunner(
      bytes.length === before.size &&
        before.size === after.size &&
        before.mtimeMs === after.mtimeMs &&
        before.ctimeMs === after.ctimeMs,
      "ARTIFACT_CHANGED",
      "Evidence changed during collection.",
      409,
    );
    return bytes;
  } finally {
    await fd.close();
  }
}

export function inspectBep(bytes, actualExitCode) {
  const result = {
    complete: false,
    reason: "missing-bep",
    events: [],
    outputUris: [],
    testResults: [],
  };
  if (!bytes?.length || bytes.length > RUNNER_LIMITS.maxOutputFileBytes) return result;
  try {
    const lines = new TextDecoder("utf-8", { fatal: true })
      .decode(bytes)
      .split("\n")
      .filter((line) => line.trim());
    requireRunner(
      lines.length > 0 && lines.length <= RUNNER_LIMITS.maxBepEvents,
      "BEP_LIMIT",
      "BEP event count exceeds its bound.",
    );
    const posted = new Set(),
      promised = new Set();
    let finishedCode = null,
      started = false,
      last = false;
    for (let i = 0; i < lines.length; i++) {
      const event = JSON.parse(lines[i]);
      requireRunner(
        event.id && typeof event.id === "object" && !Array.isArray(event.id),
        "INVALID_BEP",
        "BEP event identity is missing.",
      );
      const key = canonical(event.id);
      requireRunner(
        !posted.has(key) && (i === 0 || promised.has(key)),
        "INVALID_BEP",
        "Duplicate or unannounced BEP event.",
      );
      requireRunner(!last, "INVALID_BEP", "BEP contains events after the final marker.");
      if (i === 0) started = !!event.started && !!event.id.started;
      posted.add(key);
      for (const child of event.children ?? []) promised.add(canonical(child));
      if (event.finished?.exitCode) finishedCode = event.finished.exitCode.code ?? 0;
      if (event.lastMessage === true) last = true;
      if (event.namedSetOfFiles)
        for (const file of event.namedSetOfFiles.files ?? []) {
          if (typeof file.uri === "string")
            result.outputUris.push({ uri: file.uri, kind: "artifact" });
          else if (file.contents !== undefined) result.unsupportedInlineOutput = true;
        }
      if (event.testResult) {
        result.testResults.push({
          id: event.id,
          status: event.testResult.status,
          cachedLocally: event.testResult.cachedLocally === true,
          cachedRemotely: event.testResult.executionInfo?.cachedRemotely === true,
        });
        for (const file of event.testResult.testActionOutput ?? [])
          if (typeof file.uri === "string")
            result.outputUris.push({
              uri: file.uri,
              kind: file.name === "test.xml" ? "junit" : "log",
            });
      }
      result.events.push(event);
    }
    result.complete =
      started &&
      last &&
      finishedCode === actualExitCode &&
      [...promised].every((key) => posted.has(key));
    result.reason = result.complete ? null : "bep-graph-or-exit-incomplete";
  } catch {
    result.reason = "invalid-bep";
    result.complete = false;
  }
  return result;
}

export async function collectEvidence({ paths, submission, observation, command, engine, logs }) {
  const files = [],
    used = new Set();
  let totalBytes = 0;
  const add = (logicalPath, bytes, kind) => {
    if (used.has(logicalPath)) return;
    requireRunner(
      files.length < RUNNER_LIMITS.maxOutputFiles &&
        bytes.length <= RUNNER_LIMITS.maxOutputFileBytes &&
        totalBytes + bytes.length <= RUNNER_LIMITS.maxOutputBytes,
      "ARTIFACT_LIMIT",
      "Output/evidence exceeds the bounded publication profile.",
      413,
    );
    used.add(logicalPath);
    totalBytes += bytes.length;
    files.push({
      path: logicalPath,
      kind,
      digest: hash(bytes),
      size: bytes.length,
      contentBase64: bytes.toString("base64"),
    });
  };
  let bep;
  try {
    bep = await readRegularBounded(paths.bep, paths.root);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    bep = Buffer.alloc(0);
  }
  const inspected = inspectBep(bep, observation.exitCode);
  const collectors = [
    {
      id: "bep",
      required: true,
      status: inspected.complete ? "complete" : "incomplete",
      reason: inspected.reason,
    },
  ];
  if (bep.length) add("evidence/build-events.jsonl", bep, "bep");
  for (const channel of ["stdout", "stderr"]) {
    const bytes = await readRegularBounded(paths[channel], paths.root, RUNNER_LIMITS.maxLogBytes);
    add(`evidence/${channel}.log`, bytes, "log");
  }
  requireRunner(
    !inspected.unsupportedInlineOutput,
    "UNSUPPORTED_ARTIFACT",
    "Inline BEP outputs require a qualified collector.",
  );
  const localUris = new Map();
  for (const output of inspected.outputUris) {
    const url = new URL(output.uri);
    requireRunner(
      url.protocol === "file:" && !url.host,
      "UNSUPPORTED_ARTIFACT",
      "The initial runner only collects local file outputs.",
    );
    const filename = fileURLToPath(url);
    requireRunner(
      filename.startsWith(paths.outputBase + path.sep),
      "UNSAFE_ARTIFACT",
      "BEP output is outside the immutable job output base.",
    );
    localUris.set(filename, output.kind);
  }
  for (const [filename, kind] of localUris) {
    const bytes = await readRegularBounded(filename, paths.outputBase);
    add(
      `outputs/${path.relative(paths.outputBase, filename).split(path.sep).join("/")}`,
      bytes,
      kind,
    );
  }
  if (submission.spec.plugins.some((plugin) => plugin.id === "profile")) {
    try {
      const bytes = await readRegularBounded(paths.profile, paths.root);
      add("evidence/profile.json.gz", bytes, "profile");
      collectors.push({ id: "profile", required: false, status: "complete" });
    } catch (error) {
      collectors.push({
        id: "profile",
        required: false,
        status: "incomplete",
        reason: error.code ?? "profile-unavailable",
      });
    }
  }
  if (submission.spec.plugins.some((plugin) => plugin.id === "junit")) {
    const count = files.filter((file) => file.kind === "junit").length;
    collectors.push({
      id: "junit",
      required: false,
      status: count > 0 ? "complete" : inspected.testResults.length ? "missing" : "not_applicable",
      files: count,
    });
  }
  collectors.push({
    id: "artifact-manifest",
    required: true,
    status: "collected-awaiting-registration",
  });
  const metadata = {
    schemaVersion: 1,
    engine,
    workspaceId: submission.workspaceId,
    buildId: submission.buildId,
    attemptId: submission.attemptId,
    specDigest: submission.specDigest,
    sourceManifestDigest: submission.spec.source.manifestDigest,
    recipeDigest: submission.spec.recipeDigest,
    providerReference: observation.providerReference,
    leaseId: submission.lease.id,
    fence: submission.lease.fence,
    command,
    exitCode: observation.exitCode,
    signal: observation.signal ?? null,
    startedAt: observation.startedAt ?? null,
    finishedAt: observation.finishedAt,
    processStopped: observation.processStopped,
    bepComplete: inspected.complete,
    bepReason: inspected.reason,
    testCachePolicy: "disabled",
    cachedTestObserved: inspected.testResults.some((t) => t.cachedLocally || t.cachedRemotely),
    testResults: inspected.testResults,
    collectors,
    logs,
  };
  add("evidence/execution.json", Buffer.from(canonical(metadata)), "command");
  return {
    files,
    totalBytes,
    bepComplete: inspected.complete,
    evidenceComplete: inspected.complete && !metadata.cachedTestObserved,
    reason: metadata.cachedTestObserved ? "unexpected-cached-test" : inspected.reason,
    metadata,
  };
}
