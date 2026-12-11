import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { init, parse } from "es-module-lexer/minimal";
import type { FlightBundle } from "../../../packages/delivery/src/flight-manifest.ts";
import { canonical, digest } from "../../../packages/delivery/src/hash.ts";
import { requireAdapter as check } from "./errors.ts";

export type ArtifactFileKind = "esm" | "text" | "data" | "wasm";
export type ArtifactFile = { path: string; digest: string; kind: ArtifactFileKind };
export type ArtifactIndex = {
  schema: "runway.artifact-index/v1";
  kind: "worker" | "module";
  entrypoint: string;
  files: ArtifactFile[];
};
export type LocalBundle = { bundleId: string; directory: string; index: unknown };
export type MaterializedBundle = {
  bundleId: string;
  digest: string;
  index: ArtifactIndex;
  directory: string;
  main: string;
  exports: string[];
};
export type ArtifactMaterialization = { directory: string; bundles: MaterializedBundle[] };

const hashPattern = /^sha256:[a-f0-9]{64}$/;
const fileKinds = new Set<ArtifactFileKind>(["esm", "text", "data", "wasm"]);
const maxFileBytes = 32 * 1024 * 1024;
const maxTotalBytes = 128 * 1024 * 1024;
const platformModules = new Set(["cloudflare:workers", "cloudflare:sockets", "cloudflare:email"]);
const nodeModules = new Set([
  "node:assert",
  "node:assert/strict",
  "node:async_hooks",
  "node:buffer",
  "node:crypto",
  "node:events",
  "node:path",
  "node:path/posix",
  "node:stream",
  "node:stream/promises",
  "node:stream/web",
  "node:string_decoder",
  "node:url",
  "node:util",
  "node:util/types",
]);

export function bytesDigest(value: Uint8Array | string): string {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

export function relativeArtifactPath(value: unknown): asserts value is string {
  check(
    typeof value === "string" &&
      value.length > 0 &&
      value.length <= 256 &&
      /^[A-Za-z0-9_./-]+$/.test(value) &&
      !value.startsWith("/") &&
      !value.split("/").some((part) => part === "." || part === ".." || part === ""),
    "invalid_artifact_path",
    "Artifact paths must be bounded relative POSIX paths without traversal or glob syntax.",
  );
}

function exactRecord(value: unknown, keys: readonly string[]): Record<string, unknown> {
  check(
    value !== null &&
      typeof value === "object" &&
      Object.getPrototypeOf(value) === Object.prototype,
    "invalid_artifact_index",
    "Artifact indexes must be plain JSON objects.",
  );
  const record = value as Record<string, unknown>;
  check(
    Object.keys(record).length === keys.length && keys.every((key) => Object.hasOwn(record, key)),
    "invalid_artifact_index",
    "Artifact indexes accept only the declared fields.",
  );
  return record;
}

export function parseArtifactIndex(value: unknown): ArtifactIndex {
  const input = exactRecord(value, ["schema", "kind", "entrypoint", "files"]);
  check(
    input.schema === "runway.artifact-index/v1" &&
      (input.kind === "worker" || input.kind === "module"),
    "invalid_artifact_index",
    "Use a versioned Worker or module artifact index.",
  );
  relativeArtifactPath(input.entrypoint);
  check(
    /\.(mjs|js)$/.test(input.entrypoint),
    "invalid_artifact_entry",
    "The prebuilt entrypoint must be an ESM JavaScript file.",
  );
  check(
    Array.isArray(input.files) && input.files.length > 0 && input.files.length <= 512,
    "invalid_artifact_index",
    "An artifact index must contain between 1 and 512 files.",
  );
  const files: ArtifactFile[] = input.files
    .map((value: unknown) => {
      const file = exactRecord(value, ["path", "digest", "kind"]);
      relativeArtifactPath(file.path);
      check(
        typeof file.digest === "string" && hashPattern.test(file.digest),
        "invalid_artifact_digest",
        "Every file needs a SHA-256 digest.",
      );
      check(
        typeof file.kind === "string" && fileKinds.has(file.kind as ArtifactFileKind),
        "invalid_artifact_kind",
        "Unsupported artifact module kind.",
      );
      check(
        (file.kind === "esm") === /\.(mjs|js)$/.test(file.path),
        "invalid_artifact_kind",
        "JavaScript modules must be explicitly identified as ESM.",
      );
      check(
        file.kind !== "wasm" || file.path.endsWith(".wasm"),
        "invalid_artifact_kind",
        "Compiled WebAssembly requires a .wasm path.",
      );
      return { path: file.path, digest: file.digest, kind: file.kind as ArtifactFileKind };
    })
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  check(
    new Set(files.map((file) => file.path)).size === files.length,
    "duplicate_artifact_file",
    "Artifact paths must be unique.",
  );
  check(
    files.some((file) => file.path === input.entrypoint && file.kind === "esm"),
    "missing_artifact_entry",
    "The entrypoint must be indexed as ESM.",
  );
  const entryDirectory = path.posix.dirname(input.entrypoint);
  for (const file of files) {
    const relative = path.posix.relative(entryDirectory, file.path);
    check(
      relative !== "" && !relative.startsWith("../") && relative !== "..",
      "artifact_outside_entry",
      "Uploaded modules must be beneath the entrypoint directory.",
    );
  }
  return {
    schema: "runway.artifact-index/v1",
    kind: input.kind,
    entrypoint: input.entrypoint,
    files,
  };
}

export async function sealArtifactIndex(
  value: unknown,
): Promise<{ index: ArtifactIndex; digest: string }> {
  const index = parseArtifactIndex(value);
  return { index, digest: await digest(index) };
}

async function noSymlinks(absolutePath: string, expectDirectory: boolean): Promise<void> {
  check(
    path.isAbsolute(absolutePath),
    "invalid_artifact_root",
    "The trusted artifact root must be absolute.",
  );
  const parsed = path.parse(absolutePath);
  let current = parsed.root;
  const parts = absolutePath.slice(parsed.root.length).split(path.sep).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]!);
    const info = await lstat(current);
    check(!info.isSymbolicLink(), "artifact_symlink", "Artifact paths cannot contain symlinks.");
    check(
      i < parts.length - 1 || expectDirectory ? info.isDirectory() : info.isFile(),
      "invalid_artifact_file",
      "Artifact paths must name regular files beneath real directories.",
    );
  }
}

