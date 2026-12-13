#!/usr/bin/env node
import { readFile, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { analyzeExperiment, BenchmarkInputError } from "./analysis.mjs";

const MAX_INPUT_BYTES = 64 * 1024 * 1024;
export async function readBoundedJson(path) {
  if ((await stat(path)).size > MAX_INPUT_BYTES)
    throw new BenchmarkInputError(`Input exceeds ${MAX_INPUT_BYTES} bytes`);
  return JSON.parse(await readFile(path, "utf8"));
}
export async function readRuns(path) {
  if ((await stat(path)).size > MAX_INPUT_BYTES)
    throw new BenchmarkInputError(`Input exceeds ${MAX_INPUT_BYTES} bytes`);
  const raw = (await readFile(path, "utf8")).trim();
  if (!raw) return [];
  if (raw.startsWith("[")) {
    const value = JSON.parse(raw);
    if (!Array.isArray(value)) throw new BenchmarkInputError("Expected a JSON array");
    return value;
  }
  return raw.split(/\r?\n/).map((line, index) => {
    if (!line.trim()) throw new BenchmarkInputError(`Empty JSONL record at line ${index + 1}`);
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new BenchmarkInputError(`JSONL line ${index + 1}: ${error.message}`);
    }
  });
}

const HELP = `Flightdeck benchmark gate (Node 22+)

  node benchmark/cli.mjs analyze --policy policy.json --input runs.jsonl [--output report.json]
  node benchmark/cli.mjs measure-fixture --baseline-bazel /absolute/bazel --candidate-bazel /absolute/bazel --output /new/directory [--pairs 2] [--blocks 1] [--timeout-ms 120000] [--dependency-cache /cache --module-lockfile /MODULE.bazel.lock]

Analyze exits 0 only for a measured benefit, 3 when no benefit claim is permitted,
and 2 for an input/IO error. Reports are local-advisory, not Verify admission.
measure-fixture writes real local-command observations and uses the same gate.
Existing output files/directories are not overwritten. It never downloads Bazel.
`;

export async function main(args = process.argv.slice(2)) {
  const command = args[0];
  if (!command || ["help", "--help", "-h"].includes(command)) {
    process.stdout.write(HELP);
    return 0;
  }
  const { values } = parseArgs({
    args: args.slice(1),
    strict: true,
    allowPositionals: false,
    options: {
      policy: { type: "string" },
      input: { type: "string" },
      output: { type: "string" },
      "baseline-bazel": { type: "string" },
      "candidate-bazel": { type: "string" },
      pairs: { type: "string" },
      blocks: { type: "string" },
      "timeout-ms": { type: "string" },
      "dependency-cache": { type: "string" },
      "module-lockfile": { type: "string" },
    },
  });
  if (command === "measure-fixture") {
    if (!values["baseline-bazel"] || !values["candidate-bazel"] || !values.output)
      throw new BenchmarkInputError(
        "measure-fixture requires both Bazel paths and a new output directory",
      );
    const { measureFixture } = await import("./measure-fixture.mjs");
    const result = await measureFixture({
      baselineBazel: values["baseline-bazel"],
      candidateBazel: values["candidate-bazel"],
      outputDirectory: values.output,
      pairs: Number(values.pairs ?? 2),
      blocks: Number(values.blocks ?? 1),
      timeoutMs: Number(values["timeout-ms"] ?? 120000),
      dependencyCache: values["dependency-cache"],
      moduleLockfile: values["module-lockfile"],
    });
    process.stdout.write(
      `${JSON.stringify({ status: result.status, claim: result.claim, outputDirectory: resolve(values.output), observedRecords: result.observedRecordCount }, null, 2)}\n`,
    );
    return result.status === "measured_benefit" ? 0 : 3;
  }
  if (command !== "analyze") throw new BenchmarkInputError(`Unknown command: ${command}`);
  if (!values.policy || !values.input)
    throw new BenchmarkInputError("analyze requires --policy and --input");
  if (
    values.output &&
    [values.policy, values.input].some((p) => resolve(p) === resolve(values.output))
  )
    throw new BenchmarkInputError("Output must not overwrite an input");
  const [policy, runs] = await Promise.all([
    readBoundedJson(values.policy),
    readRuns(values.input),
  ]);
  const report = analyzeExperiment({ policy, runs });
  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (values.output) await writeFile(values.output, json, { flag: "wx", mode: 0o600 });
  else process.stdout.write(json);
  return report.status === "measured_benefit" ? 0 : 3;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      process.stderr.write(`Benchmark error: ${error.message}\n`);
      process.exitCode = 2;
    });
}
