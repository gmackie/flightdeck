import {
  assertSource,
  exactSource,
  publicFile,
  snapshotHandle,
  sourceText,
  verifyCommit,
  verifyFile,
  verifyPlan,
  verifySnapshotRecord,
} from "./snapshot.mjs";

// Called only by a trusted export workflow after authenticated Source reads.
// This verifies content/provenance bindings; it cannot prove how an input JSON
// file was obtained. The operator owns the separate deployment grant decision.
export async function verifySourceExport(input, { exportedBy, expiresAt, grantId } = {}) {
  exactSource(
    input,
    ["workspaceId", "sourceAuthority", "acquiredAt", "plan", "commit", "files"],
    "Source acquisition export",
  );
  sourceText(input.workspaceId, "export workspace", 160);
  sourceText(input.sourceAuthority, "export source authority", 512);
  sourceText(exportedBy, "export actor", 512);
  sourceText(grantId, "export grant ID", 512);
  const acquiredAt = Date.parse(input.acquiredAt);
  assertSource(
    Number.isFinite(acquiredAt) && Number.isSafeInteger(expiresAt) && expiresAt > acquiredAt,
    "INVALID_SOURCE_EXPORT",
    "An export grant needs an acquisition timestamp and later finite expiry.",
  );
  const source = await verifyPlan(input.plan, {
    repositoryId: input.plan.repositoryId,
    revision: input.plan.revision,
  });
  assertSource(
    Array.isArray(input.files) && input.files.length === source.fileCount,
    "INCOMPLETE_SOURCE",
    "Every manifest file must appear exactly once in an export.",
  );
  const byPath = new Map();
  for (const read of input.files) {
    assertSource(
      read.repositoryId === source.repositoryId &&
        read.revision === source.revision &&
        !byPath.has(read.path),
      "SOURCE_MISMATCH",
      "Export file reads must bind the same source without duplicate paths.",
      409,
    );
    byPath.set(read.path, read);
  }
  const files = [];
  for (const expected of input.plan.files) {
    const read = byPath.get(expected.path);
    assertSource(read, "INCOMPLETE_SOURCE", "A planned export file is missing.", 409);
    files.push(await verifyFile({ ...publicFile(read), content: read.content }, expected));
  }
  assertSource(
    input.commit.repositoryId === source.repositoryId,
    "SOURCE_MISMATCH",
    "Exported commit belongs to another repository.",
    409,
  );
  const commit = {
    oid: input.commit.oid,
    type: input.commit.type,
    digest: input.commit.digest,
    size: input.commit.size,
    bodyBase64: input.commit.bodyBase64,
  };
  await verifyCommit(commit, source);
  const record = {
    schemaVersion: 1,
    workspaceId: input.workspaceId,
    sourceAuthority: input.sourceAuthority,
    source,
    files: files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    commit,
    provenance: {
      kind: "native-source-acquisition",
      authorizationMode: "source-provider",
      sourceAuthority: input.sourceAuthority,
      acquiredAt: input.acquiredAt,
      exportedBy,
      exportMethod: "authenticated-native-source-acquisition",
      provenanceAuthority: "deployment-recorded-authenticated-export",
    },
  };
  await verifySnapshotRecord(record, source);
  const handle = await snapshotHandle(record);
  const grant = {
    schemaVersion: 1,
    id: grantId,
    workspaceId: input.workspaceId,
    sourceAuthority: input.sourceAuthority,
    snapshotHandle: handle,
    source,
    expiresAt,
    exportedAt: input.acquiredAt,
    exportedBy,
    exportMethod: "authenticated-native-source-acquisition",
  };
  return { snapshotHandle: handle, record, grant };
}
