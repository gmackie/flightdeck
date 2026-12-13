import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { chmod, lstat, open, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { digest, exact } from "../src/core.mjs";
import { requireRunner, sha256 } from "./protocol.mjs";

async function verifiedFile(filename, expectedDigest, expectedSize) {
  const observed = await lstat(filename);
  requireRunner(
    observed.isFile() &&
      !observed.isSymbolicLink() &&
      (await realpath(filename)) === path.resolve(filename) &&
      (expectedSize === undefined || observed.size === expectedSize),
    "TOOLCHAIN_INTEGRITY",
    "Pinned toolchain file identity is invalid.",
    503,
  );
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(filename)) hash.update(bytes);
  requireRunner(
    `sha256:${hash.digest("hex")}` === expectedDigest,
    "TOOLCHAIN_INTEGRITY",
    "Pinned toolchain bytes do not match their digest.",
    503,
  );
}

export async function verifyToolchainPolicy(policy, root = "/opt/flightdeck/dependencies") {
  if (!policy) return null;
  exact(
    policy,
    ["schemaVersion", "repositoryCacheDigest", "moduleDigest", "moduleLockDigest"],
    "runner toolchain policy",
  );
  requireRunner(
    policy.schemaVersion === 1,
    "TOOLCHAIN_POLICY",
    "Unsupported runner toolchain policy.",
    503,
  );
  for (const key of ["repositoryCacheDigest", "moduleDigest", "moduleLockDigest"])
    digest(policy[key], key);
  const manifestPath = path.join(root, "cache-manifest.json"),
    lockPath = path.join(root, "MODULE.bazel.lock");
  const manifestStat = await lstat(manifestPath);
  requireRunner(
    manifestStat.isFile() && manifestStat.size <= 2 * 1024 * 1024,
    "TOOLCHAIN_LIMIT",
    "Dependency cache inventory exceeds its bound.",
    503,
  );
  const inventory = JSON.parse(await readFile(manifestPath, "utf8"));
  requireRunner(
    Array.isArray(inventory) &&
      inventory.length > 0 &&
      inventory.length <= 4096 &&
      (await sha256(inventory)) === policy.repositoryCacheDigest,
    "TOOLCHAIN_INTEGRITY",
    "Dependency cache inventory does not match the recipe.",
    503,
  );
  let previous = "",
    totalBytes = 0;
  const payloads = new Set();
  for (const entry of inventory) {
    exact(entry, ["path", "digest", "size"], "dependency cache entry");
    digest(entry.digest, "dependency digest");
    const cachePath = /^content_addressable\/sha256\/([a-f0-9]{64})\/(file|id-[a-f0-9]{64})$/.exec(
      entry.path,
    );
    const payload = cachePath?.[2] === "file";
    const marker =
      cachePath &&
      !payload &&
      entry.size === 0 &&
      entry.digest === "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" &&
      payloads.has(cachePath[1]);
    requireRunner(
      cachePath &&
        (payload ? cachePath[1] === entry.digest.slice(7) : marker) &&
        entry.path > previous &&
        Number.isSafeInteger(entry.size) &&
        entry.size >= 0 &&
        entry.size <= 64 * 1024 * 1024,
      "TOOLCHAIN_INTEGRITY",
      "Dependency inventory contains an invalid or repeated object.",
      503,
    );
    totalBytes += entry.size;
    requireRunner(
      totalBytes <= 256 * 1024 * 1024,
      "TOOLCHAIN_LIMIT",
      "Dependency cache exceeds the qualified profile.",
      503,
    );
    await verifiedFile(path.join(root, "cache", entry.path), entry.digest, entry.size);
    if (payload) payloads.add(cachePath[1]);
    previous = entry.path;
  }
  const lockStat = await lstat(lockPath);
  requireRunner(
    lockStat.size <= 4 * 1024 * 1024,
    "TOOLCHAIN_LIMIT",
    "Toolchain lockfile exceeds its bound.",
    503,
  );
  await verifiedFile(lockPath, policy.moduleLockDigest);
  return {
    policy,
    repositoryCache: path.join(root, "cache"),
    lockPath,
    inventoryFiles: inventory.length,
    inventoryBytes: totalBytes,
  };
}

export async function applyToolchainOverlay(toolchain, snapshot, workspace) {
  if (!toolchain) return null;
  const module = snapshot.files.find((file) => file.path === "MODULE.bazel");
  requireRunner(
    module?.digest === toolchain.policy.moduleDigest,
    "TOOLCHAIN_MODULE_MISMATCH",
    "This image-provided lock is qualified only for the pinned source module.",
    409,
  );
  const sourceLock = snapshot.files.find((file) => file.path === "MODULE.bazel.lock");
  if (sourceLock) {
    requireRunner(
      sourceLock.digest === toolchain.policy.moduleLockDigest,
      "TOOLCHAIN_LOCK_MISMATCH",
      "Source lockfile differs from the image's qualified lock.",
      409,
    );
    return {
      kind: "source-provided-lock",
      path: "MODULE.bazel.lock",
      digest: sourceLock.digest,
      repositoryCacheDigest: toolchain.policy.repositoryCacheDigest,
    };
  }
  const destination = path.join(workspace, "MODULE.bazel.lock");
  const bytes = await readFile(toolchain.lockPath);
  await chmod(workspace, 0o755);
  try {
    const fd = await open(
      destination,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
      0o444,
    );
    try {
      await fd.writeFile(bytes);
      await fd.sync();
    } finally {
      await fd.close();
    }
  } finally {
    await chmod(workspace, 0o555);
  }
  return {
    kind: "declared-toolchain-overlay",
    authority: "immutable-runner-recipe",
    path: "MODULE.bazel.lock",
    digest: toolchain.policy.moduleLockDigest,
    size: bytes.length,
    sourceModuleDigest: module.digest,
    repositoryCacheDigest: toolchain.policy.repositoryCacheDigest,
    sourceManifestUnchanged: true,
  };
}
