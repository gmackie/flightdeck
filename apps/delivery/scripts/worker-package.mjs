// Offline only. Never import build output, run migrations or read provider credentials.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import {
  manifestArtifact,
  sealFlightManifest,
  verifyFlightManifest,
} from "../../../packages/delivery/src/flight-manifest.ts";
import { canonical, digest } from "../../../packages/delivery/src/hash.ts";
import { validDigest, validId } from "../../../packages/delivery/src/plan.ts";

const configFile = "worker-package.json";
const atlasWorker = ".cloudflare/output/v1/workers/default";
const MiB = 1024 * 1024;
const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const bytesDigest = (bytes) => "sha256:" + createHash("sha256").update(bytes).digest("hex");
const json = (bytes) => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));

function requireInput(ok, reason = "Invalid Worker package input.") {
  if (!ok) throw new Error(reason);
}

function exact(value, fields) {
  requireInput(
    value &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.keys(value).length === fields.length &&
      fields.every((key) => Object.hasOwn(value, key)),
    "Expected only the reviewed fields.",
  );
}

async function directory(root, subpath = "") {
  requireInput((await lstat(root)).isDirectory(), "Expected a real directory.");
  let current = await realpath(root);
  if (subpath) {
    for (const segment of subpath.split("/")) {
      current = join(current, segment);
      requireInput((await lstat(current)).isDirectory(), "Linked directory refused.");
    }
  }
  return current;
}

