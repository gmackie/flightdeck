/* Portable Source bounded-snapshot verification. No Node or Cloudflare imports.
 * Wire identities match gmackie/source source-core.mjs/source-store.mjs.
 * A digest verifies retained bytes; it does not grant access to those bytes. */
export const SOURCE_LIMITS = Object.freeze({
  maxFiles: 512,
  maxSnapshotBytes: 4 * 1024 * 1024,
  maxFileBytes: 256 * 1024,
  maxPathBytes: 1024,
  maxPathDepth: 64,
  maxTreeObjects: 512,
  maxManifestBytes: 1024 * 1024,
  maxCommitBytes: 32768,
});
// JSON can escape one UTF-8 byte as six ASCII bytes. This is an encoding bound,
// not an expanded source-content allowance.
export const MAX_SNAPSHOT_RECORD_BYTES = 26 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const OID = /^[a-f0-9]{40}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const HANDLE = /^source-snapshot:v1:[a-f0-9]{64}$/;

export class SourceAdapterError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "SourceAdapterError";
    Object.assign(this, { code, status });
  }
}
export function assertSource(condition, code, message, status = 400) {
  if (!condition) throw new SourceAdapterError(code, message, status);
}
export function plain(value, name) {
  assertSource(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.getPrototypeOf(value) === Object.prototype,
    "INVALID_SOURCE",
    `${name} must be a JSON object.`,
  );
  return value;
}
export function exactSource(value, keys, name) {
  plain(value, name);
  assertSource(
    Object.keys(value).sort().join("|") === [...keys].sort().join("|"),
    "INVALID_SOURCE",
    `${name} has unsupported or missing fields.`,
  );
  return value;
}
export function canonicalSource(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number") {
    assertSource(Number.isFinite(value), "INVALID_SOURCE", "Non-finite JSON number.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    assertSource(
      Object.keys(value).length === value.length,
      "INVALID_SOURCE",
      "Sparse or decorated JSON array.",
    );
    return `[${value.map(canonicalSource).join(",")}]`;
  }
  plain(value, "canonical value");
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalSource(value[key])}`)
    .join(",")}}`;
}
export function sourceText(value, name, maxBytes, empty = false) {
  assertSource(
    typeof value === "string" && (empty || value.length > 0),
    "INVALID_SOURCE",
    `${name} must be text.`,
  );
  const bytes = encoder.encode(value);
  assertSource(
    bytes.byteLength <= maxBytes && decoder.decode(bytes) === value,
    "SOURCE_LIMIT",
    `${name} must be bounded valid UTF-8.`,
    413,
  );
  return bytes;
}
export function sourcePath(value) {
  sourceText(value, "source path", SOURCE_LIMITS.maxPathBytes);
  assertSource(
    [...value].every((character) => {
      const code = character.charCodeAt(0);
      return character !== "\\" && code > 0x1f && code !== 0x7f;
    }) &&
      !value.startsWith("/") &&
      !value.endsWith("/") &&
      !value
        .split("/")
        .some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git"),
    "INVALID_SOURCE_PATH",
    "Source paths must be relative and exclude traversal and .git components.",
  );
  assertSource(
    value.split("/").length <= SOURCE_LIMITS.maxPathDepth,
    "SOURCE_LIMIT",
    "Source path exceeds the bounded directory depth.",
    413,
  );
  return value;
}
const hex = (bytes) => [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
export async function hashBytes(bytes) {
  return `sha256:${hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))}`;
}
export const hashSource = (value) => hashBytes(encoder.encode(canonicalSource(value)));
export async function gitObjectIdentity(type, bytes) {
  assertSource(
    ["blob", "tree", "commit"].includes(type) && bytes instanceof Uint8Array,
    "INVALID_SOURCE",
    "Unsupported Git object.",
  );
  const header = encoder.encode(`${type} ${bytes.byteLength}\0`);
  const object = new Uint8Array(header.byteLength + bytes.byteLength);
  object.set(header);
  object.set(bytes, header.byteLength);
  return {
    oid: hex(new Uint8Array(await crypto.subtle.digest("SHA-1", object))),
    digest: await hashBytes(bytes),
    size: bytes.byteLength,
  };
}
export function publicFile(file) {
  return { path: file.path, mode: file.mode, oid: file.oid, digest: file.digest, size: file.size };
}
function comparePaths(a, b) {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}
export function validateManifest(files) {
  assertSource(
    Array.isArray(files) && files.length > 0 && files.length <= SOURCE_LIMITS.maxFiles,
    "SOURCE_LIMIT",
    "Build snapshots require 1–512 files.",
    413,
  );
  const seen = new Set(),
    directories = new Set([""]);
  let totalBytes = 0;
  for (const file of files) {
    exactSource(file, ["path", "mode", "oid", "digest", "size"], "file manifest");
    sourcePath(file.path);
    assertSource(!seen.has(file.path), "INVALID_SOURCE_PATH", "Duplicate source path.");
    seen.add(file.path);
    assertSource(
      ["100644", "100755"].includes(file.mode),
      "UNSUPPORTED_SOURCE_MODE",
      "Only regular/executable files are supported.",
    );
    assertSource(
      OID.test(file.oid) &&
        DIGEST.test(file.digest) &&
        Number.isSafeInteger(file.size) &&
        file.size >= 0 &&
        file.size <= SOURCE_LIMITS.maxFileBytes,
      "INVALID_SOURCE",
      "Invalid file identity or size.",
    );
    totalBytes += file.size;
  }
  for (const path of seen) {
    let parent = path;
    while (parent.includes("/")) {
      parent = parent.slice(0, parent.lastIndexOf("/"));
      assertSource(
        !seen.has(parent),
        "INVALID_SOURCE_PATH",
        "A source file is also used as a directory.",
      );
      directories.add(parent);
      assertSource(
        directories.size <= SOURCE_LIMITS.maxTreeObjects,
        "SOURCE_LIMIT",
        "Too many source directories.",
        413,
      );
    }
  }
  assertSource(
    totalBytes > 0 && totalBytes <= SOURCE_LIMITS.maxSnapshotBytes,
    "SOURCE_LIMIT",
    "Build snapshots require 1 byte–4 MiB of source content.",
    413,
  );
  sourceText(canonicalSource(files), "file manifest", SOURCE_LIMITS.maxManifestBytes);
  return { fileCount: files.length, totalBytes };
}
export function validateSourceIdentity(source) {
  exactSource(
    source,
    [
      "repositoryId",
      "revision",
      "treeOid",
      "manifestDigest",
      "complete",
      "fileCount",
      "totalBytes",
    ],
    "source",
  );
  assertSource(
    typeof source.repositoryId === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(source.repositoryId),
    "INVALID_SOURCE",
    "Invalid repository identity.",
  );
  assertSource(
    OID.test(source.revision) &&
      OID.test(source.treeOid) &&
      DIGEST.test(source.manifestDigest) &&
      source.complete === true,
    "INCOMPLETE_SOURCE",
    "A pinned complete SHA-1 Source snapshot is required.",
  );
  assertSource(
    Number.isSafeInteger(source.fileCount) &&
      source.fileCount > 0 &&
      source.fileCount <= SOURCE_LIMITS.maxFiles &&
      Number.isSafeInteger(source.totalBytes) &&
      source.totalBytes > 0 &&
      source.totalBytes <= SOURCE_LIMITS.maxSnapshotBytes,
    "SOURCE_LIMIT",
    "Source counts exceed the BuildSpec v1 bounds.",
    413,
  );
  return source;
}
const compareBytes = (a, b) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
};
export async function gitTreeIdentity(files) {
  validateManifest(files);
  const root = new Map();
  for (const file of files) {
    const parts = file.path.split("/");
    let node = root;
    for (const part of parts.slice(0, -1)) {
      if (!node.has(part)) node.set(part, new Map());
      node = node.get(part);
    }
    node.set(parts.at(-1), file);
  }
  async function visit(directory) {
    const rows = [];
    for (const [name, item] of directory) {
      const tree = item instanceof Map;
      rows.push({
        name,
        mode: tree ? "40000" : item.mode,
        oid: tree ? await visit(item) : item.oid,
        sort: encoder.encode(name + (tree ? "/" : "")),
      });
    }
    rows.sort((a, b) => compareBytes(a.sort, b.sort));
    const chunks = rows.map((row) => {
      const prefix = encoder.encode(`${row.mode} ${row.name}\0`),
        result = new Uint8Array(prefix.length + 20);
      result.set(prefix);
      result.set(
        Uint8Array.from(row.oid.match(/../g), (pair) => parseInt(pair, 16)),
        prefix.length,
      );
      return result;
    });
    const body = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.length;
    }
    return (await gitObjectIdentity("tree", body)).oid;
  }
  return visit(root);
}
export async function verifyPlan(plan, requested) {
  plain(plan, "acquisition plan");
  assertSource(
    plan.repositoryId === requested.repositoryId &&
      (!OID.test(requested.revision) || plan.revision === requested.revision),
    "SOURCE_MISMATCH",
    "Source resolved a different repository or revision.",
    409,
  );
  assertSource(
    plan.completeSnapshot === true &&
      plan.mode === "full-snapshot" &&
      Array.isArray(plan.paths) &&
      plan.paths.length === 0 &&
      Array.isArray(plan.missingPaths) &&
      plan.missingPaths.length === 0 &&
      plan.truncated !== true &&
      plan.hasMore !== true &&
      !plan.nextCursor,
    "INCOMPLETE_SOURCE",
    "A complete unscoped acquisition plan is required.",
    409,
  );
  const totals = validateManifest(plan.files);
  assertSource(
    plan.selectedCount === totals.fileCount &&
      plan.totalFiles === totals.fileCount &&
      plan.selectedBytes === totals.totalBytes &&
      plan.totalBytes === totals.totalBytes,
    "SOURCE_MISMATCH",
    "Acquisition totals do not describe the complete manifest.",
    409,
  );
  const manifestDigest = await hashSource([...plan.files].sort(comparePaths));
  const treeOid = await gitTreeIdentity(plan.files);
  assertSource(
    manifestDigest === plan.manifestDigest && treeOid === plan.treeOid,
    "SOURCE_MISMATCH",
    "Acquisition manifest or Git tree identity does not match its files.",
    409,
  );
  const identity = {
    repositoryId: plan.repositoryId,
    revision: plan.revision,
    treeOid,
    manifestDigest,
    complete: true,
    ...totals,
  };
  validateSourceIdentity(identity);
  for (const field of ["treeOid", "manifestDigest"]) {
    assertSource(
      requested[field] === undefined || requested[field] === identity[field],
      "SOURCE_MISMATCH",
      `Requested ${field} does not match Source.`,
      409,
    );
  }
  return identity;
}
export async function verifyFile(file, expected) {
  exactSource(file, ["path", "mode", "oid", "digest", "size", "content"], "source file");
  assertSource(
    canonicalSource(publicFile(file)) === canonicalSource(expected),
    "SOURCE_MISMATCH",
    "File metadata does not match the pinned manifest.",
    409,
  );
  const bytes = sourceText(file.content, "file contents", SOURCE_LIMITS.maxFileBytes, true);
  const observed = await gitObjectIdentity("blob", bytes);
  assertSource(
    observed.oid === file.oid && observed.digest === file.digest && observed.size === file.size,
    "SOURCE_CORRUPT",
    "File bytes do not match their Git and SHA-256 identities.",
    409,
  );
  return file;
}
function decodeBase64(value) {
  assertSource(
    typeof value === "string" &&
      value.length <= Math.ceil(SOURCE_LIMITS.maxCommitBytes / 3) * 4 &&
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value),
    "INVALID_SOURCE",
    "Commit body must be bounded canonical base64.",
  );
  const binary = atob(value);
  assertSource(btoa(binary) === value, "INVALID_SOURCE", "Non-canonical base64.");
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
export async function verifyCommit(commit, source) {
  exactSource(commit, ["oid", "type", "digest", "size", "bodyBase64"], "commit");
  const bytes = decodeBase64(commit.bodyBase64);
  assertSource(
    bytes.byteLength <= SOURCE_LIMITS.maxCommitBytes && commit.type === "commit",
    "INVALID_SOURCE",
    "Expected a bounded canonical commit.",
  );
  let text;
  try {
    text = decoder.decode(bytes);
  } catch {
    throw new SourceAdapterError("INVALID_SOURCE", "Commit is not UTF-8.");
  }
  const split = text.indexOf("\n\n"),
    lines = text.slice(0, split).split("\n");
  assertSource(
    split > 0 &&
      !text.includes("\0") &&
      lines[0] === `tree ${source.treeOid}` &&
      lines.filter((line) => line.startsWith("tree ")).length === 1,
    "SOURCE_MISMATCH",
    "Commit does not bind the acquired tree.",
    409,
  );
  const actual = await gitObjectIdentity("commit", bytes);
  assertSource(
    actual.oid === source.revision &&
      actual.oid === commit.oid &&
      actual.digest === commit.digest &&
      actual.size === commit.size,
    "SOURCE_CORRUPT",
    "Commit bytes do not match their pinned identity.",
    409,
  );
  return commit;
}
export async function verifySnapshotRecord(record, expectedSource) {
  exactSource(
    record,
    ["schemaVersion", "workspaceId", "sourceAuthority", "source", "files", "commit", "provenance"],
    "snapshot record",
  );
  assertSource(
    record.schemaVersion === 1,
    "INVALID_SOURCE",
    "Unsupported snapshot record version.",
  );
  sourceText(record.workspaceId, "snapshot workspace", 160);
  sourceText(record.sourceAuthority, "source authority", 512);
  plain(record.provenance, "snapshot provenance");
  sourceText(canonicalSource(record.provenance), "snapshot provenance", 8192);
  const source = validateSourceIdentity(record.source);
  if (expectedSource)
    assertSource(
      canonicalSource(source) === canonicalSource(expectedSource),
      "SOURCE_MISMATCH",
      "Retained snapshot belongs to different source inputs.",
      409,
    );
  assertSource(Array.isArray(record.files), "INVALID_SOURCE", "Snapshot files are required.");
  const files = record.files.map(publicFile),
    totals = validateManifest(files);
  assertSource(
    totals.fileCount === source.fileCount &&
      totals.totalBytes === source.totalBytes &&
      (await hashSource([...files].sort(comparePaths))) === source.manifestDigest &&
      (await gitTreeIdentity(files)) === source.treeOid,
    "SOURCE_MISMATCH",
    "Retained snapshot does not match its complete Source identity.",
    409,
  );
  for (let i = 0; i < record.files.length; i++) await verifyFile(record.files[i], files[i]);
  await verifyCommit(record.commit, source);
  sourceText(canonicalSource(record), "snapshot record", MAX_SNAPSHOT_RECORD_BYTES);
  return record;
}
export async function snapshotHandle(record) {
  return `source-snapshot:v1:${(await hashSource(record)).slice(7)}`;
}
export function validateSnapshotHandle(handle) {
  assertSource(
    typeof handle === "string" && HANDLE.test(handle),
    "INVALID_SNAPSHOT_HANDLE",
    "Invalid immutable snapshot handle.",
  );
  return handle;
}
export async function readJsonBounded(body, maxBytes, label = "JSON") {
  const reader = body?.getReader();
  assertSource(reader, "INVALID_JSON", `${label} requires a JSON body.`);
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new SourceAdapterError("SOURCE_LIMIT", `${label} exceeds its byte bound.`, 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    throw new SourceAdapterError("INVALID_JSON", `${label} must be valid UTF-8 JSON.`);
  }
}
