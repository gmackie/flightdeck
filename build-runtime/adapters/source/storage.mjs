import {
  assertSource,
  canonicalSource,
  exactSource,
  hashSource,
  MAX_SNAPSHOT_RECORD_BYTES,
  publicFile,
  readJsonBounded,
  snapshotHandle,
  sourceText,
  validateSnapshotHandle,
  validateSourceIdentity,
  verifySnapshotRecord,
} from "./snapshot.mjs";

export function createR2SnapshotStore({ bucket, prefix = "flightdeck/source-snapshots/v1/" } = {}) {
  assertSource(
    typeof prefix === "string" && /^[a-z0-9][a-z0-9/_-]{0,120}\/$/.test(prefix),
    "SNAPSHOT_CONFIGURATION",
    "Snapshot storage prefix is invalid.",
    503,
  );
  function requireBucket() {
    assertSource(
      bucket && typeof bucket.get === "function" && typeof bucket.put === "function",
      "SNAPSHOT_STORAGE_UNCONFIGURED",
      "Private retained snapshot storage is unavailable.",
      503,
    );
  }
  const key = (handle) => prefix + validateSnapshotHandle(handle).split(":").at(-1) + ".json";
  async function get(handle) {
    requireBucket();
    const object = await bucket.get(key(handle));
    if (!object) return null;
    assertSource(
      Number.isSafeInteger(object.size) && object.size <= MAX_SNAPSHOT_RECORD_BYTES,
      "SOURCE_LIMIT",
      "Retained snapshot exceeds its serialized byte bound.",
      413,
    );
    const record = await readJsonBounded(
      object.body,
      MAX_SNAPSHOT_RECORD_BYTES,
      "retained snapshot",
    );
    assertSource(
      (await snapshotHandle(record)) === handle,
      "SOURCE_CORRUPT",
      "Retained snapshot does not match its immutable handle.",
      409,
    );
    return record;
  }
  return Object.freeze({
    get,
    async put(handle, record) {
      requireBucket();
      validateSnapshotHandle(handle);
      await verifySnapshotRecord(record);
      assertSource(
        (await snapshotHandle(record)) === handle,
        "SOURCE_MISMATCH",
        "Snapshot handle does not bind these bytes.",
        409,
      );
      const before = await get(handle);
      if (before) return;
      const encoded = canonicalSource(record);
      // Every writer computes and verifies this content-derived key. Concurrent
      // writes of this same key contain identical bytes; no mutable alias exists.
      await bucket.put(key(handle), encoded, {
        httpMetadata: { contentType: "application/json", cacheControl: "private, no-store" },
      });
      const retained = await get(handle);
      assertSource(
        retained && (await hashSource(retained)) === (await hashSource(record)),
        "SNAPSHOT_STORAGE_UNAVAILABLE",
        "Snapshot write has no matching durable readback.",
        503,
      );
    },
  });
}

