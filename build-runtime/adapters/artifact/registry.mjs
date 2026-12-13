import { canonical, DomainError, digest, exact, identifier, sha256 } from "../../src/core.mjs";

export const ARTIFACT_LIMITS = Object.freeze({
  files: 64,
  fileBytes: 4 * 1024 * 1024,
  totalBytes: 8 * 1024 * 1024,
});
const BINDINGS = [
  "workspaceId",
  "buildId",
  "attemptId",
  "specDigest",
  "sourceManifestDigest",
  "recipeDigest",
];
const KINDS = new Set(["artifact", "bep", "profile", "junit", "log", "command"]);
const HANDLE = /^manifest:sha256:([a-f0-9]{64})$/;
const fail = (code, message, status = 409) => {
  throw new DomainError(code, message, status);
};
const assert = (value, code, message, status) => {
  if (!value) fail(code, message, status);
};

async function bytesDigest(bytes) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return (
    "sha256:" +
    [...new Uint8Array(hash)].map((value) => value.toString(16).padStart(2, "0")).join("")
  );
}
function filePath(path) {
  assert(
    typeof path === "string" &&
      path.length > 0 &&
      new TextEncoder().encode(path).byteLength <= 1024 &&
      [...path].every((character) => {
        const code = character.charCodeAt(0);
        return character !== "\\" && code > 0x1f && code !== 0x7f;
      }) &&
      path === path.normalize("NFC") &&
      path.split("/").every((part) => part && part !== "." && part !== ".."),
    "INVALID_ARTIFACT_PATH",
    "Artifact paths must be bounded normalized relative paths.",
    400,
  );
  return path;
}
function metadata(file) {
  filePath(file.path);
  digest(file.digest, "file.digest");
  assert(
    Number.isSafeInteger(file.size) && file.size >= 0 && file.size <= ARTIFACT_LIMITS.fileBytes,
    "ARTIFACT_LIMIT",
    "Artifact file exceeds the byte limit.",
    413,
  );
  assert(KINDS.has(file.kind), "INVALID_ARTIFACT_KIND", "Unknown evidence or artifact kind.", 400);
  return { path: file.path, digest: file.digest, size: file.size, kind: file.kind };
}
function decode(file) {
  assert(
    typeof file.contentBase64 === "string" &&
      file.contentBase64.length <= 4 * Math.ceil(ARTIFACT_LIMITS.fileBytes / 3) &&
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.contentBase64),
    "INVALID_ARTIFACT_BYTES",
    "Artifact content must use bounded canonical base64.",
    400,
  );
  const raw = atob(file.contentBase64);
  assert(
    btoa(raw) === file.contentBase64,
    "INVALID_ARTIFACT_BYTES",
    "Non-canonical base64 is not accepted.",
    400,
  );
  return Uint8Array.from(raw, (value) => value.charCodeAt(0));
}
function bindings(value, workspaceId) {
  for (const field of ["workspaceId", "buildId", "attemptId"]) identifier(value[field], field);
  for (const field of ["specDigest", "sourceManifestDigest", "recipeDigest"])
    digest(value[field], field);
  assert(
    value.workspaceId === workspaceId,
    "WORKSPACE_MISMATCH",
    "Artifact registry belongs to a different workspace.",
    403,
  );
  return Object.fromEntries(BINDINGS.map((field) => [field, value[field]]));
}
function manifestMetadata(value, workspaceId) {
  exact(value, ["schemaVersion", ...BINDINGS, "files"], "artifact manifest");
  assert(
    value.schemaVersion === 1,
    "ARTIFACT_VERSION",
    "Unsupported artifact manifest version.",
    400,
  );
  const owner = bindings(value, workspaceId);
  assert(
    Array.isArray(value.files) &&
      value.files.length > 0 &&
      value.files.length <= ARTIFACT_LIMITS.files,
    "ARTIFACT_LIMIT",
    "Artifact manifest must contain a bounded nonempty file list.",
    413,
  );
  const files = value.files.map((file) => {
    exact(file, ["path", "digest", "size", "kind"], "artifact file metadata");
    return metadata(file);
  });
  assert(
    new Set(files.map((file) => file.path)).size === files.length,
    "ARTIFACT_PATH_CONFLICT",
    "Duplicate artifact paths are not allowed.",
    400,
  );
  assert(
    files.reduce((total, file) => total + file.size, 0) <= ARTIFACT_LIMITS.totalBytes,
    "ARTIFACT_LIMIT",
    "Artifact manifest exceeds its total byte limit.",
    413,
  );
  assert(
    files.some((file) => file.kind === "bep") && files.some((file) => file.kind === "command"),
    "ARTIFACT_EVIDENCE_MISSING",
    "BEP and actual command evidence are required.",
    409,
  );
  const ordered = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifest = { schemaVersion: 1, ...owner, files: ordered };
  assert(
    new TextEncoder().encode(canonical(manifest)).byteLength <= 128 * 1024,
    "ARTIFACT_LIMIT",
    "Canonical artifact metadata exceeds its readback byte limit.",
    413,
  );
  return manifest;
}