async function readRegular(path, limit = MiB) {
  const info = await lstat(path);
  requireInput(info.isFile() && info.nlink === 1 && info.size <= limit, "Invalid package file.");
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat();
    requireInput(before.ino === info.ino && before.dev === info.dev && before.isFile());
    const bytes = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await handle.stat();
    requireInput(offset === info.size && after.mtimeMs === info.mtimeMs, "Package input changed.");
    return bytes.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

function inventory() {
  const files = new Map();
  const names = new Set();
  let total = 0;
  function add(path, bytes) {
    total += bytes.length;
    requireInput(total <= 128 * MiB && files.size < 4096, "Package exceeds the offline limits.");
    requireInput(!names.has(path.toLowerCase()), "Duplicate release path.");
    names.add(path.toLowerCase());
    files.set(path, bytes);
  }
  async function collect(root, group, source = false, prefix = "") {
    const entries = await readdir(root, { withFileTypes: true });
    requireInput(entries.length > 0 && entries.length <= 4096, "Empty or oversized directory.");
    for (const entry of entries) {
      const path = prefix + entry.name;
      requireInput(
        /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(entry.name) &&
          path.length <= 256 &&
          !entry.name.endsWith(".") &&
          (entry.isFile() || entry.isDirectory()),
        "Unsafe Worker input path.",
      );
      const absolute = join(root, entry.name);
      if (entry.isDirectory()) {
        requireInput(group !== "migrations");
        requireInput((await lstat(absolute)).isDirectory());
        await collect(absolute, group, source, path + "/");
        continue;
      }
      if (source && group === "modules" && (path.endsWith(".map") || path === "README.md"))
        continue;
      if (group === "modules")
        requireInput(/\.(?:m?js|wasm|txt|bin)$/.test(path), "Unsupported module.");
      if (group === "assets")
        requireInput(
          /\.(?:css|dot|html|m?js|json|md|png|svg|webmanifest|zip|woff2?|jpe?g|ico|webp|gif)$/.test(
            path,
          ) &&
            !/^(?:worker\.config|package(?:-lock)?|credentials|secrets)\.json$/i.test(entry.name),
          "Unsupported public asset.",
        );
      add(group + "/" + path, await readRegular(absolute, 32 * MiB));
    }
  }
  return { files, add, collect };
}

function binding(name, kind, target = name) {
  return { name, kind, target, access: kind === "secret" ? "read" : "read-write" };
}

async function runway(root, input) {
  const raw = await readRegular(join(root, "wrangler.jsonc"));
  // Wrangler's delivery config uses whole-line comments. Reject other JSONC syntax.
  const config = JSON.parse(raw.toString("utf8").replace(/^\s*\/\/[^\n]*/gm, ""));
  requireInput(
    config.name === "runway-delivery-staging" &&
      config.assets.directory === ".assets" &&
      config.assets.binding === "ASSETS" &&
      config.assets.run_worker_first === true,
  );
  const bindings = [
    ...config.durable_objects.bindings.map((item) => {
      exact(item, ["name", "class_name"]);
      return binding(item.name, "durable-object", item.class_name);
    }),
    ...config.services.map((item) => binding(item.binding, "service")),
    binding("SESSION_ENCRYPTION_KEY", "secret"),
  ];
  await input.collect(await directory(root, "build"), "modules", true);
  await input.collect(await directory(root, ".assets"), "assets", true);
  input.add("migrations/durable-objects.json", Buffer.from(canonical(config.migrations)));
  return {
    entrypoint: "worker.js",
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    versionMetadata: config.version_metadata?.binding ?? null,
    assets: { binding: "ASSETS", runWorkerFirst: true, notFoundHandling: "none" },
    schedules: [],
    bindings,
  };
}

async function atlas(root, input) {
  const output = await directory(root, atlasWorker);
  const config = json(await readRegular(join(output, "worker.config.json")));
  requireInput(
    ["atlas", "atlas-staging"].includes(config.name) &&
      config.manifest.type === "partial" &&
      config.manifest.mainModule === "index.js" &&
      Object.keys(config.manifest.modules).length === 0 &&
      config.env.ASSETS.type === "assets" &&
      config.env.DB.type === "d1" &&
      config.assets.runWorkerFirst === true &&
      config.assets.notFoundHandling === "single-page-application",
    "Unsupported Atlas build output.",
  );
  const bindings = [];
  for (const [name, { type }] of Object.entries(config.env)) {
    if (
      type === "text" ||
      (name === "ASSETS" && type === "assets") ||
      (name === "CF_VERSION_METADATA" && type === "version-metadata")
    )
      continue;
    requireInput(["secret", "worker", "d1"].includes(type), "Unsupported Atlas binding.");
    bindings.push(binding(name, type === "worker" ? "service" : type));
  }
  await input.collect(await directory(output, "bundle"), "modules", true);
  await input.collect(await directory(output, "assets"), "assets", true);
  await input.collect(await directory(root, "migrations"), "migrations");
  return {
    entrypoint: config.manifest.mainModule,
    compatibilityDate: config.compatibilityDate,
    compatibilityFlags: config.compatibilityFlags ?? [],
    versionMetadata: config.env.CF_VERSION_METADATA ? "CF_VERSION_METADATA" : null,
    assets: {
      binding: "ASSETS",
      runWorkerFirst: true,
      notFoundHandling: "single-page-application",
    },
    schedules: config.triggers.map((trigger) => {
      requireInput(trigger.type === "scheduled" && trigger.schedule === "* * * * *");
      return trigger.schedule;
    }),
    bindings,
  };
}

function checkMigrations(product, records, files, classes) {
  requireInput(records.length > 0, "Missing migrations.");
  if (product === "atlas") {
    for (const [i, file] of records.entries()) {
      requireInput(
        /^\d{4}_[a-z0-9_]+\.sql$/.test(file.path) &&
          Number(file.path.slice(0, 4)) === i + 1 &&
          file.size > 0,
        "Expected ordered Atlas D1 migrations.",
      );
    }
    return;
  }
  requireInput(records.length === 1 && records[0].path === "durable-objects.json");
  const steps = json(files.get("migrations/durable-objects.json"));
  const tags = new Set();
  const declared = steps.flatMap((step) => {
    exact(step, ["tag", "new_sqlite_classes"]);
    requireInput(
      validId(step.tag) &&
        !tags.has(step.tag) &&
        Array.isArray(step.new_sqlite_classes) &&
        step.new_sqlite_classes.length > 0,
      "Unexpected Durable Object migration.",
    );
    tags.add(step.tag);
    return step.new_sqlite_classes;
  });
  requireInput(
    classes.length > 0 && canonical(declared.sort()) === canonical(classes.sort()),
    "Durable Object migrations disagree with the declared classes.",
  );
}

// Keep static files and migration inputs out of the Alchemy Worker module upload.
// A content-addressed build ID binds these companion bytes to the same flight.
async function compose(product, pins, profile, files) {
  requireInput(product === "atlas" || product === "runway");
  exact(pins, ["workspaceId", "systemId", "source", "build"]);
  exact(pins.build, ["id", "recipeDigest", "toolchainDigest"]);
  requireInput(validId(pins.build.id) && !/^0+$/.test(pins.source.revision));
  const records = (group) =>
    [...files]
      .filter(([key]) => key.startsWith(group + "/"))
      .map(([key, bytes]) => ({
        path: key.slice(group.length + 1),
        size: bytes.length,
        digest: bytesDigest(bytes),
      }))
      .sort(byPath);
  const worker = records("modules");
  const assets = records("assets");
  const migrations = records("migrations");
  requireInput(
    worker.length <= 512 &&
      worker.every((f) => f.size > 0) &&
      worker.some((f) => f.path === profile.entrypoint),
    "Missing compiled Worker entrypoint.",
  );
  requireInput(
    assets.some((f) => f.path === "index.html" && f.size > 0),
    "Missing static entrypoint.",
  );
  const unitId = product;
  const isAtlas = product === "atlas";
  requireInput(
    profile.entrypoint === (isAtlas ? "index.js" : "worker.js") &&
      canonical(profile.schedules) === canonical(isAtlas ? ["* * * * *"] : []) &&
      canonical(profile.assets) ===
        canonical({
          binding: "ASSETS",
          runWorkerFirst: true,
          notFoundHandling: isAtlas ? "single-page-application" : "none",
        }),
    "Unsupported Worker profile.",
  );
  const classes = profile.bindings.filter((b) => b.kind === "durable-object").map((b) => b.target);
  if (isAtlas)
    requireInput(
      !classes.length && profile.bindings.some((b) => b.name === "DB" && b.kind === "d1"),
    );
  checkMigrations(product, migrations, files, classes);
  requireInput(
    profile.versionMetadata === null || profile.versionMetadata === "CF_VERSION_METADATA",
  );
  const release = {
    schema: "runway.worker-package/v1",
    product,
    buildId: pins.build.id,
    assets: { ...profile.assets, files: assets },
    versionMetadata: profile.versionMetadata,
    schedules: profile.schedules,
    migrations: { kind: product === "atlas" ? "d1" : "durable-object", files: migrations },
  };
  const indexFiles = worker.map(({ path, digest }) => ({
    path,
    digest,
    kind: /\.m?js$/.test(path)
      ? "esm"
      : path.endsWith(".wasm")
        ? "wasm"
        : path.endsWith(".txt")
          ? "text"
          : "data",
  }));
  // Wrangler emits one physical ESM bundle. Its DO exports share those exact bytes.
  const indexes = (classes.length ? ["worker", "module"] : ["worker"]).map((kind) => ({
    schema: "runway.artifact-index/v1",
    kind,
    entrypoint: profile.entrypoint,
    files: indexFiles,
  }));
  const bundles = await Promise.all(
    indexes.map(async (index) => ({
      id: index.kind,
      kind: index.kind,
      digest: await digest(index),
      entrypoint: index.entrypoint,
      mediaType: "application/vnd.runway.artifact-index.v1+json",
    })),
  );
  const packageName =
    product === "atlas" ? "atlas-kumo-people-engineering" : "@flightdeckhq/delivery-app";
  const components = [null, ...classes].map((name) => ({
    id: name ?? "worker",
    package: packageName,
    kind: name ? "durable-object" : "worker",
    bundleId: name ? "module" : "worker",
    unitId,
    exportName: name,
    hostComponentId: null,
  }));
  const sealed = await sealFlightManifest({
    schema: "runway.flight-manifest/v1",
    ...pins,
    build: { ...pins.build, id: await digest(release) },
    bundles,
    components,
    units: [
      {
        id: unitId,
        workerComponentId: "worker",
        componentIds: components.map((c) => c.id),
        dependsOn: [],
        compatibilityDate: profile.compatibilityDate,
        compatibilityFlags: profile.compatibilityFlags,
      },
    ],
    bindings: profile.bindings.map((b) => ({ ...b, unitId })),
  });
  return { sealed, indexes, release };
}

async function checkFiles(root, metadata, includeMetadata) {
  const folders = ["modules", "assets", "migrations"];
  const expected = includeMetadata ? [...folders, configFile] : folders;
  requireInput(
    canonical((await readdir(root)).sort()) === canonical(expected.sort()),
    "Unexpected package members.",
  );
  const input = inventory();
  for (const folder of folders) await input.collect(await directory(root, folder), folder);
  const {
    sealed: { manifest },
    release,
  } = metadata;
  const { workspaceId, systemId, source, build, bindings, units } = manifest;
  const profile = {
    ...units[0],
    entrypoint: metadata.indexes[0].entrypoint,
    bindings: bindings.map(({ unitId: _, ...binding }) => binding),
    assets: { ...release.assets },
    schedules: release.schedules,
    versionMetadata: release.versionMetadata,
  };
  delete profile.assets.files;
  const pins = { workspaceId, systemId, source, build: { ...build, id: release.buildId } };
  const rebuilt = await compose(release.product, pins, profile, input.files);
  requireInput(
    canonical(metadata) === canonical(rebuilt),
    "Worker package bytes or metadata differ.",
  );
}

/** expectedDigest must come from a trusted flight or other independent pin. */
export async function verifyWorkerPackage(folder, expectedDigest, readback) {
  requireInput(validDigest(expectedDigest), "Supply the independent artifact digest.");
  const root = await directory(folder);
  const raw = await readRegular(join(root, configFile), 4 * MiB);
  const metadata = json(raw);
  const sealed = await verifyFlightManifest(metadata.sealed);
  requireInput(
    sealed.digest === expectedDigest && raw.equals(Buffer.from(canonical(metadata))),
    "Worker package does not match the pinned flight.",
  );
  await checkFiles(root, metadata, true);
  if (readback !== undefined) await checkFiles(await directory(readback), metadata, false);
  return {
    artifact: await manifestArtifact(sealed),
    modules: metadata.indexes[0].files.length,
    assets: metadata.release.assets.files.length,
    migrations: metadata.release.migrations.files.length,
    readbackBytesCompared: readback !== undefined,
    dispatchEnabled: false,
    providerStateVerified: false,
  };
}

export async function packWorkerPackage(product, source, pins, destination) {
  requireInput(product === "runway" || product === "atlas");
  const input = inventory();
  const root = await directory(source);
  const profile = await (product === "runway" ? runway : atlas)(root, input);
  const metadata = await compose(product, pins, profile, input.files);
  const absolute = resolve(destination);
  const output = join(await realpath(dirname(absolute)), basename(absolute));
  requireInput(!output.startsWith(root + sep), "Write the package outside the build tree.");
  await mkdir(output, { mode: 0o700 });
  try {
    for (const [path, bytes] of input.files) {
      const target = join(output, path);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, bytes, { mode: 0o600, flag: "wx" });
    }
    await writeFile(join(output, configFile), canonical(metadata), { mode: 0o600, flag: "wx" });
    return await verifyWorkerPackage(output, metadata.sealed.digest);
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [command, ...args] = process.argv.slice(2);
    let result;
    if (command === "pack" && args.length === 4)
      result = await packWorkerPackage(args[0], args[1], json(await readRegular(args[2])), args[3]);
    else if (command === "verify" && [2, 3].includes(args.length))
      result = await verifyWorkerPackage(...args);
    else throw new Error();
    console.log(JSON.stringify({ ...result, artifact: result.artifact.digest }));
  } catch {
    console.error("Worker package check failed. Check the build, release pins and exact payloads.");
    process.exitCode = 1;
  }
}
