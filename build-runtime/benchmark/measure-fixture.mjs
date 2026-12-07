import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  appendFile,
  copyFile,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { availableParallelism, arch, cpus, platform, release, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import {
  analyzeExperiment,
  BenchmarkInputError,
  canonical,
  policyDigest,
  seededRandom,
  sha256,
} from "./analysis.mjs";

const execFileAsync = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_FILES = [".bazelversion", "BUILD.bazel", "MODULE.bazel", "fixture.bzl"];
const EXPECTED_ARTIFACT = "flightdeck-bazel-fixture-v1\n";
const BAZEL_FLAGS = [
  "test",
  "//:fixture_test",
  "--compilation_mode=fastbuild",
  "--cache_test_results=no",
  "--jobs=1",
  "--local_test_jobs=1",
  "--spawn_strategy=standalone",
  "--test_strategy=standalone",
  "--lockfile_mode=off",
  "--remote_cache=",
  "--remote_executor=",
  "--disk_cache=",
  "--repository_cache=",
  "--test_output=errors",
  "--color=no",
  "--curses=no",
];
const STARTUP_FLAGS = ["--batch", "--nosystem_rc", "--nohome_rc", "--noworkspace_rc"];
const MAX_BEP_BYTES = 16 * 1024 * 1024;
const PROBE_ENV = { PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C.UTF-8", LC_ALL: "C.UTF-8" };

async function hashFile(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return `sha256:${hash.digest("hex")}`;
}
async function maybeRead(path) {
  try {
    return (await readFile(path, "utf8")).trim();
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "EACCES") return null;
    throw error;
  }
}
async function inspectBinary(path) {
  const absolute = await realpath(resolve(path));
  const handle = await open(absolute, "r");
  try {
    const bytes = Buffer.alloc(4);
    await handle.read(bytes, 0, 4, 0);
    if (!bytes.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])))
      throw new BenchmarkInputError(
        "Fixture measurement requires a direct Linux ELF Bazel binary, not a launcher or download wrapper",
      );
  } finally {
    await handle.close();
  }
  // --version is a launcher shortcut only when it is the first argument.
  const { stdout } = await execFileAsync(absolute, ["--version"], {
    timeout: 15_000,
    maxBuffer: 64 * 1024,
    env: PROBE_ENV,
  });
  const match = stdout.trim().match(/^bazel\s+(\S+)$/);
  if (!match) throw new BenchmarkInputError(`Unrecognized Bazel version output from ${absolute}`);
  return { path: absolute, version: match[1], digest: await hashFile(absolute) };
}
export async function inspectDependencyCache(directory) {
  const entries = [];
  let bytes = 0;
  async function visit(relative) {
    const children = await readdir(join(directory, relative), { withFileTypes: true });
    for (const child of children.sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      const path = join(relative, child.name);
      if (child.isSymbolicLink())
        throw new BenchmarkInputError("Dependency CAS must not contain symlinks");
      if (child.isDirectory()) await visit(path);
      else if (child.isFile()) {
        const size = (await stat(join(directory, path))).size;
        bytes += size;
        if (entries.length >= 5000 || bytes > 1024 * 1024 * 1024)
          throw new BenchmarkInputError("Dependency CAS exceeds fixture collector bounds");
        const digest = await hashFile(join(directory, path));
        const expected = path
          .replaceAll("\\", "/")
          .match(/^content_addressable\/sha256\/([a-f0-9]{64})\/(file|id-[a-f0-9]{64})$/);
        if (
          !expected ||
          (expected[2] === "file"
            ? digest !== `sha256:${expected[1]}`
            : size !== 0 || digest !== sha256(""))
        ) {
          throw new BenchmarkInputError(
            "Dependency cache payload or canonical-ID marker does not match its native identity",
          );
        }
        entries.push({ path, digest, size });
      }
    }
  }
  await visit("content_addressable");
  if (!entries.length) throw new BenchmarkInputError("Dependency CAS contains no verified blobs");
  const payloads = new Set(
    entries.filter((entry) => entry.path.endsWith("/file")).map((entry) => dirname(entry.path)),
  );
  for (const entry of entries)
    if (!payloads.has(dirname(entry.path)))
      throw new BenchmarkInputError("Canonical-ID marker has no verified payload");
  return { entries, bytes, digest: sha256(entries) };
}
function processGroupExists(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    if (error.code === "EPERM") return true;
    throw error;
  }
}
function signalGroup(pid, signal) {
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

/** Real local command observation. Group cleanup is not a container isolation attestation. */
async function runCommand({ executable, args, cwd, directory, timeoutMs }) {
  const [stdout, stderr] = await Promise.all([
    open(join(directory, "stdout.log"), "wx", 0o600),
    open(join(directory, "stderr.log"), "wx", 0o600),
  ]);
  const startedAt = new Date().toISOString(),
    start = performance.now();
  let child,
    timeout,
    escalation,
    interrupted = false,
    timedOut = false,
    spawnError = null;
  const stop = () => {
    signalGroup(child?.pid, "SIGTERM");
    if (!escalation) escalation = setTimeout(() => signalGroup(child?.pid, "SIGKILL"), 2000);
  };
  const cancel = () => {
    interrupted = true;
    stop();
  };
  try {
    const result = await new Promise((done) => {
      child = spawn(executable, args, {
        cwd,
        detached: true,
        stdio: ["ignore", stdout.fd, stderr.fd],
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          HOME: join(directory, "home"),
          TMPDIR: join(directory, "tmp"),
          LANG: "C.UTF-8",
          LC_ALL: "C.UTF-8",
        },
      });
      child.once("error", (error) => {
        spawnError = error.message;
      });
      child.once("close", (exitCode, signal) => done({ exitCode, signal }));
      process.once("SIGINT", cancel);
      process.once("SIGTERM", cancel);
      timeout = setTimeout(() => {
        timedOut = true;
        stop();
      }, timeoutMs);
    });
    const endedAt = new Date().toISOString(),
      latencyMs = performance.now() - start;
    let cleanupConfirmed = !child.pid || !processGroupExists(child.pid);
    if (!cleanupConfirmed) {
      signalGroup(child.pid, "SIGKILL");
      for (let i = 0; i < 10 && !cleanupConfirmed; i++) {
        await new Promise((done) => setTimeout(done, 100));
        cleanupConfirmed = !processGroupExists(child.pid);
      }
    }
    return {
      ...result,
      startedAt,
      endedAt,
      latencyMs,
      timedOut,
      interrupted,
      spawnError,
      cleanupConfirmed,
      cleanupScope: "initial-process-group",
    };
  } finally {
    clearTimeout(timeout);
    clearTimeout(escalation);
    process.removeListener("SIGINT", cancel);
    process.removeListener("SIGTERM", cancel);
    await Promise.all([stdout.close(), stderr.close()]);
  }
}