async function readVerified(root: string, file: ArtifactFile): Promise<Uint8Array> {
  const filename = path.join(root, ...file.path.split("/"));
  await noSymlinks(filename, false);
  const handle = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    check(
      info.isFile() && info.size <= maxFileBytes,
      "artifact_size_limit",
      "An artifact file exceeds the bounded regular-file limit.",
    );
    // A writable build directory may change during the read. Bound allocation
    // and read one extra byte, so growth cannot turn verification into an
    // unbounded read before the immutable snapshot is created.
    const buffer = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    const bytes = buffer.subarray(0, offset);
    check(
      offset === info.size && bytes.length <= maxFileBytes && bytesDigest(bytes) === file.digest,
      "artifact_bytes_mismatch",
      "Artifact file bytes do not match the sealed index.",
    );
    return bytes;
  } finally {
    await handle.close();
  }
}

function inspectModules(
  index: ArtifactIndex,
  bytes: Map<string, Uint8Array>,
  allowNode: boolean,
): string[] {
  let entryExports: string[] = [];
  const names = new Set(index.files.map((file) => file.path));
  for (const file of index.files) {
    if (file.kind !== "esm") continue;
    const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes.get(file.path)!);
    const [imports, exports] = parse(source, file.path);
    if (file.path === index.entrypoint) entryExports = exports.map((item) => item.n);
    for (const item of imports) {
      if (item.d === -2) continue; // import.meta: no additional module to load.
      check(
        item.n !== undefined,
        "unresolved_dynamic_import",
        "Prebuilt artifacts require literal, verifiable import specifiers.",
      );
      const name = item.n;
      if (platformModules.has(name)) continue;
      if (allowNode && nodeModules.has(name)) continue;
      check(
        name.startsWith("./") || name.startsWith("../"),
        "unsupported_artifact_import",
        "Bundle package dependencies before sealing; only indexed relative modules and qualified platform imports are supported.",
      );
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file.path), name));
      check(
        !target.startsWith("../") && names.has(target),
        "artifact_import_outside_index",
        "Every relative import must resolve to an indexed module.",
      );
    }
  }
  return entryExports;
}

async function freezeDirectory(directory: string): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) await freezeDirectory(filename);
    else await chmod(filename, 0o400);
  }
  await chmod(directory, 0o500);
}

