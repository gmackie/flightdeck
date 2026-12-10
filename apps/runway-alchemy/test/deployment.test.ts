import assert from "node:assert/strict";
import { chmod, readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { bytesDigest, parseArtifactIndex, sealArtifactIndex } from "../src/artifacts.ts";
import {
  describeDeployment,
  type PreparedDeployment,
  prepareDeployment,
  verifyPreparedDeployment,
} from "../src/deployment.ts";
import { fixture, workerSource } from "./fixture.ts";

const fails = (code: string) => (error: unknown) =>
  Boolean(error && typeof error === "object" && "code" in error && error.code === code);

test("sealed package composition lowers to one Worker with native class ownership and exact module rules", async (t) => {
  const f = await fixture(t);
  const handle = await f.prepare();
  const { spec, plan } = describeDeployment(handle);
  assert.equal(spec.workers.length, 1);
  const worker = spec.workers[0]!;
  assert.deepEqual(worker.rules, [
    { globs: ["code.wasm"], type: "CompiledWasm" },
    { globs: ["lib/answer.js"] },
    { globs: ["message.txt"], type: "Text" },
    { globs: ["opaque.bin"], type: "Data" },
  ]);
  assert.deepEqual(
    worker.bindings.find((item) => item.name === "BUILD"),
    {
      name: "BUILD",
      kind: "durable-object",
      logicalId: "build-do",
      className: "BuildDO",
      imageAliases: ["BUILD_IMAGE"],
    },
  );
  assert.deepEqual(
    worker.bindings.find((item) => item.name === "RELEASE"),
    {
      name: "RELEASE",
      kind: "workflow",
      logicalId: "release-flow",
      className: "ReleaseFlow",
      workflowName: "runway-preview-release",
    },
  );
  assert.deepEqual(
    worker.bindings.find((item) => item.name === "DEPLOY_KEY"),
    {
      name: "DEPLOY_KEY",
      kind: "secret",
      storeId: "e".repeat(32),
      secretName: "preview-deploy-key",
    },
  );
  assert.equal(
    worker.bindings.some((item) => item.name === "BUILD_IMAGE"),
    false,
  );
  assert.match(worker.images[0]!.image, /@sha256:[a-f0-9]{64}$/);
  assert.equal(handle.dispatchEnabled, false);
  assert.equal(plan.observedProviderState, false);
  assert.ok(plan.blockers.includes("verify-clearance-required"));
  assert.ok(plan.blockers.includes("alchemy-state-unobserved"));
  await verifyPreparedDeployment(handle);
});

test("promoting a sealed manifest changes bindings and stage without changing artifact identity or bytes", async (t) => {
  const f = await fixture(t);
  const preview = await f.prepare();
  const production = structuredClone(f.environment);
  production.id = "production";
  production.revision = bytesDigest("production revision");
  production.alchemy.stage = "production";
  production.unitNames[0]!.workerName = "runway-production-api";
  production.resources.find((item) => item.kind === "workflow")!.resourceId =
    "runway-production-release";
  production.secrets[0]!.secretName = "production-deploy-key";
  const prod = await f.prepare(production);
  const a = describeDeployment(preview),
    b = describeDeployment(prod);
  assert.equal(preview.manifestDigest, prod.manifestDigest);
  assert.notEqual(preview.planDigest, prod.planDigest);
  assert.notEqual(a.spec.stage, b.spec.stage);
  assert.deepEqual(
    await readFile(a.spec.workers[0]!.main),
    await readFile(b.spec.workers[0]!.main),
  );
  assert.equal(a.plan.units[0]!.workerBundle.digest, b.plan.units[0]!.workerBundle.digest);
});

test("entry analysis never evaluates package code and ignores unindexed source-directory files", async (t) => {
  const f = await fixture(t);
  await f.bundle("api-bundle", "worker", {
    "entry.js": {
      kind: "esm",
      content:
        'throw new Error("CUSTOMER CODE MUST NOT EXECUTE"); export class BuildDO {} export class ReleaseFlow {} export default {};',
    },
  });
  await writeFile(path.join(f.root, "api-bundle", "unlisted.js"), 'throw new Error("unlisted");');
  const handle = await f.prepare();
  const worker = describeDeployment(handle).spec.workers[0]!;
  assert.deepEqual(await readdir(path.dirname(worker.main)), ["entry.js"]);
  assert.equal(worker.rules.length, 0);
});

test("a caller cannot inject a different manifest, binding snapshot or expected plan", async (t) => {
  const f = await fixture(t);
  const input = await f.input();
  const changed = structuredClone(input);
  changed.manifest.manifest.build.id = "other-build";
  await assert.rejects(prepareDeployment(changed), fails("manifest_digest_mismatch"));
  const rotated = structuredClone(input);
  rotated.environment.secrets[0]!.rotationRevision = "rotation-2";
  await assert.rejects(prepareDeployment(rotated), fails("leg_plan_digest_mismatch"));
  await assert.rejects(
    prepareDeployment({ ...input, expectedPlanDigest: bytesDigest("made-up plan") }),
    fails("leg_plan_digest_mismatch"),
  );
});

test("every package index and every file is verified, including modules outside the Worker upload", async (t) => {
  const f = await fixture(t);
  await writeFile(
    path.join(f.root, "flow-bundle", "entry.js"),
    "export class ReleaseFlow { changed() {} }",
  );
  await assert.rejects(f.prepare(), fails("artifact_bytes_mismatch"));
});

test("artifact indexes are canonical and cannot smuggle extra fields, traversal or mismatched file kinds", async (t) => {
  const f = await fixture(t);
  const index = f.locals[0]!.index as Parameters<typeof parseArtifactIndex>[0] & {
    files: unknown[];
  };
  const reversed = structuredClone(index);
  reversed.files.reverse();
  assert.equal((await sealArtifactIndex(index)).digest, (await sealArtifactIndex(reversed)).digest);
  assert.throws(
    () => parseArtifactIndex({ ...index, credentials: "not-allowed" }),
    fails("invalid_artifact_index"),
  );
  const traversal = structuredClone(index) as ReturnType<typeof parseArtifactIndex>;
  traversal.files[0]!.path = "../escape.js";
  assert.throws(() => parseArtifactIndex(traversal), fails("invalid_artifact_path"));
  const wrongKind = structuredClone(index) as ReturnType<typeof parseArtifactIndex>;
  wrongKind.files.find((file) => file.path === "entry.js")!.kind = "text";
  assert.throws(() => parseArtifactIndex(wrongKind), fails("invalid_artifact_kind"));
});

test("index mutations cannot expand the sealed upload closure", async (t) => {
  const f = await fixture(t);
  const index = f.locals[0]!.index as ReturnType<typeof parseArtifactIndex>;
  index.files.push({ path: "extra.txt", kind: "text", digest: bytesDigest("extra") });
  await writeFile(path.join(f.root, "api-bundle", "extra.txt"), "extra");
  await assert.rejects(f.prepare(), fails("artifact_index_mismatch"));
});

test("symlink escapes are rejected even when the target has the expected bytes", async (t) => {
  const f = await fixture(t);
  await symlink(path.join(f.root, "api-bundle"), path.join(f.root, "linked-bundle"));
  f.locals[0]!.directory = "linked-bundle";
  await assert.rejects(f.prepare(), fails("artifact_symlink"));
});

test("unresolved imports, package imports and missing compiled class exports fail closed", async (t) => {
  const cases = [
    [
      'import "./missing.js"; export class BuildDO {} export class ReleaseFlow {}',
      "artifact_import_outside_index",
    ],
    [
      'const target = "./unknown.js"; import(target); export class BuildDO {} export class ReleaseFlow {}',
      "unresolved_dynamic_import",
    ],
    [
      'import "unbundled-package"; export class BuildDO {} export class ReleaseFlow {}',
      "unsupported_artifact_import",
    ],
    ["export class BuildDO {}", "missing_class_export"],
  ];
  for (const [source, code] of cases) {
    await t.test(code!, async (sub) => {
      const f = await fixture(sub);
      await f.bundle("api-bundle", "worker", { "entry.js": { kind: "esm", content: source! } });
      await assert.rejects(f.prepare(), fails(code!));
    });
  }
});

test("Node platform imports require explicit unit compatibility", async (t) => {
  const f = await fixture(t);
  await f.bundle("api-bundle", "worker", {
    "entry.js": {
      kind: "esm",
      content: 'import "node:crypto"; export class BuildDO {} export class ReleaseFlow {}',
    },
  });
  await assert.rejects(f.prepare(), fails("unsupported_artifact_import"));
  f.manifest.units[0]!.compatibilityFlags = ["nodejs_compat"];
  const handle = await f.prepare();
  assert.deepEqual(describeDeployment(handle).spec.workers[0]!.compatibilityFlags, [
    "nodejs_compat",
  ]);
});

test("private upload copies are read-only and independent of the writable build directory", async (t) => {
  const f = await fixture(t);
  const handle = await f.prepare();
  const main = describeDeployment(handle).spec.workers[0]!.main;
  assert.equal((await stat(main)).mode & 0o222, 0);
  assert.equal((await stat(path.dirname(main))).mode & 0o222, 0);
  await writeFile(path.join(f.root, "api-bundle", "entry.js"), "changed source after verification");
  assert.equal(await readFile(main, "utf8"), workerSource);
  await verifyPreparedDeployment(handle);
  await chmod(main, 0o600);
  await writeFile(main, "changed upload bytes");
  await assert.rejects(verifyPreparedDeployment(handle), fails("artifact_bytes_mismatch"));
});

test("descriptions are detached and fabricated or disposed handles cannot be consumed", async (t) => {
  const f = await fixture(t);
  const handle = await f.prepare();
  const description = describeDeployment(handle);
  description.spec.workers[0]!.workerName = "injected-worker";
  description.plan.blockers.length = 0;
  assert.equal(describeDeployment(handle).spec.workers[0]!.workerName, "runway-preview-api");
  assert.ok(describeDeployment(handle).plan.blockers.length > 0);
  assert.throws(
    () => describeDeployment({ ...handle } as PreparedDeployment),
    fails("unverified_deployment"),
  );
  await f.dispose(handle);
  await assert.rejects(verifyPreparedDeployment(handle), fails("unverified_deployment"));
});

test("narrow native-resource access claims are rejected when the binding cannot enforce them", async (t) => {
  const f = await fixture(t);
  f.manifest.bindings.find((binding) => binding.kind === "r2")!.access = "read";
  await assert.rejects(f.prepare(), fails("unsupported_binding_access"));
});

test("managed service bindings produce a real resource dependency and absent dependency declarations fail", async (t) => {
  const f = await fixture(t);
  await f.bundle("verify-bundle", "worker", {
    "entry.js": { kind: "esm", content: "export default {};" },
  });
  f.manifest.components.push({
    id: "verify-worker",
    package: "@runway/verify",
    kind: "worker",
    bundleId: "verify-bundle",
    unitId: "verify-unit",
    exportName: null,
    hostComponentId: null,
  });
  f.manifest.units.push({
    id: "verify-unit",
    workerComponentId: "verify-worker",
    componentIds: ["verify-worker"],
    dependsOn: [],
    compatibilityDate: "2026-12-01",
    compatibilityFlags: [],
  });
  f.environment.unitNames.push({ unitId: "verify-unit", workerName: "verify-preview" });
  await assert.rejects(f.prepare(), fails("missing_unit_dependency"));
  f.manifest.units[0]!.dependsOn = ["verify-unit"];
  const handle = await f.prepare();
  const workers = describeDeployment(handle).spec.workers;
  assert.deepEqual(
    workers.map((worker) => worker.unitId),
    ["verify-unit", "api-unit"],
  );
  const service = workers[1]!.bindings.find((binding) => binding.kind === "service")!;
  assert.ok("managedUnitId" in service);
  assert.equal(service.managedUnitId, "verify-unit");
});
