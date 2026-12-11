/** Exact Source machine snapshot acquisition and verification for Runway internals.
 * Byte identity is verified here; only a configured machine service binding
 * with current Nathan/Gatekeeper grants establishes the producer authority.
 * This is not a Verify admission, source publication, or deployment clearance.
 */
export type SourceFile = {
  path: string;
  mode: "100644" | "100755";
  oid: string;
  digest: string;
  size: number;
  contentBase64: string;
};
export type ExpectedSource = {
  repositoryId: string;
  revision: string;
  treeOid: string;
  manifestDigest: string;
  authorityEpoch: string;
};
export type VerifiedFile = Omit<SourceFile, "contentBase64"> & { bytes: Uint8Array };
export type VerifiedSnapshot = {
  identity: ExpectedSource;
  files: VerifiedFile[];
  verifiedBytes: number;
  accessExpiresAt: number;
  commitBody: Uint8Array;
  provenance: "verified-machine-source-bytes";
  dispatchAuthority: false;
};
export type SourceBinding = { fetch(request: Request): Promise<Response> };
export type SourceEnv = {
  SOURCE?: SourceBinding;
  SOURCE_ORIGIN?: string;
  SOURCE_NATHAN_TOKEN?: string;
  SOURCE_GATEKEEPER_TOKEN?: string;
};