// This is a trusted internal adapter. Do not publish it as an unauthenticated
// Worker route. Public callers must pass through the workspace authorization layer.
// Every object key is content-derived and workspace scoped. No mutable aliases,
// signed public URLs, executable upload hooks, or guest storage credentials exist.
export function createArtifactRegistry({
  workspaceId,
  bucket,
  authority = "flightdeck-build-artifacts",
} = {}) {
  identifier(workspaceId, "artifact workspaceId");
  identifier(authority, "artifact authority");
  assert(
    bucket?.get && bucket?.put,
    "ARTIFACT_STORAGE_UNCONFIGURED",
    "Private artifact storage is required.",
    503,
  );
  const prefix = `flightdeck/artifacts/v1/${workspaceId}/`;
  const blobKey = (hash) => prefix + "blobs/" + hash.slice(7);
  const manifestKey = (handle) => {
    const match = HANDLE.exec(handle);
    assert(match, "INVALID_MANIFEST_HANDLE", "An immutable manifest handle is required.", 400);
    return prefix + "manifests/" + match[1] + ".json";
  };
  const receiptKey = (handle) => manifestKey(handle).replace("/manifests/", "/registered/");
  async function readBytes(key, limit) {
    const object = await bucket.get(key);
    assert(object, "ARTIFACT_MISSING", "Required retained artifact bytes are unavailable.", 503);
    assert(
      Number.isSafeInteger(object.size) && object.size >= 0 && object.size <= limit,
      "ARTIFACT_LIMIT",
      "Retained object exceeds its byte limit.",
      413,
    );
    const bytes = new Uint8Array(await object.arrayBuffer());
    assert(
      bytes.byteLength === object.size && bytes.byteLength <= limit,
      "ARTIFACT_CORRUPT",
      "Retained object length does not match storage metadata.",
    );
    return bytes;
  }
  async function readJson(key, limit = 128 * 1024) {
    try {
      return JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(await readBytes(key, limit)),
      );
    } catch (error) {
      if (error instanceof DomainError) throw error;
      fail("ARTIFACT_CORRUPT", "Retained artifact metadata is invalid.");
    }
  }
  async function verifyManifest(handle, expected) {
    const raw = await readJson(manifestKey(handle));
    const manifest = manifestMetadata(raw, workspaceId);
    assert(
      canonical(raw) === canonical(manifest) && `manifest:${await sha256(manifest)}` === handle,
      "ARTIFACT_CORRUPT",
      "Retained manifest does not match its immutable identity.",
    );
    assert(
      canonical(bindings(manifest, workspaceId)) === canonical(expected),
      "ARTIFACT_BINDING_MISMATCH",
      "Manifest is bound to another build, attempt, source, or recipe.",
    );
    for (const file of manifest.files) {
      const bytes = await readBytes(blobKey(file.digest), ARTIFACT_LIMITS.fileBytes);
      assert(
        bytes.byteLength === file.size && (await bytesDigest(bytes)) === file.digest,
        "ARTIFACT_CORRUPT",
        "Retained file bytes do not match their manifest digest.",
      );
    }
    return manifest;
  }
  function receipt(manifest, handle) {
    const hash = handle.slice("manifest:".length);
    return {
      registered: true,
      buildId: manifest.buildId,
      attemptId: manifest.attemptId,
      specDigest: manifest.specDigest,
      artifact: {
        digest: hash,
        buildRecipeDigest: manifest.recipeDigest,
        sourceTreeDigest: manifest.sourceManifestDigest,
        manifestRef: {
          workspaceId,
          authority,
          kind: "build-artifact-manifest",
          id: "manifest_" + hash.slice(7),
          revision: hash,
        },
      },
    };
  }
  const api = {
    async stage(input) {
      exact(input, [...BINDINGS, "files"], "artifact stage request");
      const owner = bindings(input, workspaceId);
      assert(
        Array.isArray(input.files) &&
          input.files.length > 0 &&
          input.files.length <= ARTIFACT_LIMITS.files,
        "ARTIFACT_LIMIT",
        "Artifact file count exceeds its bound.",
        413,
      );
      const manifest = manifestMetadata(
        {
          schemaVersion: 1,
          ...owner,
          files: input.files.map((file) => {
            exact(file, ["path", "digest", "size", "kind", "contentBase64"], "artifact stage file");
            return metadata(file);
          }),
        },
        workspaceId,
      );
      // Validate the complete request before any write, including all actual bytes.
      const uploads = [];
      for (const file of input.files) {
        const bytes = decode(file);
        assert(
          bytes.byteLength === file.size && (await bytesDigest(bytes)) === file.digest,
          "ARTIFACT_DIGEST_MISMATCH",
          "Uploaded file bytes do not match their declared size and digest.",
        );
        uploads.push({ file, bytes });
      }
      for (const { file, bytes } of uploads) {
        await bucket.put(blobKey(file.digest), bytes, {
          httpMetadata: {
            contentType: "application/octet-stream",
            cacheControl: "private, no-store",
          },
          sha256: file.digest.slice(7),
        });
      }
      const handle = `manifest:${await sha256(manifest)}`;
      await bucket.put(manifestKey(handle), canonical(manifest), {
        httpMetadata: { contentType: "application/json", cacheControl: "private, no-store" },
      });
      await verifyManifest(handle, owner);
      return { staged: true, manifestHandle: handle };
    },
    async finalize(input) {
      exact(input, [...BINDINGS, "manifestHandle"], "artifact finalize request");
      const manifest = await verifyManifest(input.manifestHandle, bindings(input, workspaceId));
      const registered = receipt(manifest, input.manifestHandle);
      await bucket.put(receiptKey(input.manifestHandle), canonical(registered), {
        httpMetadata: { contentType: "application/json", cacheControl: "private, no-store" },
      });
      assert(
        canonical(await readJson(receiptKey(input.manifestHandle))) === canonical(registered),
        "ARTIFACT_REGISTRATION_UNCONFIRMED",
        "Artifact registration has no matching durable readback.",
        503,
      );
      return registered;
    },
    async read(input) {
      exact(input, [...BINDINGS, "manifestHandle"], "artifact read request");
      const manifest = await verifyManifest(input.manifestHandle, bindings(input, workspaceId));
      const registered = receipt(manifest, input.manifestHandle);
      assert(
        canonical(await readJson(receiptKey(input.manifestHandle))) === canonical(registered),
        "ARTIFACT_REGISTRATION_UNCONFIRMED",
        "Artifact is not durably registered.",
        503,
      );
      return { ...registered, manifest };
    },
    async fetch(request) {
      try {
        const paths = {
          "/v1/manifests/stage": "stage",
          "/v1/manifests/finalize": "finalize",
          "/v1/manifests/read": "read",
        };
        const action = paths[new URL(request.url).pathname];
        assert(
          request.method === "POST" && action,
          "NOT_FOUND",
          "Artifact route is unavailable.",
          404,
        );
        assert(
          request.headers.get("content-type")?.includes("application/json"),
          "CONTENT_TYPE",
          "Expected JSON.",
          415,
        );
        const maxBytes = action === "stage" ? 12 * 1024 * 1024 : 128 * 1024;
        const reader = request.body?.getReader();
        assert(reader, "INVALID_JSON", "Expected JSON request body.", 400);
        const parts = [];
        let length = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > maxBytes) {
            await reader.cancel();
            fail("BODY_TOO_LARGE", "Artifact request exceeds its bound.", 413);
          }
          parts.push(value);
        }
        const bytes = new Uint8Array(length);
        let offset = 0;
        for (const part of parts) {
          bytes.set(part, offset);
          offset += part.length;
        }
        let input;
        try {
          input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        } catch {
          fail("INVALID_JSON", "Invalid JSON request.", 400);
        }
        return Response.json(await api[action](input), {
          headers: { "cache-control": "no-store" },
        });
      } catch (error) {
        return Response.json(
          {
            error: {
              code: error.code || "ARTIFACT_STORAGE_ERROR",
              message:
                error instanceof DomainError ? error.message : "Artifact storage operation failed.",
            },
          },
          {
            status: error instanceof DomainError ? error.status : 503,
            headers: { "cache-control": "no-store" },
          },
        );
      }
    },
  };
  return Object.freeze(api);
}
