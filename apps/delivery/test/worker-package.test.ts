import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  manifestArtifact,
  verifyFlightManifest,
} from "../../../packages/delivery/src/flight-manifest.ts";
import { canonical, digest } from "../../../packages/delivery/src/hash.ts";
import { packWorkerPackage, verifyWorkerPackage } from "../scripts/worker-package.mjs";

const h = (c: string) => "sha256:" + c.repeat(64);
const pins = {
  workspaceId: "fixture",
  systemId: "example",
  source: { repositoryId: "repo", revision: "f".repeat(40), treeDigest: h("a") },
  build: { id: "build", recipeDigest: h("b"), toolchainDigest: h("c") },
};
const privateField = "synthetic-do-not-log";
const packageFile = "worker-package.json";
const script = fileURLToPath(new URL("../scripts/worker-package.mjs", import.meta.url));

async function put(root: string, path: string, data: string | Buffer) {
  const target = join(root, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, data);
}

async function fixture(t: TestContext, product: "atlas" | "runway") {
  const dir = await mkdtemp(join(tmpdir(), "worker-package-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, product);
  const out = join(dir, "release");
  const atlas = product === "atlas";
  const output = atlas ? join(root, ".cloudflare/output/v1/workers/default") : root;
  const assets = join(output, atlas ? "assets" : ".assets");
  const modules = join(output, atlas ? "bundle" : "build");
  const main = atlas ? "index.js" : "worker.js";
  await put(
    modules,
    main,
    'throw new Error("do not evaluate"); export default {}; export class Store {}',
  );
  await put(modules, main + ".map", privateField);
  await put(modules, "chunk.mjs", "export const value = 1;");
  await put(assets, "nested/icon.png", Buffer.from([0, 42, 255]));
  await put(assets, "index.html", "<p>Ready</p>");
  if (atlas) {
    await put(
      output,
      "worker.config.json",
      JSON.stringify({
        name: "atlas-staging",
        compatibilityDate: "2026-12-06",
        env: {
          DB: { type: "d1", name: privateField },
          ASSETS: { type: "assets" },
          CF_VERSION_METADATA: { type: "version-metadata" },
          CONFIG: { type: "text", value: privateField },
          NATHAN: { type: "worker", worker: privateField },
          SESSION_ENCRYPTION_KEY: { type: "secret" },
        },
        manifest: { type: "partial", mainModule: "index.js", modules: {} },
        assets: { runWorkerFirst: true, notFoundHandling: "single-page-application" },
        triggers: [{ type: "scheduled", schedule: "* * * * *" }],
      }),
    );
    await put(root, "migrations/0002_index.sql", "CREATE INDEX i ON demo(x);\n");
    await put(root, "migrations/0001_base.sql", "CREATE TABLE demo(x);\n");
  } else {
    await put(
      root,
      "wrangler.jsonc",
      JSON.stringify({
        name: "runway-delivery-staging",
        compatibility_date: "2026-11-24",
        compatibility_flags: ["nodejs_compat"],
        assets: { directory: ".assets", binding: "ASSETS", run_worker_first: true },
        durable_objects: { bindings: [{ name: "STORE", class_name: "Store" }] },
        services: [{ binding: "NATHAN", service: privateField }],
        vars: { PRIVATE: privateField },
        migrations: [{ tag: "v1", new_sqlite_classes: ["Store"] }],
      }).replace('{"name"', '{\n // Worker profile\n"name"'),
    );
    await put(modules, "README.md", privateField);
  }
  return {
    dir,
    root,
    out,
    main,
    assets,
    modules,
    pack: (dest = out) => packWorkerPackage(product, root, pins, dest),
  };
}

for (const product of ["atlas", "runway"] as const) {
  test(
    product + " seals reproducible private packages and uses the flight Artifact contract",
    async (t) => {
      const { out, dir, modules, pack, main } = await fixture(t, product);
      const result = await pack();
      assert.equal(result.dispatchEnabled, false);
      assert.equal(result.providerStateVerified, false);
      assert.equal(result.readbackBytesCompared, false);
      const raw = await readFile(join(out, packageFile), "utf8");
      const metadata = JSON.parse(raw);
      assert.equal(raw, canonical(metadata));
      assert.ok(!raw.includes(privateField) && !raw.includes(dir));
      assert.deepEqual(
        await manifestArtifact(await verifyFlightManifest(metadata.sealed)),
        result.artifact,
      );
      assert.equal(metadata.sealed.manifest.build.id, await digest(metadata.release));
      assert.equal(result.artifact.buildRecipeDigest, pins.build.recipeDigest);
      assert.equal(result.artifact.sourceTreeDigest, pins.source.treeDigest);
      assert.deepEqual((await readdir(join(out, "modules"))).sort(), ["chunk.mjs", main]);
      assert.deepEqual(
        await readFile(join(out, "assets/nested/icon.png")),
        Buffer.from([0, 42, 255]),
      );
      assert.equal((await stat(join(out, packageFile))).mode & 0o077, 0);
      assert.equal((await stat(out)).mode & 0o077, 0);
      assert.equal(metadata.indexes.length, product === "atlas" ? 1 : 2);
      for (const index of metadata.indexes) {
        assert.equal(index.schema, "runway.artifact-index/v1");
        const bundle = metadata.sealed.manifest.bundles.find(
          (b: { kind: string }) => b.kind === index.kind,
        );
        assert.equal(bundle.digest, await digest(index));
        assert.equal(index.entrypoint, main);
      }
      await put(modules, main + ".map", "different map");
      const other = join(dir, "second");
      assert.deepEqual(await pack(other), result);
      assert.equal(await readFile(join(other, packageFile), "utf8"), raw);
      await assert.rejects(pack());
      await assert.rejects(verifyWorkerPackage(out, h("4")));
      await assert.rejects(verifyWorkerPackage(out, ""));
      assert.deepEqual(await verifyWorkerPackage(out, result.artifact.digest), result);
    },
  );
}

test("asset, module, SQL and provenance changes each require a new artifact", async (t) => {
  const { pack, root, dir, main, assets, modules } = await fixture(t, "atlas");
  const original = (await pack()).artifact.digest;
  let i = 0;
  const destination = () => join(dir, "change-" + ++i);
  for (const file of [
    join(assets, "index.html"),
    join(modules, main),
    join(root, "migrations/0001_base.sql"),
  ]) {
    const initial = await readFile(file);
    await writeFile(file, Buffer.concat([initial, Buffer.from("\n")]));
    assert.notEqual((await pack(destination())).artifact.digest, original);
    await writeFile(file, initial);
  }
  for (const override of [
    { workspaceId: "different" },
    { systemId: "other" },
    { source: { ...pins.source, revision: "b".repeat(40) } },
    { build: { ...pins.build, id: "other-build" } },
    { build: { ...pins.build, toolchainDigest: h("f") } },
  ]) {
    const changed = await packWorkerPackage("atlas", root, { ...pins, ...override }, destination());
    assert.notEqual(changed.artifact.digest, original);
  }
});

test("readback requires every file and exact path, rejects drift, and conveys no authority", async (t) => {
  const { dir, out, pack, main } = await fixture(t, "runway");
  const { artifact } = await pack();
  const readback = join(dir, "readback");
  const compare = () => verifyWorkerPackage(out, artifact.digest, readback);
  for (const name of ["modules", "assets", "migrations"])
    await cp(join(out, name), join(readback, name), { recursive: true });
  const summary = await compare();
  assert.equal(summary.readbackBytesCompared, true);
  assert.equal(summary.providerStateVerified, false);
  assert.equal(summary.dispatchEnabled, false);
  for (const relative of [
    "modules/" + main,
    "assets/index.html",
    "migrations/durable-objects.json",
  ]) {
    const path = join(readback, relative);
    const bytes = await readFile(path);
    await writeFile(path, "different");
    await assert.rejects(compare());
    await rm(path);
    await assert.rejects(compare());
    await writeFile(path, bytes);
  }
  await put(readback, "modules/extra.js", "export default 5");
  await assert.rejects(compare());
  await put(out, "assets/nested/icon.png", "different");
  await assert.rejects(verifyWorkerPackage(out, artifact.digest));
});

test("rejects missing SQL, symlinks, non-release files, and unreviewed metadata", async (t) => {
  const { dir, root, out, assets, pack, modules } = await fixture(t, "atlas");
  await assert.rejects(packWorkerPackage("atlas", root, { ...pins, token: privateField }, out));
  await assert.rejects(pack(join(root, "unwanted")));
  await put(assets, ".dev.vars", privateField);
  await assert.rejects(pack());
  await rm(join(assets, ".dev.vars"));
  await symlink(join(assets, "index.html"), join(modules, "linked.js"));
  await assert.rejects(pack());
  await rm(join(modules, "linked.js"));
  const { artifact } = await pack();
  const raw = JSON.parse(await readFile(join(out, packageFile), "utf8"));
  raw.release.assets.files[0].path = "../outside";
  await writeFile(join(out, packageFile), canonical(raw));
  await assert.rejects(verifyWorkerPackage(out, artifact.digest));
  await rm(join(root, "migrations/0001_base.sql"));
  await assert.rejects(pack(join(dir, "missing")));
});

test("ordered DO steps affect the flight and reject unbound classes and duplicate tags", async (t) => {
  const { root, dir, pack } = await fixture(t, "runway");
  const file = join(root, "wrangler.jsonc");
  const original = await pack();
  const config = JSON.parse((await readFile(file, "utf8")).replace("// Worker profile", ""));
  config.migrations[0].tag = "v2";
  await writeFile(file, JSON.stringify(config));
  const other = await pack(join(dir, "next"));
  assert.notEqual(original.artifact.digest, other.artifact.digest);
  config.migrations[0].new_sqlite_classes = ["Other"];
  await writeFile(file, JSON.stringify(config));
  await assert.rejects(pack(join(dir, "wrong-class")));
  config.durable_objects.bindings.push({ name: "SECOND", class_name: "Other" });
  config.migrations.push({ tag: "v2", new_sqlite_classes: ["Store"] });
  await writeFile(file, JSON.stringify(config));
  await assert.rejects(pack(join(dir, "duplicate-tag")));
});

test("CLI verifies a pinned release and keeps private values out of summaries and errors", async (t) => {
  const { dir, root, out } = await fixture(t, "runway");
  const file = join(dir, "pins.json");
  await writeFile(file, JSON.stringify(pins));
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  const initial = cli("pack", "runway", root, file, out);
  assert.equal(initial.status, 0);
  const result = cli("verify", out, JSON.parse(initial.stdout).artifact);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, initial.stdout);
  await writeFile(file, privateField);
  const error = cli("pack", "runway", root, file, out);
  assert.equal(error.status, 1);
  for (const run of [initial, result, error]) {
    assert.ok(![privateField, dir].some((s) => (run.stdout + run.stderr).includes(s)));
  }
});