async function inspectEvidence(directory, workspace) {
  const evidence = [];
  for (const file of ["stdout.log", "stderr.log", "bep.jsonl", "profile.json.gz"]) {
    try {
      evidence.push({ ref: file, digest: await hashFile(join(directory, file)) });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  let bep = {
    parseable: false,
    finished: false,
    successful: false,
    testPassed: false,
    cachedTestObserved: false,
    reason: null,
  };
  try {
    const path = join(directory, "bep.jsonl");
    if ((await stat(path)).size > MAX_BEP_BYTES)
      throw new BenchmarkInputError("BEP exceeds bounded fixture reader capacity");
    const content = (await readFile(path, "utf8")).trim();
    const events = content ? content.split(/\r?\n/).map((line) => JSON.parse(line)) : [];
    const finish = events.find((event) => event.finished)?.finished;
    const tests = events.filter((event) => event.testSummary).map((event) => event.testSummary);
    bep = {
      parseable: events.length > 0,
      finished: Boolean(finish),
      successful:
        finish?.overallSuccess === true &&
        (finish?.exitCode?.code === 0 || finish?.exitCode?.name === "SUCCESS"),
      testPassed: tests.length === 1 && tests[0].overallStatus === "PASSED",
      cachedTestObserved: events.some(
        (event) =>
          event.testResult?.cachedLocally || event.testResult?.executionInfo?.cachedRemotely,
      ),
      reason: null,
    };
  } catch (error) {
    bep.reason = error.message;
  }
  let artifactDigest = null,
    artifactMatches = false;
  try {
    const path = join(workspace, "bazel-bin", "artifact.txt");
    const bytes = await readFile(path);
    artifactDigest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
    artifactMatches = bytes.equals(Buffer.from(EXPECTED_ARTIFACT));
    await writeFile(join(directory, "artifact.txt"), bytes, { flag: "wx", mode: 0o600 });
    evidence.push({ ref: "artifact.txt", digest: artifactDigest });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return { evidence, bep, artifactDigest, artifactMatches };
}

export async function measureFixture({
  baselineBazel,
  candidateBazel,
  outputDirectory,
  pairs = 2,
  blocks = 1,
  timeoutMs = 120000,
  dependencyCache,
  moduleLockfile,
}) {
  if (platform() !== "linux")
    throw new BenchmarkInputError(
      "The fixture collector currently qualifies only Linux process-group observation",
    );
  if (!Number.isSafeInteger(pairs) || pairs < 1 || pairs > 1000)
    throw new BenchmarkInputError("pairs must be 1..1000");
  if (!Number.isSafeInteger(blocks) || blocks < 1 || blocks > pairs)
    throw new BenchmarkInputError("blocks must be 1..pairs");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 3_600_000)
    throw new BenchmarkInputError("timeout-ms must be 1000..3600000");
  const binaries = {
    baseline: await inspectBinary(baselineBazel),
    candidate: await inspectBinary(candidateBazel),
  };
  if (binaries.baseline.version !== "9.3.3")
    throw new BenchmarkInputError("The fixture's upstream baseline must be Bazel9.3.3");
  if (Boolean(dependencyCache) !== Boolean(moduleLockfile))
    throw new BenchmarkInputError("Supply dependency-cache and module-lockfile together");
  const dependencies = dependencyCache
    ? {
        directory: await realpath(resolve(dependencyCache)),
        lockfile: await realpath(resolve(moduleLockfile)),
      }
    : null;
  if (dependencies) {
    dependencies.manifest = await inspectDependencyCache(dependencies.directory);
    if ((await stat(dependencies.lockfile)).size > 2 * 1024 * 1024)
      throw new BenchmarkInputError("Module lockfile exceeds fixture collector bounds");
    JSON.parse(await readFile(dependencies.lockfile, "utf8"));
    dependencies.lockfileDigest = await hashFile(dependencies.lockfile);
  }
  const output = resolve(outputDirectory);
  // Creating a new directory is deliberate: an old sample set must never be silently replaced.
  await mkdir(output, { mode: 0o700 });
  const preparation = [];
  const prepared = new Set();
  const bootstrapWorkspace = join(output, "bootstrap");
  await mkdir(bootstrapWorkspace);
  for (const binary of Object.values(binaries)) {
    binary.outputUserRoot = join(output, "bazel-install", binary.digest.slice(7));
    if (prepared.has(binary.digest)) continue;
    const start = performance.now();
    const result = await execFileAsync(
      binary.path,
      [...STARTUP_FLAGS, `--output_user_root=${binary.outputUserRoot}`, "version"],
      { cwd: bootstrapWorkspace, timeout: 60_000, maxBuffer: 1024 * 1024, env: PROBE_ENV },
    );
    preparation.push({
      binaryDigest: binary.digest,
      elapsedMs: performance.now() - start,
      stdout: result.stdout,
      stderr: result.stderr,
    });
    prepared.add(binary.digest);
  }
  await writeFile(
    join(output, "preparation.json"),
    `${JSON.stringify({ scope: "unmeasured-install-preparation", preparation }, null, 2)}\n`,
    { flag: "wx", mode: 0o600 },
  );
  const manifest = [];
  for (const file of FIXTURE_FILES)
    manifest.push({ path: file, digest: await hashFile(join(HERE, "fixture", file)) });
  if (dependencies)
    manifest.push({ path: "MODULE.bazel.lock", digest: dependencies.lockfileDigest });
  if (dependencies)
    await writeFile(
      join(output, "dependency-manifest.json"),
      `${JSON.stringify(dependencies.manifest, null, 2)}\n`,
      { flag: "wx", mode: 0o600 },
    );
  const observer = [];
  for (const file of ["analysis.mjs", "measure-fixture.mjs"])
    observer.push({ path: file, digest: await hashFile(join(HERE, file)) });
  const shell = await realpath("/bin/sh");
  const environment = {
    platform: platform(),
    architecture: arch(),
    kernel: release(),
    cpuModels: [...new Set(cpus().map((c) => c.model))].sort(),
    availableParallelism: availableParallelism(),
    hostMemoryBytes: totalmem(),
    cgroupCpuMax: await maybeRead("/sys/fs/cgroup/cpu.max"),
    cgroupMemoryMax: await maybeRead("/sys/fs/cgroup/memory.max"),
    cgroupCpuSet: await maybeRead("/sys/fs/cgroup/cpuset.cpus.effective"),
    nodeVersion: process.version,
  };
  const seed = randomBytes(4).readUInt32LE() || 1,
    random = seededRandom(seed);
  const buildFlags = dependencies
    ? BAZEL_FLAGS.filter(
        (flag) => !flag.startsWith("--lockfile_mode=") && !flag.startsWith("--repository_cache="),
      ).concat([
        "--lockfile_mode=error",
        "--repository_cache=<pinned-cache>",
        "--repo_contents_cache=",
        "--repository_disable_download",
      ])
    : BAZEL_FLAGS;
  const implementationDigest = sha256(observer),
    configurationDigest = sha256({ STARTUP_FLAGS, buildFlags });
  const fingerprint = {
    sourceDigest: sha256(manifest),
    targetsDigest: sha256(["//:fixture_test"]),
    toolchainDigest: sha256({
      shell,
      shellDigest: await hashFile(shell),
      dependencyManifestDigest: dependencies?.manifest.digest ?? null,
      scope: "observed-host-shell; Bazel embedded tools belong to the engine treatment",
    }),
    resourceDigest: sha256(environment),
    platform: `${platform()}-${arch()}`,
    cacheState: dependencies
      ? "prepared-install-tree; pinned-dependency-CAS; isolated-output-base; host-cache-uncontrolled"
      : "prepared-install-tree; isolated-bazel-output-base; host-and-network-caches-uncontrolled",
    measurementScope: "local-bazel-command",
    testPolicyDigest: sha256({
      cacheTestResults: "no",
      expected: "PASSED",
      requiredSummaryCount: 1,
    }),
    loadProfileDigest: sha256({
      execution: "sequential-pairs",
      jobs: 1,
      ambientLoad: "uncontrolled",
    }),
    timeoutMs,
    correctnessContractDigest: sha256({
      expectedArtifact: EXPECTED_ARTIFACT,
      bep: "one passed uncached fixture test and successful build finish",
      fixtureDigest: sha256(manifest),
    }),
  };
  const policy = {
    schemaVersion: 1,
    experimentId: `fixture-${randomBytes(12).toString("hex")}`,
    createdAt: new Date().toISOString(),
    purpose: binaries.baseline.digest === binaries.candidate.digest ? "sanity" : "comparison",
    design: {
      independentBlocksQualified: false,
      measurementScopeQualified: true,
      correctnessOracleQualified: true,
    },
    baseline: {
      kind: "upstream",
      label: "pinned-upstream",
      engineVersion: binaries.baseline.version,
      binaryDigest: binaries.baseline.digest,
      configurationDigest,
      implementationDigest,
    },
    candidate: {
      kind: "candidate",
      label: "candidate",
      engineVersion: binaries.candidate.version,
      binaryDigest: binaries.candidate.digest,
      configurationDigest,
      implementationDigest,
    },
    statistics: {
      confidence: 0.95,
      bootstrapIterations: 2000,
      minimumPairs: 100,
      minimumBlocks: 20,
      minimumTailObservations: 5,
      seed,
    },
    primary: {
      cohortId: "fixture-isolated-state",
      metric: "latencyMs",
      quantile: 0.95,
      minimumImprovement: 0.2,
    },
    cohorts: [
      { id: "fixture-isolated-state", fingerprint, expectedOutcome: "succeeded", guardrails: [] },
    ],
    pairs: Array.from({ length: pairs }, (_, i) => ({
      id: `pair-${String(i + 1).padStart(4, "0")}`,
      cohortId: "fixture-isolated-state",
      // These are declared collection batches, not independently qualified hardware/time blocks.
      blockId: `block-${Math.floor((i * blocks) / pairs) + 1}`,
      order: random() < 0.5 ? ["baseline", "candidate"] : ["candidate", "baseline"],
    })),
    collection: {
      observer,
      sourceManifest: manifest,
      environment,
      upstreamIdentityVerification:
        "direct binary digest and reported version; verify release checksum independently",
      independentBlocksQualified: false,
      representativeWorkload: false,
      dependencyManifestDigest: dependencies?.manifest.digest ?? null,
      omissions: [
        "Remote admission, source transport, artifact registry and Verify are not exercised",
        "Costs and transfer bytes are unmeasured",
        "Host page caches and ambient load are uncontrolled",
        dependencies
          ? "Repository downloads are disabled, but this local process has no enforced network isolation; no hermetic release qualification is claimed"
          : "Bazel built-in dependency resolution is not a qualified offline/hermetic release recipe",
      ],
    },
  };
  await writeFile(join(output, "policy.json"), `${JSON.stringify(policy, null, 2)}\n`, {
    flag: "wx",
    mode: 0o600,
  });
  await writeFile(join(output, "runs.jsonl"), "", { flag: "wx", mode: 0o600 });
  const pin = policyDigest(policy),
    runs = [];
  let stop = false;
  for (const pair of policy.pairs) {
    if (stop) break;
    for (const variant of pair.order) {
      const runId = `${pair.id}-${variant}`,
        directory = join(output, runId),
        workspace = join(directory, "workspace");
      await mkdir(directory, { mode: 0o700 });
      await Promise.all([
        mkdir(workspace),
        mkdir(join(directory, "home")),
        mkdir(join(directory, "tmp")),
      ]);
      for (const file of FIXTURE_FILES)
        await copyFile(join(HERE, "fixture", file), join(workspace, file));
      if (dependencies) await copyFile(dependencies.lockfile, join(workspace, "MODULE.bazel.lock"));
      const args = [
        ...STARTUP_FLAGS,
        `--output_user_root=${binaries[variant].outputUserRoot}`,
        `--output_base=${join(directory, "bazel-output-base")}`,
        ...buildFlags.map((flag) =>
          flag === "--repository_cache=<pinned-cache>"
            ? `--repository_cache=${dependencies.directory}`
            : flag,
        ),
        `--build_event_json_file=${join(directory, "bep.jsonl")}`,
        `--profile=${join(directory, "profile.json.gz")}`,
      ];
      await writeFile(
        join(directory, "intent.json"),
        `${JSON.stringify(
          {
            schemaVersion: 1,
            runId,
            policyDigest: pin,
            binary: binaries[variant],
            args,
            cwd: workspace,
            scope: fingerprint.measurementScope,
          },
          null,
          2,
        )}\n`,
        { flag: "wx", mode: 0o600 },
      );
      // Confirm pinned binary and source files again immediately before measuring.
      if ((await hashFile(binaries[variant].path)) !== binaries[variant].digest)
        throw new BenchmarkInputError("Bazel binary changed after experiment planning");
      for (const item of manifest)
        if ((await hashFile(join(workspace, item.path))) !== item.digest)
          throw new BenchmarkInputError("Fixture changed after experiment planning");
      const processResult = await runCommand({
        executable: binaries[variant].path,
        args,
        cwd: workspace,
        directory,
        timeoutMs,
      });
      const observed = await inspectEvidence(directory, workspace);
      let sourceUnchanged = true;
      for (const item of manifest)
        if ((await hashFile(join(workspace, item.path))) !== item.digest) sourceUnchanged = false;
      const evidenceComplete =
        observed.bep.parseable &&
        observed.bep.finished &&
        observed.bep.successful &&
        observed.bep.testPassed &&
        !observed.bep.cachedTestObserved;
      const correctnessPassed =
        processResult.exitCode === 0 &&
        observed.artifactMatches &&
        sourceUnchanged &&
        evidenceComplete;
      const status = processResult.interrupted
        ? "cancelled"
        : processResult.timedOut
          ? "timed_out"
          : processResult.spawnError
            ? "infra_error"
            : processResult.exitCode === 0
              ? "succeeded"
              : processResult.exitCode === 3
                ? "test_failed"
                : "build_failed";
      const correctness = correctnessPassed
        ? "passed"
        : processResult.exitCode === 0 && evidenceComplete
          ? "failed"
          : "not_evaluated";
      const receipt = {
        schemaVersion: 1,
        runId,
        scope: "local-bazel-command",
        process: processResult,
        bep: observed.bep,
        artifactDigest: observed.artifactDigest,
        artifactMatches: observed.artifactMatches,
        sourceUnchanged,
        limitations: policy.collection.omissions,
      };
      const receiptText = `${JSON.stringify(receipt, null, 2)}\n`;
      await writeFile(join(directory, "receipt.json"), receiptText, { flag: "wx", mode: 0o600 });
      const run = {
        schemaVersion: 1,
        runId,
        experimentId: policy.experimentId,
        cohortId: pair.cohortId,
        pairId: pair.id,
        blockId: pair.blockId,
        variant,
        policyDigest: pin,
        treatment: policy[variant],
        fingerprint,
        startedAt: processResult.startedAt,
        endedAt: processResult.endedAt,
        provenance: {
          kind: "observed",
          producer: "flightdeck-local-fixture-collector-v1",
          receiptRef: `${runId}/receipt.json`,
          evidence: [
            ...observed.evidence.map((e) => ({ ...e, ref: `${runId}/${e.ref}` })),
            { ref: `${runId}/receipt.json`, digest: sha256(receiptText) },
          ],
        },
        outcome: {
          status,
          correctness,
          evidenceComplete,
          cleanupConfirmed: processResult.cleanupConfirmed,
          artifactDigest: observed.artifactDigest,
        },
        metrics: {
          latencyMs: processResult.latencyMs,
          costUsd: null,
          transferredBytes: null,
          stagesMs: { bazelCommand: processResult.latencyMs },
        },
      };
      runs.push(run);
      await appendFile(join(output, "runs.jsonl"), `${canonical(run)}\n`);
      if (processResult.cleanupConfirmed)
        await rm(join(directory, "bazel-output-base"), { recursive: true, force: true });
      if (processResult.interrupted || !processResult.cleanupConfirmed) {
        stop = true;
        break;
      }
    }
  }
  if (
    dependencies &&
    (await inspectDependencyCache(dependencies.directory)).digest !== dependencies.manifest.digest
  )
    throw new BenchmarkInputError(
      "Dependency cache changed during the experiment; retained observations are not a qualified comparison",
    );
  const report = analyzeExperiment({ policy, runs });
  await writeFile(join(output, "report.json"), `${JSON.stringify(report, null, 2)}\n`, {
    flag: "wx",
    mode: 0o600,
  });
  return report;
}