export class SourceAcquisitionError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 409) {
    super(message);
    this.name = "SourceAcquisitionError";
    this.code = code;
    this.status = status;
  }
}
function need(condition: unknown, code: string, message: string, status = 409): asserts condition {
  if (!condition) throw new SourceAcquisitionError(code, message, status);
}
const sha1 = /^[a-f0-9]{40}$/;
const sha256 = /^sha256:[a-f0-9]{64}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
function bytesHex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function concat(parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
async function hash(algo: "SHA-1" | "SHA-256", bytes: Uint8Array) {
  return bytesHex(new Uint8Array(await crypto.subtle.digest(algo, bytes as BufferSource)));
}
async function gitOid(kind: "blob" | "tree" | "commit", bytes: Uint8Array) {
  return hash("SHA-1", concat([encoder.encode(kind + " " + bytes.length + "\0"), bytes]));
}
const canonical = (value: unknown) =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
function decodeBase64(value: unknown, limit: number) {
  need(
    typeof value === "string" &&
      value.length <= Math.ceil(limit / 3) * 4 + 4 &&
      value.length % 4 === 0 &&
      /^[a-zA-Z0-9+/]*={0,2}$/.test(value),
    "source_bytes",
    "Invalid source base64 content.",
  );
  let raw: string;
  try {
    raw = atob(value);
  } catch {
    throw new SourceAcquisitionError("source_bytes", "Invalid source base64 content.");
  }
  need(raw.length <= limit, "source_limit", "Source object exceeds its byte budget.");
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
const oidBytes = (value: string) =>
  Uint8Array.from(value.match(/../g) ?? [], (pair) => parseInt(pair, 16));
function pathOK(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    encoder.encode(value).length <= 1024 &&
    !value.startsWith("/") &&
    !value.includes("\\") &&
    Array.from(value).every((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code >= 32 && code !== 127;
    }) &&
    value
      .split("/")
      .every((part) => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git")
  );
}
function shape(value: unknown, allowed: readonly string[]) {
  need(
    !!value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).every((key) => allowed.includes(key)),
    "source_schema",
    "Unexpected Source response fields.",
  );
}
async function reconstructTree(files: VerifiedFile[]) {
  type Tree = Map<string, Tree | VerifiedFile>;
  const root: Tree = new Map();
  for (const file of files) {
    let folder = root;
    const parts = file.path.split("/");
    for (const name of parts.slice(0, -1)) {
      const existing = folder.get(name);
      need(!existing || existing instanceof Map, "source_paths", "File/directory collision.");
      if (!existing) folder.set(name, new Map());
      folder = folder.get(name) as Tree;
    }
    const name = parts.at(-1)!;
    need(!folder.has(name), "source_paths", "Duplicate file or directory path.");
    folder.set(name, file);
  }
  let totalTrees = 0;
  async function visit(folder: Tree): Promise<string> {
    need(++totalTrees <= 512, "source_limit", "Source tree limit exceeded.");
    const entries: { name: string; mode: string; oid: string; sort: Uint8Array }[] = [];
    for (const [name, value] of folder) {
      const directory = value instanceof Map;
      entries.push({
        name,
        mode: directory ? "40000" : value.mode,
        oid: directory ? await visit(value) : value.oid,
        sort: encoder.encode(name + (directory ? "/" : "")),
      });
    }
    entries.sort((a, b) => {
      for (let i = 0; i < Math.min(a.sort.length, b.sort.length); i++) {
        const n = a.sort[i]! - b.sort[i]!;
        if (n) return n;
      }
      return a.sort.length - b.sort.length;
    });
    return gitOid(
      "tree",
      concat(
        entries.map((item) =>
          concat([encoder.encode(item.mode + " " + item.name + "\0"), oidBytes(item.oid)]),
        ),
      ),
    );
  }
  return visit(root);
}

/** Rejects a copied/source-spoofed payload unless it matches all pinned objects. */
export async function verifySourceMachineSnapshot(
  payload: unknown,
  expected: ExpectedSource,
  now = Date.now(),
): Promise<VerifiedSnapshot> {
  shape(expected, ["repositoryId", "revision", "treeOid", "manifestDigest", "authorityEpoch"]);
  need(
    typeof expected.repositoryId === "string" &&
      expected.repositoryId.length > 0 &&
      expected.repositoryId.length <= 240 &&
      sha1.test(expected.revision) &&
      sha1.test(expected.treeOid) &&
      sha256.test(expected.manifestDigest) &&
      typeof expected.authorityEpoch === "string" &&
      expected.authorityEpoch.length > 0,
    "source_identity",
    "Expected immutable Source identity is incomplete.",
  );
  shape(payload, ["schemaVersion", "authority", "expiresAt", "snapshot"]);
  const outer = payload as {
    schemaVersion: number;
    authority: string;
    expiresAt: number;
    snapshot: Record<string, unknown>;
  };
  need(
    outer.schemaVersion === 1 && outer.authority === "source.machine.snapshot.v1",
    "source_schema",
    "Unsupported Source machine authority.",
  );
  need(
    Number.isSafeInteger(outer.expiresAt) &&
      outer.expiresAt > now &&
      outer.expiresAt <= now + 120000,
    "source_expired",
    "Source acquisition grant is expired or too long-lived.",
  );
  shape(outer.snapshot, [
    "repositoryId",
    "revision",
    "treeOid",
    "manifestDigest",
    "authorityEpoch",
    "historyComplete",
    "fileCount",
    "totalBytes",
    "commitBodyBase64",
    "files",
  ]);
  const s = outer.snapshot;
  for (const key of [
    "repositoryId",
    "revision",
    "treeOid",
    "manifestDigest",
    "authorityEpoch",
  ] as const) {
    need(
      s[key] === expected[key],
      "source_identity",
      "Source " + key + " differs from the pinned identity.",
    );
  }
  need(
    typeof s.historyComplete === "boolean" &&
      Array.isArray(s.files) &&
      s.files.length <= 512 &&
      Number.isSafeInteger(s.fileCount) &&
      s.fileCount === s.files.length &&
      Number.isSafeInteger(s.totalBytes) &&
      (s.totalBytes as number) <= 4194304 &&
      (s.totalBytes as number) >= 0,
    "source_limit",
    "Incomplete or excessive Source snapshot.",
  );
  const files: VerifiedFile[] = [];
  let totalBytes = 0;
  const seen = new Set<string>();
  for (const raw of s.files as unknown[]) {
    shape(raw, ["path", "mode", "oid", "digest", "size", "contentBase64"]);
    const file = raw as SourceFile;
    need(
      pathOK(file.path) &&
        !seen.has(file.path) &&
        (file.mode === "100644" || file.mode === "100755") &&
        sha1.test(file.oid) &&
        sha256.test(file.digest) &&
        Number.isSafeInteger(file.size) &&
        file.size >= 0 &&
        file.size <= 262144,
      "source_file",
      "Invalid or duplicate Source file.",
    );
    seen.add(file.path);
    const bytes = decodeBase64(file.contentBase64, 262144);
    need(
      bytes.length === file.size &&
        (await gitOid("blob", bytes)) === file.oid &&
        "sha256:" + (await hash("SHA-256", bytes)) === file.digest,
      "source_bytes",
      "Source file bytes do not match Git and SHA-256.",
    );
    try {
      decoder.decode(bytes);
    } catch {
      throw new SourceAcquisitionError("source_bytes", "Source reference file is not UTF-8.");
    }
    totalBytes += bytes.length;
    need(totalBytes <= 4194304, "source_limit", "Source aggregate byte limit exceeded.");
    files.push({
      path: file.path,
      mode: file.mode,
      oid: file.oid,
      digest: file.digest,
      size: file.size,
      bytes,
    });
  }
  need(totalBytes === s.totalBytes, "source_bytes", "Source byte count changed.");
  need(
    (await reconstructTree(files)) === expected.treeOid,
    "source_tree",
    "Source Git tree is inconsistent.",
  );
  const manifest = files
    .map(({ path, mode, oid, digest, size }) => ({ path, mode, oid, digest, size }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  need(
    "sha256:" + (await hash("SHA-256", encoder.encode(canonical(manifest)))) ===
      expected.manifestDigest,
    "source_manifest",
    "Source manifest digest mismatch.",
  );
  const commitBody = decodeBase64(s.commitBodyBase64, 32768);
  need(
    (await gitOid("commit", commitBody)) === expected.revision,
    "source_commit",
    "Source commit ID mismatch.",
  );
  try {
    need(
      decoder.decode(commitBody).startsWith("tree " + expected.treeOid + "\n"),
      "source_commit",
      "Source commit describes a different tree.",
    );
  } catch (error) {
    if (error instanceof SourceAcquisitionError) throw error;
    throw new SourceAcquisitionError("source_commit", "Source commit encoding is invalid.");
  }
  need(Date.now() < outer.expiresAt, "source_expired", "Source grant expired during acquisition.");
  return {
    identity: { ...expected },
    files,
    verifiedBytes: totalBytes,
    accessExpiresAt: outer.expiresAt,
    commitBody,
    provenance: "verified-machine-source-bytes",
    dispatchAuthority: false,
  };
}

async function limitedJSON(response: Response, signal: AbortSignal): Promise<unknown> {
  need(
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ===
      "application/json",
    "source_transport",
    "Source response was not JSON.",
    503,
  );
  const reader = response.body?.getReader();
  need(reader, "source_transport", "Source returned an empty body.", 503);
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      if (signal.aborted)
        throw new SourceAcquisitionError("source_timeout", "Source acquisition timed out.", 503);
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > 8 * 1024 * 1024)
        throw new SourceAcquisitionError(
          "source_limit",
          "Source exceeded its response budget.",
          503,
        );
      parts.push(next.value);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
  try {
    return JSON.parse(decoder.decode(concat(parts)));
  } catch {
    throw new SourceAcquisitionError("source_transport", "Malformed Source JSON.", 503);
  }
}

/** Service-binding-only read. A disconnected runtime never falls back to public HTTP. */
export async function acquireSourceMachineSnapshot(
  env: SourceEnv,
  expected: ExpectedSource,
): Promise<VerifiedSnapshot> {
  const origin = env.SOURCE_ORIGIN;
  need(
    env.SOURCE &&
      origin &&
      origin.startsWith("https://") &&
      new URL(origin).origin === origin &&
      env.SOURCE_NATHAN_TOKEN &&
      env.SOURCE_GATEKEEPER_TOKEN &&
      !/[\r\n]/.test(env.SOURCE_NATHAN_TOKEN + env.SOURCE_GATEKEEPER_TOKEN),
    "source_not_connected",
    "Configure a trusted Source service binding and both machine grants.",
    503,
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const request = new Request(origin + "/api/machine/v1/acquire", {
      method: "POST",
      redirect: "manual",
      signal: controller.signal,
      headers: {
        authorization: "Bearer " + env.SOURCE_NATHAN_TOKEN,
        "x-gatekeeper-authorization": "Bearer " + env.SOURCE_GATEKEEPER_TOKEN,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        repositoryId: expected.repositoryId,
        revision: expected.revision,
        treeOid: expected.treeOid,
        manifestDigest: expected.manifestDigest,
      }),
    });
    let res: Response;
    try {
      res = await Promise.race([
        env.SOURCE!.fetch(request),
        new Promise<never>((_r, reject) => {
          controller.signal.addEventListener(
            "abort",
            () =>
              reject(
                new SourceAcquisitionError("source_timeout", "Source acquisition timed out.", 503),
              ),
            { once: true },
          );
        }),
      ]);
    } catch (error) {
      if (error instanceof SourceAcquisitionError) throw error;
      throw new SourceAcquisitionError(
        "source_unavailable",
        "Source machine service is unavailable.",
        503,
      );
    }
    need(
      res.ok && !res.redirected && (!res.url || new URL(res.url).origin === origin),
      "source_unavailable",
      "Source did not return an authorized immutable snapshot.",
      res.status === 403 ? 403 : 503,
    );
    return verifySourceMachineSnapshot(await limitedJSON(res, controller.signal), expected);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
