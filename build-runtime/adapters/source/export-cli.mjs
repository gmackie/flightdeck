#!/usr/bin/env node
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { verifySourceExport } from "./export-record.mjs";
import {
  assertSource,
  canonicalSource,
  hashBytes,
  MAX_SNAPSHOT_RECORD_BYTES,
} from "./snapshot.mjs";

async function immutableWrite(path, value) {
  const encoded = canonicalSource(value) + "\n";
  try {
    await writeFile(path, encoded, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    assertSource(
      (await readFile(path, "utf8")) === encoded,
      "EXPORT_EXISTS",
      "An output exists with different content; choose a new export directory.",
      409,
    );
  }
}
export async function exportMain(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    assertSource(
      ["--input", "--output", "--expires-at", "--exported-by", "--grant-id"].includes(key) &&
        args[i + 1] &&
        !Object.hasOwn(options, key),
      "USAGE",
      "Use --input FILE --output DIRECTORY --expires-at ISO --exported-by ACTOR --grant-id ID.",
    );
    options[key] = args[i + 1];
  }
  assertSource(Object.keys(options).length === 5, "USAGE", "All five export options are required.");
  const path = resolve(options["--input"]),
    info = await stat(path);
  assertSource(
    info.isFile() && info.size <= MAX_SNAPSHOT_RECORD_BYTES + 2 * 1024 * 1024,
    "SOURCE_LIMIT",
    "Source export exceeds the bounded input size.",
    413,
  );
  const raw = await readFile(path);
  assertSource(
    raw.length <= MAX_SNAPSHOT_RECORD_BYTES + 2 * 1024 * 1024,
    "SOURCE_LIMIT",
    "Source export grew beyond its input bound.",
    413,
  );
  const input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  const result = await verifySourceExport(input, {
    exportedBy: options["--exported-by"],
    expiresAt: Date.parse(options["--expires-at"]),
    grantId: options["--grant-id"],
  });
  const output = resolve(options["--output"]);
  await mkdir(output, { recursive: true });
  await immutableWrite(join(output, "source-qualification-snapshot.json"), result.record);
  await immutableWrite(join(output, "source-qualification-grant.json"), result.grant);
  const manifest = {
    schemaVersion: 1,
    inputDigest: await hashBytes(raw),
    snapshotHandle: result.snapshotHandle,
    workspaceId: result.record.workspaceId,
    sourceAuthority: result.record.sourceAuthority,
    source: result.record.source,
    grantId: result.grant.id,
    expiresAt: result.grant.expiresAt,
    authorizationMode: "retained-export-grant",
    currentNativeAuthorizationObserved: false,
  };
  await immutableWrite(join(output, "source-qualification-manifest.json"), manifest);
  return manifest;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(await exportMain(process.argv.slice(2)), null, 2));
  } catch (error) {
    console.error(
      JSON.stringify({ error: { code: error.code || "EXPORT_FAILED", message: error.message } }),
    );
    process.exitCode = 1;
  }
}
