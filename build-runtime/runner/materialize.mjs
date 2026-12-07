import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { verifySnapshotRecord, snapshotHandle, sourcePath } from "../adapters/source/snapshot.mjs";
import { requireRunner } from "./protocol.mjs";

export async function materializeSnapshot(
  record,
  submission,
  destination,
  { assertActive = () => {} } = {},
) {
  await verifySnapshotRecord(record, submission.spec.source);
  requireRunner(
    record.workspaceId === submission.workspaceId &&
      (await snapshotHandle(record)) === submission.snapshotHandle,
    "SOURCE_MISMATCH",
    "Snapshot workspace or immutable handle does not match the admitted input.",
    409,
  );
  await assertActive();
  const parent = path.dirname(path.resolve(destination));
  await mkdir(parent, { recursive: true, mode: 0o755 });
  requireRunner(
    (await realpath(parent)) === parent,
    "UNSAFE_WORKSPACE",
    "Workspace parent may not contain symlinks.",
  );
  try {
    await lstat(destination);
    throw new Error("exists");
  } catch (error) {
    requireRunner(
      error.code === "ENOENT",
      "WORKSPACE_EXISTS",
      "A source workspace cannot be overwritten.",
      409,
    );
  }
  const staging = path.join(parent, `.source-${randomUUID()}`);
  await mkdir(staging, { mode: 0o755 });
  const directories = new Set([staging]);
  try {
    for (const file of record.files) {
      await assertActive();
      sourcePath(file.path);
      const parts = file.path.split("/");
      let directory = staging;
      for (const segment of parts.slice(0, -1)) {
        directory = path.join(directory, segment);
        if (!directories.has(directory)) {
          await mkdir(directory, { mode: 0o755 });
          directories.add(directory);
        }
      }
      const fd = await open(
        path.join(staging, file.path),
        constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
        0o600,
      );
      try {
        await fd.writeFile(file.content, "utf8");
        await fd.sync();
      } finally {
        await fd.close();
      }
      await chmod(path.join(staging, file.path), file.mode === "100755" ? 0o555 : 0o444);
    }
    for (const directory of [...directories].sort((a, b) => b.length - a.length))
      await chmod(directory, 0o555);
    await assertActive();
    await rename(staging, destination);
    return { root: destination, source: record.source, snapshotHandle: submission.snapshotHandle };
  } catch (error) {
    for (const directory of directories) await chmod(directory, 0o755).catch(() => {});
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}
