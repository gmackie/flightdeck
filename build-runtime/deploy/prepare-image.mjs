#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
// Builds a deterministic application layer locally. It never logs in, uploads,
// creates Cloudflare resources, or reads a Source connector export.
import { constants, createReadStream } from "node:fs";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyToolchainPolicy } from "../runner/toolchain.mjs";
import { canonical, sha256 } from "../src/core.mjs";

const BAZEL_SHA256 = "24f30faa845410547a4fdeaa8d083e2eb9e95438b996ca76a0102ff8ef171334";
const BASE =
  "node:24.22.3-bookworm@sha256:2f6533894e81c654764273b03a065aa3265fa50db292ba8348b6c4bb77233e98";
const sourceRoot = fileURLToPath(new URL("../", import.meta.url));
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function hashFile(path) {
  const stat = await lstat(path);
  assert(
    stat.isFile() && !stat.isSymbolicLink() && (await realpath(path)) === resolve(path),
    "Image inputs must be regular files without symlink ancestors",
  );
  const hash = createHash("sha256");
  let size = 0;
  for await (const bytes of createReadStream(path)) {
    hash.update(bytes);
    size += bytes.length;
  }
  assert(size === stat.size, "Image input size changed while hashing");
  return { digest: "sha256:" + hash.digest("hex"), size };
}
function sameInput(actual, expected) {
  return actual.digest === expected.digest && actual.size === expected.size;
}
// Compare both the source at copy time and the bytes retained in the layer to
// the earlier approved pin. Re-hashing a changed input must not authorize it.
export async function copyVerifiedImageInput(input, destination, expected, mode = 0o444) {
  assert(
    /^sha256:[a-f0-9]{64}$/.test(expected?.digest) &&
      Number.isSafeInteger(expected?.size) &&
      expected.size >= 0,
    "Image copy requires an expected SHA-256 and byte length",
  );
  assert(
    sameInput(await hashFile(input), expected),
    "Image input no longer matches its verified pin",
  );
  await mkdir(dirname(destination), { recursive: true, mode: 0o755 });
  await copyFile(input, destination, constants.COPYFILE_EXCL);
  await chmod(destination, mode);
  const after = await hashFile(destination);
  assert(sameInput(after, expected), "Copied image bytes do not match their verified pin");
  return after;
}
async function run(command, args) {
  await new Promise((accept, reject) => {
    const child = spawn(command, args, { stdio: "inherit", shell: false });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? accept() : reject(new Error(`${command} exited ${code}`)),
    );
  });
}
export async function prepareImage({ bazelBinary, dependencies, output } = {}) {
  assert(
    bazelBinary && dependencies && output,
    "Use --bazel-binary FILE --dependencies DIRECTORY --output FRESH_DIRECTORY",
  );
  for (const path of [bazelBinary, dependencies, output])
    assert(typeof path === "string" && !path.includes("\0"), "Invalid image path");
  bazelBinary = resolve(bazelBinary);
  dependencies = resolve(dependencies);
  output = resolve(output);
  const binary = await hashFile(bazelBinary);
  assert(
    binary.digest === `sha256:${BAZEL_SHA256}`,
    "Bazel does not match the pinned upstream release",
  );
  const inventoryPath = join(dependencies, "cache-manifest.json");
  const inventoryFile = await hashFile(inventoryPath);
  assert(inventoryFile.size <= 2 * 1024 * 1024, "Dependency cache inventory exceeds its bound");
  const inventoryBytes = await readFile(inventoryPath);
  assert(
    sameInput(
      {
        digest: "sha256:" + createHash("sha256").update(inventoryBytes).digest("hex"),
        size: inventoryBytes.length,
      },
      inventoryFile,
    ),
    "Dependency inventory changed while capturing its canonical policy",
  );
  const inventory = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(inventoryBytes));
  const moduleLock = await hashFile(join(dependencies, "MODULE.bazel.lock"));
  const policy = {
    schemaVersion: 1,
    repositoryCacheDigest: await sha256(inventory),
    moduleDigest: (await hashFile(join(sourceRoot, "benchmark/fixture/MODULE.bazel"))).digest,
    moduleLockDigest: moduleLock.digest,
  };
  const verified = await verifyToolchainPolicy(policy, dependencies);
  await mkdir(output, { recursive: false, mode: 0o700 });
  const layer = join(output, "layer"),
    entries = [];
  async function copy(input, target, mode = 0o444, expected) {
    assert(
      !target.startsWith("/") &&
        target.split("/").every((part) => part && part !== "." && part !== ".."),
      "Invalid layer path",
    );
    const pin = expected ?? (await hashFile(input));
    const after = await copyVerifiedImageInput(input, join(layer, target), pin, mode);
    entries.push({ path: target, mode: mode.toString(8), ...after });
  }
  await copy(bazelBinary, "usr/local/bin/bazel", 0o555, binary);
  for (const file of ["BAZEL-LICENSE", "FLIGHTDECK-LICENSE"])
    await copy(join(sourceRoot, "runner/licenses", file), `opt/flightdeck/licenses/${file}`);
  for (const file of ["src/core.mjs", "adapters/source/snapshot.mjs"])
    await copy(join(sourceRoot, file), `opt/flightdeck/build-runtime/${file}`);
  for (const entry of await readdir(join(sourceRoot, "runner"), { withFileTypes: true })) {
    if (!entry.name.endsWith(".mjs") || entry.name === "container.mjs") continue;
    assert(entry.isFile(), "Runner code must be regular files");
    await copy(
      join(sourceRoot, "runner", entry.name),
      `opt/flightdeck/build-runtime/runner/${entry.name}`,
    );
  }
  for (const entry of inventory)
    await copy(
      join(dependencies, "cache", entry.path),
      `opt/flightdeck/dependencies/cache/${entry.path}`,
      0o444,
      { digest: entry.digest, size: entry.size },
    );
  await copy(
    join(dependencies, "MODULE.bazel.lock"),
    "opt/flightdeck/dependencies/MODULE.bazel.lock",
    0o444,
    moduleLock,
  );
  await copy(
    inventoryPath,
    "opt/flightdeck/dependencies/cache-manifest.json",
    0o444,
    inventoryFile,
  );
  await mkdir(join(layer, "work/flightdeck"), { recursive: true, mode: 0o755 });
  await mkdir(join(layer, "var/lib/flightdeck-runner"), { recursive: true, mode: 0o700 });
  await run("tar", [
    "--sort=name",
    "--mtime=@0",
    "--owner=0",
    "--group=0",
    "--numeric-owner",
    "--format=gnu",
    "-cf",
    join(output, "application-layer.tar"),
    "-C",
    layer,
    ".",
  ]);
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const imageInputs = {
    schemaVersion: 1,
    platform: "linux/amd64",
    base: BASE,
    bazelVersion: "9.3.3",
    bazelBinaryDigest: binary.digest,
    runnerToolchain: policy,
    dependencyBytes: verified.inventoryBytes,
    layer: await hashFile(join(output, "application-layer.tar")),
    files: entries,
    configuration: {
      entrypoint: ["node", "/opt/flightdeck/build-runtime/runner/server.mjs"],
      cmd: [],
      user: "0:0",
      workingDirectory: "/opt/flightdeck/build-runtime",
      exposedPorts: ["8080/tcp"],
    },
  };
  await writeFile(join(output, "image-inputs.json"), canonical(imageInputs) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  await writeFile(join(output, "runner-toolchain.json"), canonical(policy) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  return {
    output,
    inputDigest: await sha256(imageInputs),
    layerDigest: imageInputs.layer.digest,
    dependencyFiles: inventory.length,
    dependencyBytes: verified.inventoryBytes,
    runnerToolchain: policy,
    base: BASE,
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2),
      options = {};
    for (let i = 0; i < args.length; i += 2) {
      assert(
        ["--bazel-binary", "--dependencies", "--output"].includes(args[i]) &&
          args[i + 1] &&
          !Object.hasOwn(options, args[i]),
        "Invalid image arguments",
      );
      options[args[i]] = args[i + 1];
    }
    console.log(
      JSON.stringify(
        await prepareImage({
          bazelBinary: options["--bazel-binary"],
          dependencies: options["--dependencies"],
          output: options["--output"],
        }),
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