export async function disposeMaterialization(directory: string): Promise<void> {
  async function unlock(current: string): Promise<void> {
    await chmod(current, 0o700);
    for (const entry of await readdir(current, { withFileTypes: true })) {
      if (entry.isDirectory()) await unlock(path.join(current, entry.name));
    }
  }
  await unlock(directory);
  await rm(directory, { recursive: true, force: true });
}

/** Reads only static bytes, then creates a private read-only upload snapshot. Never imports customer modules. */
export async function materializeArtifacts(
  root: string,
  bundles: readonly FlightBundle[],
  inputs: readonly LocalBundle[],
  nodeCompatibleBundleIds: ReadonlySet<string>,
): Promise<ArtifactMaterialization> {
  await noSymlinks(root, true);
  const trustedRoot = await realpath(root);
  const expected = bundles.filter((bundle) => bundle.kind !== "container");
  check(
    inputs.length === expected.length &&
      new Set(inputs.map((input) => input.bundleId)).size === inputs.length,
    "artifact_set_mismatch",
    "Supply every non-container bundle exactly once.",
  );
  check(
    inputs.every((input) => expected.some((bundle) => bundle.id === input.bundleId)),
    "artifact_set_mismatch",
    "An unreferenced bundle cannot enter materialization.",
  );
  await init();
  const verified: {
    bundle: FlightBundle;
    index: ArtifactIndex;
    bytes: Map<string, Uint8Array>;
    exports: string[];
  }[] = [];
  let totalBytes = 0;
  for (const bundle of expected) {
    const input = inputs.find((entry) => entry.bundleId === bundle.id)!;
    relativeArtifactPath(input.directory);
    const local = path.join(trustedRoot, ...input.directory.split("/"));
    await noSymlinks(local, true);
    const index = parseArtifactIndex(input.index);
    check(
      index.kind === bundle.kind &&
        index.entrypoint === bundle.entrypoint &&
        (await digest(index)) === bundle.digest,
      "artifact_index_mismatch",
      "The artifact index must match its sealed bundle identity, kind and entrypoint.",
    );
    const bytes = new Map<string, Uint8Array>();
    for (const file of index.files) {
      const content = await readVerified(local, file);
      totalBytes += content.length;
      check(
        totalBytes <= maxTotalBytes,
        "artifact_size_limit",
        "The materialized artifact set exceeds its size limit.",
      );
      bytes.set(file.path, content);
    }
    verified.push({
      bundle,
      index,
      bytes,
      exports: inspectModules(index, bytes, nodeCompatibleBundleIds.has(bundle.id)),
    });
  }
  const directory = await mkdtemp(path.join(tmpdir(), "runway-upload-"));
  try {
    const materialized: MaterializedBundle[] = [];
    for (let i = 0; i < verified.length; i++) {
      const item = verified[i]!;
      const destination = path.join(directory, String(i));
      for (const file of item.index.files) {
        const filename = path.join(destination, ...file.path.split("/"));
        await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
        await writeFile(filename, item.bytes.get(file.path)!, { mode: 0o400, flag: "wx" });
      }
      materialized.push({
        bundleId: item.bundle.id,
        digest: item.bundle.digest,
        index: item.index,
        directory: destination,
        main: path.join(destination, ...item.index.entrypoint.split("/")),
        exports: item.exports,
      });
    }
    await freezeDirectory(directory);
    return { directory, bundles: materialized };
  } catch (error) {
    await disposeMaterialization(directory);
    throw error;
  }
}

/** Recheck the immutable snapshot immediately before any credentialed provider planning. */
export async function verifyMaterialization(
  materialization: ArtifactMaterialization,
): Promise<void> {
  for (const bundle of materialization.bundles) {
    check(
      (await digest(bundle.index)) === bundle.digest,
      "artifact_index_mismatch",
      "The materialized index changed.",
    );
    const observed: string[] = [];
    async function walk(directory: string, prefix: string): Promise<void> {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        check(
          !entry.isSymbolicLink(),
          "artifact_symlink",
          "The materialized snapshot contains a symlink.",
        );
        if (entry.isDirectory()) await walk(path.join(directory, entry.name), relative);
        else observed.push(relative);
      }
    }
    await walk(bundle.directory, "");
    check(
      canonical(observed.sort()) === canonical(bundle.index.files.map((file) => file.path)),
      "artifact_set_mismatch",
      "The materialized upload closure changed.",
    );
    for (const file of bundle.index.files) await readVerified(bundle.directory, file);
  }
}
