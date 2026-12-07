import { createReadStream, createWriteStream } from "node:fs";
import { chmod, chown, mkdir, open, readFile, rename, stat } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { finished } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";
import { materializeSnapshot } from "./materialize.mjs";
import { applyToolchainOverlay, verifyToolchainPolicy } from "./toolchain.mjs";
import { collectEvidence } from "./evidence.mjs";
import { linuxProcesses, stopProcesses } from "./processes.mjs";
import {
  assertBinding,
  buildArguments,
  canonical,
  cleanEnvironment,
  integer,
  publicObservation,
  requireRunner,
  RUNNER_LIMITS,
  submissionDigest,
  validateIdentity,
  validateLeaseExpiry,
  validateSubmission,
} from "./protocol.mjs";

const execFileAsync = promisify(execFile);
export async function fileDigest(filename) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(filename)) hash.update(bytes);
  return `sha256:${hash.digest("hex")}`;
}
async function atomicJson(filename, value) {
  const temporary = `${filename}.${randomUUID()}.tmp`;
  const fd = await open(temporary, "wx", 0o600);
  try {
    await fd.writeFile(canonical(value));
    await fd.sync();
  } finally {
    await fd.close();
  }
  await rename(temporary, filename);
  const directory = await open(path.dirname(filename), "r");
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

/** One trusted supervisor, one isolated invocation. Local fixture hooks never exist in the HTTP input. */
export class RunnerSupervisor {
  constructor(options) {
    requireRunner(
      process.platform === "linux",
      "UNSUPPORTED_RUNNER",
      "The process supervisor requires Linux.",
      503,
    );
    this.options = {
      tickMs: 100,
      killGraceMs: 400,
      buildUid: 65532,
      buildGid: 65532,
      jobs: 2,
      heapMb: 2048,
      maxProcesses: 256,
      maxProcessFileBytes: 256 * 1024 * 1024,
      maxJobDiskBytes: 2 * 1024 * 1024 * 1024,
      engineKind: "bazel",
      ...options,
    };
    for (const key of [
      "stateDir",
      "workRoot",
      "executable",
      "binaryDigest",
      "bazelVersion",
      "imageDigest",
      "workspaceId",
    ])
      requireRunner(
        typeof this.options[key] === "string" && this.options[key],
        "RUNNER_CONFIG",
        `Missing runner ${key}.`,
        503,
      );
    requireRunner(
      /^sha256:[a-f0-9]{64}$/.test(this.options.binaryDigest) &&
        /^sha256:[a-f0-9]{64}$/.test(this.options.imageDigest),
      "RUNNER_CONFIG",
      "Binary and image identities must be pinned digests.",
      503,
    );
    requireRunner(
      Array.isArray(this.options.recipeDigests) && this.options.recipeDigests.length > 0,
      "RUNNER_CONFIG",
      "An immutable recipe allowlist is required.",
      503,
    );
    this.localTest = this.options.fixture === true || this.options.localQualification === true;
    requireRunner(
      this.localTest || (process.getuid() === 0 && this.options.buildUid >= 10000),
      "RUNNER_ISOLATION",
      "Production requires a root supervisor and a separate reserved nonroot build UID.",
      503,
    );
    requireRunner(
      this.options.fixture === true ||
        (!this.options.argumentFactory && this.options.engineKind === "bazel"),
      "RUNNER_CONFIG",
      "Only the pinned Bazel command builder is available in production.",
      503,
    );
    this.serial = Promise.resolve();
    this.record = null;
    this.child = null;
    this.runPromise = null;
    this.exportData = null;
    this.closed = false;
    this.stopPromise = null;
    this.logPumps = [];
    this.ready = this.initialize();
  }
  async initialize() {
    await mkdir(this.options.stateDir, { recursive: true, mode: 0o700 });
    await chmod(this.options.stateDir, 0o700);
    await mkdir(this.options.workRoot, { recursive: true, mode: 0o755 });
    this.stateFile = path.join(this.options.stateDir, "job.json");
    requireRunner(
      (await fileDigest(this.options.executable)) === this.options.binaryDigest,
      "ENGINE_DIGEST_MISMATCH",
      "Installed executable bytes do not match the admitted binary distribution.",
      503,
    );
    if (!this.options.fixture) {
      const result = await execFileAsync(this.options.executable, ["--version"], {
        env: { PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8", HOME: this.options.workRoot },
        timeout: 5000,
        maxBuffer: 4096,
      });
      requireRunner(
        result.stdout.trim() === `bazel ${this.options.bazelVersion}`,
        "ENGINE_VERSION_MISMATCH",
        "Installed Bazel version does not match the pinned distribution.",
        503,
      );
    }
    this.toolchain = await verifyToolchainPolicy(
      this.options.toolchainPolicy,
      this.options.toolchainRoot,
    );
    if (this.toolchain) this.options.repositoryCache = this.toolchain.repositoryCache;
    try {
      this.record = JSON.parse(await readFile(this.stateFile, "utf8"));
      requireRunner(
        this.record.schemaVersion === 1 && this.record.workspaceId === this.options.workspaceId,
        "RUNNER_STATE_MISMATCH",
        "Persisted runner state belongs to another configuration.",
        503,
      );
      // A new supervisor cannot reconstruct a reliable exit code from an orphaned PID.
      if (
        this.record.processStopped !== true ||
        ["preparing", "running"].includes(this.record.status)
      ) {
        this.record.status = "unknown";
        this.record.reason = "supervisor-restarted";
        this.record.revoked = true;
        this.record.processStopped = this.localTest
          ? false
          : await stopProcesses({ uid: this.options.buildUid });
        await atomicJson(this.stateFile, this.record);
        requireRunner(
          this.localTest || this.record.processStopped === true,
          "CLEANUP_UNCONFIRMED",
          "Orphaned build processes could not be stopped during supervisor recovery.",
          503,
        );
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    this.timer = setInterval(() => {
      this.watchdog().catch(() => {});
    }, this.options.tickMs);
    this.timer.unref();
  }
  async lock(fn) {
    const previous = this.serial;
    let release;
    this.serial = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }
  async persist() {
    await atomicJson(this.stateFile, this.record);
  }
  active() {
    requireRunner(
      !this.closed &&
        this.record &&
        !this.record.revoked &&
        Date.now() < this.record.expiresAt &&
        Date.now() < this.record.deadline,
      "LEASE_EXPIRED",
      "Execution authority has expired or been revoked.",
      409,
    );
  }
  async submit(submission, snapshot, providerReference) {
    await this.ready;
    // Existing records are compared before expiry validation so an old lost-ack retry can read back, never relaunch.
    const inputDigest = await submissionDigest(submission);
    let launch = false;
    const result = await this.lock(async () => {
      if (this.record) {
        assertBinding(
          this.record,
          {
            workspaceId: submission.workspaceId,
            attemptId: submission.attemptId,
            fence: submission.lease.fence,
          },
          submission.lease.id,
        );
        requireRunner(
          !this.record.revoked,
          "LEASE_REVOKED",
          "This runner lease has a durable revocation tombstone.",
          409,
        );
        requireRunner(
          this.record.inputDigest === inputDigest,
          "IDEMPOTENCY_CONFLICT",
          "Runner lease was submitted with different immutable inputs.",
          409,
        );
        return publicObservation(this.record);
      }
      await validateSubmission(submission);
      requireRunner(
        submission.workspaceId === this.options.workspaceId,
        "WORKSPACE_MISMATCH",
        "Runner workspace does not match.",
        403,
      );
      requireRunner(
        submission.spec.bazelVersion === this.options.bazelVersion &&
          submission.spec.toolchainImageDigest === this.options.imageDigest &&
          this.options.recipeDigests.includes(submission.spec.recipeDigest),
        "RECIPE_MISMATCH",
        "Runner image, Bazel, or recipe is not qualified for this invocation.",
        409,
      );
      requireRunner(
        typeof providerReference === "string" &&
          /^runner-job:[a-f0-9-]{36}$/.test(providerReference),
        "INVALID_PROVIDER_REFERENCE",
        "A registered runner job ID is required.",
      );
      const now = Date.now();
      this.record = {
        schemaVersion: 1,
        workspaceId: submission.workspaceId,
        leaseId: submission.lease.id,
        attemptId: submission.attemptId,
        fence: submission.lease.fence,
        inputDigest,
        providerReference,
        expiresAt: submission.lease.expiresAt,
        deadline: now + submission.spec.limits.timeoutSeconds * 1000,
        status: "preparing",
        revoked: false,
        processStopped: false,
        engine: this.options.fixture ? "subprocess-fixture" : "bazel",
        admittedAt: now,
        submission,
      };
      await this.persist();
      launch = true;
      return publicObservation(this.record);
    });
    if (launch)
      this.runPromise = this.run(submission, snapshot).catch(async (error) => {
        const stopped = await this.stopJobProcesses();
        await this.lock(async () => {
          this.record.status = "unknown";
          if (!this.record.revoked)
            this.record.reason = error.code ?? "runner-infrastructure-error";
          this.record.processStopped = stopped;
          await this.persist();
        });
      });
    return result;
  }
  async preparePaths(submission) {
    const key = createHash("sha256").update(submission.lease.id).digest("hex");
    const root = path.join(this.options.workRoot, key);
    await mkdir(root, { mode: 0o755 });
    const paths = {
      root,
      workspace: path.join(root, "workspace"),
      outputBase: path.join(root, "output"),
      outputUserRoot: path.join(root, "output-user"),
      home: path.join(root, "home"),
      tmp: path.join(root, "tmp"),
      generated: path.join(root, "generated-evidence"),
      control: path.join(root, "control"),
    };
    for (const directory of [
      paths.outputBase,
      paths.outputUserRoot,
      paths.home,
      paths.tmp,
      paths.generated,
      paths.control,
    ]) {
      await mkdir(directory, { mode: 0o700 });
      if (!this.localTest && directory !== paths.control)
        await chown(directory, this.options.buildUid, this.options.buildGid);
    }
    paths.bep = path.join(paths.generated, "events.jsonl");
    paths.profile = path.join(paths.generated, "profile.json.gz");
    paths.stdout = path.join(paths.control, "stdout.log");
    paths.stderr = path.join(paths.control, "stderr.log");
    return paths;
  }
  async pumpLog(readable, filename, counts) {
    const output = createWriteStream(filename, { flags: "wx", mode: 0o600 });
    output.on("error", () => {});
    try {
      for await (const chunk of readable) {
        counts.totalBytes += chunk.length;
        const accepted = chunk.subarray(
          0,
          Math.max(0, RUNNER_LIMITS.maxLogBytes - counts.retainedBytes),
        );
        counts.retainedBytes += accepted.length;
        if (accepted.length && !output.write(accepted))
          await new Promise((resolve, reject) => {
            output.once("drain", resolve);
            output.once("error", reject);
          });
      }
    } finally {
      output.end();
      await finished(output);
    }
    counts.truncated = counts.totalBytes > counts.retainedBytes;
  }
  async run(submission, snapshot) {
    this.paths = await this.preparePaths(submission);
    await materializeSnapshot(snapshot, submission, this.paths.workspace, {
      assertActive: () => this.active(),
    });
    this.toolchainOverlay = await applyToolchainOverlay(
      this.toolchain,
      snapshot,
      this.paths.workspace,
    );
    const command = this.options.argumentFactory
      ? this.options.argumentFactory(submission.spec, this.paths)
      : buildArguments(submission.spec, this.paths, this.options);
    const wrapper = this.localTest ? "/usr/bin/prlimit" : "/usr/bin/setpriv";
    const privilegeArgs = this.localTest
      ? []
      : [
          `--reuid=${this.options.buildUid}`,
          `--regid=${this.options.buildGid}`,
          "--clear-groups",
          "--no-new-privs",
          "--bounding-set=-all",
          "--inh-caps=-all",
          "--ambient-caps=-all",
          "/usr/bin/prlimit",
        ];
    const args = [
      ...privilegeArgs,
      `--cpu=${submission.spec.limits.timeoutSeconds * this.options.jobs + 5}`,
      "--nofile=512",
      `--nproc=${integer(this.options.maxProcesses, "maxProcesses", 16, 4096)}`,
      // Bazel's self-extracted server/JDK exceed export limits. Internal files have a separate bounded allowance.
      `--fsize=${integer(this.options.maxProcessFileBytes, "maxProcessFileBytes", 128 * 1024 * 1024, 512 * 1024 * 1024)}`,
      "--",
      this.options.executable,
      ...command,
    ];
    const logs = {
      stdout: { totalBytes: 0, retainedBytes: 0 },
      stderr: { totalBytes: 0, retainedBytes: 0 },
    };
    let exited;
    await this.lock(async () => {
      this.active();
      this.record.launchIntent = true;
      await this.persist();
      this.active();
      this.child = spawn(wrapper, args, {
        cwd: this.paths.workspace,
        env: cleanEnvironment(this.paths),
        detached: true,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
      exited = new Promise((resolve) => {
        this.child.once("error", (error) =>
          resolve({ code: null, signal: null, error, at: Date.now() }),
        );
        this.child.once("exit", (code, signal) =>
          resolve({ code, signal, error: null, at: Date.now() }),
        );
      });
      this.logPumps = [
        this.pumpLog(this.child.stdout, this.paths.stdout, logs.stdout),
        this.pumpLog(this.child.stderr, this.paths.stderr, logs.stderr),
      ];
      // Retain rejection handlers immediately; cleanup awaits and reports any incomplete log stream.
      for (const promise of this.logPumps) promise.catch(() => {});
      this.record.pid = this.child.pid ?? null;
      this.record.status = "running";
      this.record.startedAt = Date.now();
      await this.persist();
    });
    const exit = await exited;
    await this.lock(async () => {
      this.record.status = "unknown";
      this.record.finishedAt = exit.at;
      this.record.exitCode = Number.isInteger(exit.code) ? exit.code : null;
      this.record.signal = exit.signal;
      await this.persist();
    });
    const cleanup = await this.stopJobProcesses();
    let logComplete = true;
    try {
      await Promise.race([
        Promise.all(this.logPumps),
        sleep(2500).then(() => {
          throw new Error("log stream unresolved");
        }),
      ]);
    } catch {
      logComplete = false;
    }
    await this.lock(async () => {
      this.record.exitCode = Number.isInteger(exit.code) ? exit.code : null;
      this.record.signal = exit.signal;
      this.record.finishedAt = exit.at;
      this.record.processStopped = cleanup;
      this.record.status = "unknown";
      if (!this.record.revoked)
        this.record.reason = exit.error
          ? "process-launch-unconfirmed"
          : !cleanup
            ? "cleanup-unconfirmed"
            : !logComplete
              ? "log-stream-incomplete"
              : null;
      await this.persist();
    });
    if (!cleanup || !logComplete || !Number.isInteger(exit.code)) return;
    const engine = {
      kind: this.options.fixture ? "subprocess-fixture" : "bazel",
      version: this.options.bazelVersion,
      binaryDigest: this.options.binaryDigest,
      imageDigest: this.options.imageDigest,
      toolchainPolicy: this.toolchain?.policy ?? null,
      toolchainOverlay: this.toolchainOverlay ?? null,
      network: this.localTest ? "local-test-not-qualified" : "disabled-by-container-policy",
      processIsolation: this.localTest
        ? "local-process-group-test-only"
        : "reserved-nonroot-uid-one-container",
    };
    try {
      this.exportData = await collectEvidence({
        paths: this.paths,
        submission,
        observation: this.record,
        command,
        engine,
        logs,
      });
      await atomicJson(path.join(this.options.stateDir, "export.json"), this.exportData);
      await this.lock(async () => {
        this.record.bepComplete = this.exportData.bepComplete;
        this.record.evidenceComplete = this.exportData.evidenceComplete;
        this.record.exportReady = true;
        this.record.evidenceStatus = this.exportData.evidenceComplete ? "complete" : "incomplete";
        if (!this.record.revoked) {
          this.record.status =
            exit.code !== 0 ? "failed" : this.exportData.evidenceComplete ? "succeeded" : "unknown";
          this.record.reason = this.exportData.reason;
        }
        await this.persist();
      });
    } catch (error) {
      await this.lock(async () => {
        this.record.bepComplete = false;
        this.record.exportReady = false;
        this.record.evidenceStatus = "incomplete";
        if (!this.record.revoked)
          this.record.reason = error.code ?? "evidence-collection-incomplete";
        this.record.status = !this.record.revoked && exit.code !== 0 ? "failed" : "unknown";
        await this.persist();
      });
    }
  }
  async stopJobProcesses() {
    if (this.stopPromise) return this.stopPromise;
    this.stopPromise = stopProcesses({
      processGroup: this.child?.pid,
      ...(this.localTest ? {} : { uid: this.options.buildUid }),
      graceMs: this.options.killGraceMs,
    })
      .catch(() => false)
      .finally(() => {
        this.stopPromise = null;
      });
    return this.stopPromise;
  }
  async watchdog() {
    await this.ready;
    const r = this.record;
    if (!r || r.revoked || !["preparing", "running"].includes(r.status)) return;
    if (Date.now() >= r.expiresAt || Date.now() >= r.deadline) {
      await this.revoke("lease-or-execution-deadline");
      return;
    }
    if (this.paths && !this.diskCheckPending) {
      this.diskCheckPending = true;
      try {
        // GNU du is bounded by the invocation deadline and never runs a caller-selected command.
        const { stdout } = await execFileAsync(
          "/usr/bin/du",
          ["-s", "-B1", "--", this.paths.root],
          { timeout: 1000, maxBuffer: 4096 },
        );
        if (Number(stdout.split(/\s+/)[0]) > this.options.maxJobDiskBytes)
          await this.revoke("job-disk-budget");
      } catch {
        /* The hard Container disk limit remains in force; inability to measure does not extend leases. */
      } finally {
        this.diskCheckPending = false;
      }
    }
  }
  async readback(leaseId, body) {
    await this.ready;
    requireRunner(this.record, "RUNNER_UNKNOWN", "No provider record is available.", 404);
    assertBinding(this.record, body, leaseId);
    return publicObservation(this.record);
  }
  async poll(leaseId, body) {
    await this.ready;
    await this.lock(async () => {
      assertBinding(this.record, body, leaseId);
      if (["preparing", "running"].includes(this.record.status) && !this.record.revoked) {
        this.active();
        validateLeaseExpiry(body.expiresAt, Date.now());
        this.record.expiresAt = Math.min(
          Math.max(this.record.expiresAt, body.expiresAt),
          this.record.deadline,
        );
        await this.persist();
      }
    });
    return this.readback(leaseId, body);
  }
  async revoke(reason) {
    await this.lock(async () => {
      this.record.revoked = true;
      this.record.status = "unknown";
      this.record.reason = reason;
      await this.persist();
    });
    const stopped = await this.stopJobProcesses();
    await this.lock(async () => {
      this.record.processStopped = stopped;
      await this.persist();
    });
    return stopped;
  }
  async cancel(leaseId, body) {
    await this.ready;
    validateIdentity(body, leaseId);
    integer(body.revocationFence, "revocationFence", body.fence + 1);
    await this.lock(async () => {
      if (!this.record) {
        requireRunner(
          body.workspaceId === this.options.workspaceId,
          "WORKSPACE_MISMATCH",
          "Runner workspace does not match.",
          403,
        );
        this.record = {
          schemaVersion: 1,
          workspaceId: body.workspaceId,
          leaseId,
          attemptId: body.attemptId,
          fence: body.fence,
          providerReference: null,
          status: "unknown",
          revoked: true,
          processStopped: true,
          reason: "cancel-before-submit",
          revocationFence: body.revocationFence,
        };
        await this.persist();
      } else {
        assertBinding(this.record, body, leaseId);
        this.record.revocationFence = Math.max(
          this.record.revocationFence ?? 0,
          body.revocationFence,
        );
      }
    });
    const stopped = await this.revoke("cancelled");
    requireRunner(
      stopped,
      "CLEANUP_UNCONFIRMED",
      "Runner process termination could not be confirmed.",
      503,
    );
    return {
      leaseId,
      fence: body.fence,
      revoked: true,
      processStopped: true,
      safeToRetry: true,
      providerReference: this.record.providerReference,
    };
  }
  async export(leaseId, body) {
    await this.readback(leaseId, body);
    requireRunner(
      this.record.processStopped === true && this.record.exportReady === true,
      "EVIDENCE_NOT_READY",
      "Stopped process and collected evidence are required.",
      409,
    );
    if (!this.exportData)
      this.exportData = JSON.parse(
        await readFile(path.join(this.options.stateDir, "export.json"), "utf8"),
      );
    return this.exportData;
  }
  async close() {
    await this.ready;
    clearInterval(this.timer);
    this.closed = true;
    if (this.record && ["preparing", "running"].includes(this.record.status))
      await this.revoke("supervisor-shutdown");
    if (this.runPromise) await this.runPromise;
  }
}