// An export grant authorizes a retained copy in this deployment. It is not a
// native Source session and does not claim to observe native Source revocation.
// getGrants may read a deployment-owned current registry to revoke a grant.
export function createRetainedSourceProvider({
  workspaceId,
  authority,
  snapshots,
  grants,
  getGrants,
  clock = Date.now,
} = {}) {
  let cached = null; // At most one verified bounded immutable bundle per instance.
  async function selected(repositoryId, revision) {
    assertSource(
      typeof workspaceId === "string" && typeof authority === "string" && snapshots?.get,
      "RETAINED_SOURCE_UNCONFIGURED",
      "Retained Source provider is unconfigured.",
      503,
    );
    assertSource(
      /^[a-f0-9]{40}$/.test(revision),
      "PINNED_SOURCE_REQUIRED",
      "Retained exports require an exact commit; mutable refs are unavailable.",
      409,
    );
    const current = getGrants ? await getGrants() : grants;
    assertSource(
      Array.isArray(current) && current.length <= 64,
      "RETAINED_SOURCE_UNCONFIGURED",
      "A bounded trusted export-grant registry is required.",
      503,
    );
    const matches = current.filter(
      (grant) =>
        grant.workspaceId === workspaceId &&
        grant.source?.repositoryId === repositoryId &&
        grant.source?.revision === revision,
    );
    assertSource(
      matches.length === 1,
      "SOURCE_EXPORT_NOT_AUTHORIZED",
      "No unique retained-export grant authorizes this source.",
      403,
    );
    const grant = JSON.parse(canonicalSource(matches[0]));
    exactSource(
      grant,
      [
        "schemaVersion",
        "id",
        "workspaceId",
        "sourceAuthority",
        "snapshotHandle",
        "source",
        "expiresAt",
        "exportedAt",
        "exportedBy",
        "exportMethod",
      ],
      "retained export grant",
    );
    assertSource(
      grant.schemaVersion === 1 &&
        grant.workspaceId === workspaceId &&
        Number.isSafeInteger(grant.expiresAt) &&
        grant.expiresAt > clock(),
      "SOURCE_EXPORT_EXPIRED",
      "Retained-export authorization expired or was revoked.",
      403,
    );
    for (const field of ["id", "sourceAuthority", "exportedBy"])
      sourceText(grant[field], `grant.${field}`, 512);
    assertSource(
      typeof grant.exportedAt === "string" &&
        Number.isFinite(Date.parse(grant.exportedAt)) &&
        Date.parse(grant.exportedAt) < grant.expiresAt &&
        grant.exportMethod === "authenticated-native-source-acquisition",
      "INVALID_SOURCE_EXPORT",
      "A retained export requires recorded native Source acquisition provenance.",
      409,
    );
    validateSourceIdentity(grant.source);
    validateSnapshotHandle(grant.snapshotHandle);
    if (cached?.handle !== grant.snapshotHandle) {
      const record = await snapshots.get(grant.snapshotHandle);
      assertSource(
        record,
        "SOURCE_EXPORT_MISSING",
        "The authorized retained snapshot is unavailable.",
        503,
      );
      await verifySnapshotRecord(record, grant.source);
      assertSource(
        (await snapshotHandle(record)) === grant.snapshotHandle &&
          record.workspaceId === workspaceId &&
          record.sourceAuthority === grant.sourceAuthority &&
          record.provenance.authorizationMode === "source-provider",
        "INVALID_SOURCE_EXPORT",
        "Retained export does not match its authorized original Source acquisition.",
        409,
      );
      cached = { handle: grant.snapshotHandle, record: JSON.parse(canonicalSource(record)) };
    }
    assertSource(
      canonicalSource(cached.record.source) === canonicalSource(grant.source) &&
        cached.record.sourceAuthority === grant.sourceAuthority,
      "INVALID_SOURCE_EXPORT",
      "Grant source identity does not match the retained copy.",
      409,
    );
    // Check expiry again after storage awaits. Content caching cannot extend a grant.
    assertSource(
      grant.expiresAt > clock(),
      "SOURCE_EXPORT_EXPIRED",
      "Retained-export authorization expired.",
      403,
    );
    return { grant, record: cached.record };
  }
  return Object.freeze({
    describe() {
      return {
        kind: "retained-source-export",
        authority,
        nativeSourceConnected: false,
        authorizationMode: "retained-export-grant",
        currentNativeAuthorizationObserved: false,
      };
    },
    async provenance({ repositoryId, revision }) {
      const { grant, record } = await selected(repositoryId, revision);
      return {
        kind: "retained-source-export",
        authorizationMode: "retained-export-grant",
        sourceAuthority: grant.sourceAuthority,
        sourceSnapshotHandle: grant.snapshotHandle,
        grantId: grant.id,
        grantExpiresAt: grant.expiresAt,
        exportedAt: grant.exportedAt,
        exportedBy: grant.exportedBy,
        exportMethod: grant.exportMethod,
        provenanceAuthority: "deployment-recorded",
        original: record.provenance,
      };
    },
    async dispatch(operation, args) {
      assertSource(
        ["acquire_plan", "file_read", "file_stat", "git_object_read"].includes(operation),
        "SOURCE_OPERATION_UNSUPPORTED",
        "Retained Source exposes only pinned acquisition reads.",
        422,
      );
      const revision = operation === "git_object_read" ? args.oid : args.revision;
      const { record } = await selected(args.repositoryId, revision);
      if (operation === "acquire_plan") {
        exactSource(args, ["repositoryId", "revision", "paths"], "retained acquire request");
        assertSource(
          Array.isArray(args.paths) && args.paths.length === 0,
          "INCOMPLETE_SOURCE",
          "Only complete retained snapshots are supported.",
        );
        return {
          repositoryId: record.source.repositoryId,
          revision: record.source.revision,
          treeOid: record.source.treeOid,
          manifestDigest: record.source.manifestDigest,
          paths: [],
          files: record.files.map(publicFile),
          selectedCount: record.source.fileCount,
          totalFiles: record.source.fileCount,
          selectedBytes: record.source.totalBytes,
          totalBytes: record.source.totalBytes,
          completeSnapshot: true,
          missingPaths: [],
          mode: "full-snapshot",
          historyComplete: false,
          dependencyClosure:
            "Complete retained snapshot; external build dependencies are separate.",
        };
      }
      if (operation === "git_object_read") {
        exactSource(args, ["repositoryId", "oid"], "retained commit request");
        return { repositoryId: record.source.repositoryId, ...record.commit };
      }
      exactSource(args, ["repositoryId", "revision", "path"], "retained file request");
      const file = record.files.find((item) => item.path === args.path);
      assertSource(
        file,
        "SOURCE_FILE_NOT_FOUND",
        "Path is absent from the authorized retained snapshot.",
        404,
      );
      return {
        repositoryId: record.source.repositoryId,
        revision: record.source.revision,
        ...publicFile(file),
        ...(operation === "file_read"
          ? { content: file.content }
          : { authorization: "retained-export-grant/v1" }),
      };
    },
  });
}
