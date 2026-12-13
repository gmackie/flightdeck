#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
// Captures existing Node contract tests once and normalizes locally. This
// process never requests OIDC credentials or uploads evidence to Verify.
import { appendFile, lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const COLLECTOR_SHA256 = "c988e65c09bd1edb7bd4ad89d8044d7d86d9a7729aca345fdb5cb4705d207bf5";
export const COLLECTOR_URL =
  "https://verify-core.gmac.workers.dev/downloads/verify-ci-0.3.1-c988e65c09bd1edb.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const TEST_TIMEOUT_MS = 300000;
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

async function collectorAt(path) {
  const info = await lstat(path);
  assert(
    info.isFile() && !info.isSymbolicLink() && info.size <= 2 * 1024 * 1024,
    "Collector must be a bounded regular pinned file.",
  );
  const bytes = await readFile(path);
  assert(
    createHash("sha256").update(bytes).digest("hex") === COLLECTOR_SHA256,
    "Collector SHA-256 does not match the pinned release.",
  );
  return import(pathToFileURL(path).href);
}
async function contractFiles() {
  const files = [];
  for (const directory of ["build-runtime/test", "build-runtime/runner/test", "worker/tests"]) {
    const entries = await readdir(join(root, directory), { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.name.endsWith(".test.mjs")) continue;
      assert(
        entry.isFile() && !entry.isSymbolicLink(),
        "Contract test inputs must be regular files.",
      );
      files.push(`${directory}/${entry.name}`);
    }
  }
  assert(
    files.length > 0 && files.length <= 128,
    "Contract test file inventory is empty or exceeds its bound.",
  );
  return files.sort();
}
async function runTests(files, reportPath, env) {
  const args = [
    "--test",
    "--test-concurrency=2",
    "--test-reporter=spec",
    "--test-reporter-destination=stdout",
    "--test-reporter=junit",
    `--test-reporter-destination=${reportPath}`,
    ...files,
  ];
  const childEnv = { ...env };
  for (const key of [
    "VERIFY_TOKEN",
    "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
    "ACTIONS_ID_TOKEN_REQUEST_URL",
  ])
    delete childEnv[key];
  const startedAt = new Date().toISOString(),
    start = performance.now();
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: childEnv,
      shell: false,
      stdio: "inherit",
      detached: process.platform !== "win32",
    });
    let timedOut = false,
      interrupted = null,
      escalation;
    const kill = (signal) => {
      try {
        if (process.platform !== "win32" && child.pid) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    };
    const stop = (signal) => {
      interrupted = signal;
      kill(signal);
      escalation ??= setTimeout(() => kill("SIGKILL"), 5000);
      escalation.unref();
    };
    const onInt = () => stop("SIGINT"),
      onTerm = () => stop("SIGTERM");
    process.on("SIGINT", onInt);
    process.on("SIGTERM", onTerm);
    const timer = setTimeout(() => {
      timedOut = true;
      stop("SIGTERM");
    }, TEST_TIMEOUT_MS);
    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(escalation);
      process.removeListener("SIGINT", onInt);
      process.removeListener("SIGTERM", onTerm);
    };
    child.once("error", (error) => {
      cleanup();
      reject(error);
    });
    child.once("exit", (code, signal) => {
      if (interrupted || timedOut) kill("SIGKILL");
      cleanup();
      done({
        command: [process.execPath, ...args],
        startedAt,
        finishedAt: new Date().toISOString(),
        testSeconds: Math.max(0, (performance.now() - start) / 1000),
        testExitCode: timedOut ? 124 : (code ?? (signal === "SIGINT" ? 130 : 143)),
        status: timedOut
          ? "timed_out"
          : interrupted || signal
            ? "cancelled"
            : code === 0
              ? "passed"
              : "failed",
        complete: !timedOut && !interrupted && !signal,
      });
    });
  });
}
export async function capture({ collectorPath, outputDirectory, localRevision } = {}) {
  assert(
    collectorPath && outputDirectory,
    "Use --collector FILE --output DIRECTORY [--local-revision local-advisory:IDENTITY].",
  );
  const github = process.env.GITHUB_ACTIONS === "true";
  assert(
    !github || process.versions.node === "24.22.3",
    "GitHub capture must use its pinned Node 24.22.3 distribution.",
  );
  assert(
    !github || !localRevision,
    "GitHub capture must use its actual clean checked-out source identity.",
  );
  assert(
    github || (typeof localRevision === "string" && localRevision.startsWith("local-advisory:")),
    "Local capture requires an explicit local-advisory revision and cannot impersonate GitHub CI.",
  );
  const collector = await collectorAt(resolve(collectorPath));
  const config = collector.validateConfig(
    JSON.parse(await readFile(new URL("./config.json", import.meta.url), "utf8")),
  );
  if (!github) {
    config.cohort = {
      ...config.cohort,
      runnerClass: `local-advisory-${process.platform}-${process.arch}`,
      matrix: `local-node-${process.versions.node}`,
      reporterVersion: `node-${process.versions.node}-junit/verify-ci-0.3.1`,
    };
  }
  const identity = collector.providerIdentity(config, {
    cwd: root,
    env: process.env,
    ...(localRevision ? { revision: localRevision } : {}),
  });
  if (github)
    assert(
      identity.sourceRevision === process.env.GITHUB_SHA,
      "Checked-out source differs from the GitHub event SHA.",
    );
  const output = resolve(outputDirectory);
  await mkdir(output, { recursive: true, mode: 0o700 });
  const reportPath = join(output, "tests.junit.xml"),
    normalizedPath = join(output, "report.json");
  for (const path of [reportPath, normalizedPath, join(output, "capture.json")]) {
    try {
      await lstat(path);
      throw new Error("Capture output already exists; use a fresh directory for each attempt.");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  const files = await contractFiles();
  const verificationStart = process.env.VERIFY_STARTED_AT;
  const verificationEpoch = verificationStart ? Date.parse(verificationStart) : Date.now();
  assert(
    Number.isFinite(verificationEpoch) &&
      verificationEpoch <= Date.now() &&
      Date.now() - verificationEpoch < 600000,
    "Verification start must be a recent actual timestamp within the configured verification budget.",
  );
  const execution = await runTests(files, reportPath, process.env);
  const verifySeconds = Math.max(0, (Date.now() - verificationEpoch) / 1000);
  const captureRecord = {
    schemaVersion: 1,
    kind: "test-health-observation",
    accepted: false,
    executionAttestation: false,
    collectorSha256: COLLECTOR_SHA256,
    sourceRevision: identity.sourceRevision,
    runId: identity.runId,
    testFiles: files,
    ...execution,
    verifySeconds,
    collection: "pending",
  };
  let exitCode = execution.testExitCode;
  try {
    const observation = await collector.collectObservation(
      config,
      {
        report: reportPath,
        identity,
        status: execution.status,
        complete: execution.complete,
        testSeconds: execution.testSeconds,
        verifySeconds,
      },
      { cwd: root, env: process.env },
    );
    await writeFile(normalizedPath, JSON.stringify(observation, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    captureRecord.collection = "collected-locally";
    captureRecord.inventory = observation.inventory;
    if (process.env.GITHUB_OUTPUT)
      await appendFile(process.env.GITHUB_OUTPUT, "report_created=true\n");
  } catch (error) {
    captureRecord.collection = "failed";
    captureRecord.collectionError = error.message;
    console.error(`Verify capture: ${error.message}; no accepted or healthy report is inferred.`);
    if (exitCode === 0) exitCode = 2;
  }
  await writeFile(join(output, "capture.json"), JSON.stringify(captureRecord, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  return { exitCode, capture: captureRecord };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2),
      options = {};
    for (let i = 0; i < args.length; i += 2) {
      assert(
        ["--collector", "--output", "--local-revision"].includes(args[i]) &&
          args[i + 1] &&
          !Object.hasOwn(options, args[i]),
        "Invalid capture arguments.",
      );
      options[args[i]] = args[i + 1];
    }
    process.exitCode = (
      await capture({
        collectorPath: options["--collector"],
        outputDirectory: options["--output"],
        localRevision: options["--local-revision"],
      })
    ).exitCode;
  } catch (error) {
    console.error(`Verify capture: ${error.message}`);
    process.exitCode = 2;
  }
}
