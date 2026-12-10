import assert from "node:assert/strict";
import { test } from "node:test";
import {
  manifestArtifact,
  parseFlightEnvironment,
  parseFlightManifest,
  planManifestLeg,
  sealFlightManifest,
  verifyFlightManifest,
} from "../src/flight-manifest.ts";
import { validateArtifact } from "../src/plan.ts";
import { environmentFixture, h, manifestFixture } from "./fixtures/flight-manifest.ts";

test("manifest identity is canonical across ordering and uses the existing delivery Artifact contract", async () => {
  const input = manifestFixture();
  const original = structuredClone(input);
  const sealed = await sealFlightManifest(input);
  input.bundles.reverse();
  input.components.reverse();
  input.units.reverse();
  input.bindings.reverse();
  input.units.forEach((unit) => unit.componentIds.reverse());
  assert.deepEqual(await sealFlightManifest(input), sealed);
  assert.deepEqual(sealed.manifest.source, original.source);
  assert.equal(original.units[0]!.componentIds[0], "api");
  const artifact = await manifestArtifact(sealed);
  validateArtifact(artifact, "acme");
  assert.equal(artifact.digest, sealed.digest);
  assert.equal(artifact.manifestRef.kind, "flight-manifest");
  assert.equal(artifact.sourceTreeDigest, original.source.treeDigest);
  assert.deepEqual(await verifyFlightManifest(sealed), sealed);
});

test("all package outputs, physical ownership, recipes and toolchains affect the sealed identity", async () => {
  const manifest = manifestFixture();
  const sealed = await sealFlightManifest(manifest);
  for (const mutate of [
    (input: ReturnType<typeof manifestFixture>) => {
      input.bundles[1]!.digest = h("e");
    },
    (input: ReturnType<typeof manifestFixture>) => {
      input.build.recipeDigest = h("e");
    },
    (input: ReturnType<typeof manifestFixture>) => {
      input.build.toolchainDigest = h("e");
    },
    (input: ReturnType<typeof manifestFixture>) => {
      input.units[0]!.compatibilityDate = "2026-12-02";
    },
  ]) {
    const changed = structuredClone(manifest);
    mutate(changed);
    assert.notEqual((await sealFlightManifest(changed)).digest, sealed.digest);
    await assert.rejects(verifyFlightManifest({ manifest: changed, digest: sealed.digest }), {
      code: "manifest_digest_mismatch",
    });
  }
});

test("packages retain individual bundles while DO and Workflow exports share the owning Worker deployment unit", () => {
  const manifest = parseFlightManifest(manifestFixture());
  assert.equal(manifest.bundles.length, 5);
  assert.equal(manifest.units.length, 2);
  assert.equal(
    manifest.components.find((item) => item.kind === "workflow")!.bundleId,
    "flow-module",
  );
  const badHost = manifestFixture();
  badHost.components[3]!.hostComponentId = "flow";
  assert.throws(() => parseFlightManifest(badHost), { code: "invalid_container_host" });
  const wrongUnit = manifestFixture();
  wrongUnit.components[1]!.unitId = "web-unit";
  assert.throws(() => parseFlightManifest(wrongUnit), { code: "invalid_component_ownership" });
  const duplicateExport = manifestFixture();
  duplicateExport.components[2]!.exportName = "PaymentState";
  assert.throws(() => parseFlightManifest(duplicateExport), {
    code: "duplicate_manifest_identity",
  });
  const cycle = manifestFixture();
  cycle.units[0]!.dependsOn = ["web-unit"];
  assert.throws(() => parseFlightManifest(cycle), { code: "manifest_dependency_cycle" });
  const missingBinding = manifestFixture();
  missingBinding.bindings = missingBinding.bindings.filter((item) => item.kind !== "workflow");
  assert.throws(() => parseFlightManifest(missingBinding), { code: "missing_component_binding" });
});

test("environment legs promote the same manifest while binding exact destination mappings", async () => {
  const sealed = await sealFlightManifest(manifestFixture());
  const environment = environmentFixture();
  const staging = await planManifestLeg(sealed, environment, "deploy-staging");
  const production = environmentFixture();
  production.id = "production";
  production.alchemy.stage = "production";
  production.unitNames.forEach((unit) => {
    unit.workerName = unit.workerName.replace("staging", "production");
  });
  production.secrets[0]!.secretName = "payments-production-token-r004";
  const promoted = await planManifestLeg(sealed, production, "deploy-production");
  assert.equal(promoted.manifestDigest, staging.manifestDigest);
  assert.deepEqual(
    promoted.units.map((unit) => unit.workerBundle.digest),
    staging.units.map((unit) => unit.workerBundle.digest),
  );
  assert.notEqual(promoted.bindingSnapshotDigest, staging.bindingSnapshotDigest);
  assert.notEqual(promoted.digest, staging.digest);
  const rotated = environmentFixture();
  rotated.secrets[0]!.rotationRevision = "r005";
  assert.notEqual(
    (await planManifestLeg(sealed, rotated, "deploy-staging")).digest,
    staging.digest,
  );
  const ownership = environmentFixture();
  ownership.ownershipEpoch++;
  assert.notEqual(
    (await planManifestLeg(sealed, ownership, "deploy-staging")).digest,
    staging.digest,
  );
  assert.deepEqual(await planManifestLeg(sealed, environment, "deploy-staging"), staging);
  assert.equal(staging.dispatchEnabled, false);
  assert.equal(staging.operationCreated, false);
  assert.equal(staging.observedProviderState, false);
  assert.ok(staging.blockers.includes("secret-runtime-probe-required"));
  assert.ok(staging.blockers.includes("container-rollout-required"));
  assert.ok(staging.blockers.includes("workflow-instance-policy-required"));
});

test("missing references block a leg; foreign systems/accounts and changed image digests are rejected", async () => {
  const sealed = await sealFlightManifest(manifestFixture());
  const missing = environmentFixture();
  missing.secrets = [];
  missing.unitNames = [];
  const plan = await planManifestLeg(sealed, missing, "deploy-staging");
  assert.ok(plan.blockers.includes("binding-mapping:api-unit:PAYMENTS_TOKEN"));
  assert.ok(plan.blockers.includes("worker-mapping:api-unit"));
  for (const changed of [
    { ...environmentFixture(), workspaceId: "other" },
    { ...environmentFixture(), systemId: "other" },
  ]) {
    await assert.rejects(planManifestLeg(sealed, changed, "leg"), {
      code: "manifest_workspace_mismatch",
    });
  }
  const wrongAccount = environmentFixture();
  wrongAccount.secrets[0]!.accountId = "c".repeat(32);
  assert.throws(() => parseFlightEnvironment(wrongAccount), {
    code: "environment_account_mismatch",
  });
  const image = environmentFixture();
  image.resources[2]!.resourceId = image.resources[2]!.resourceId.replace(h("4"), h("5"));
  await assert.rejects(planManifestLeg(sealed, image, "leg"), {
    code: "container_digest_mismatch",
  });
});

test("secret material, unknown fields, coercible enums, duplicate bindings and traversal paths fail without echoing payloads", async () => {
  const forbidden = "must-never-appear-in-errors";
  const mutations: unknown[] = [
    { ...manifestFixture(), secrets: { value: forbidden } },
    { ...manifestFixture(), source: { ...manifestFixture().source, token: forbidden } },
    {
      ...manifestFixture(),
      bundles: manifestFixture().bundles.map((item) => ({ ...item, value: forbidden })),
    },
    {
      ...manifestFixture(),
      bundles: manifestFixture().bundles.map((item) => ({ ...item, kind: [item.kind] })),
    },
  ];
  const traversal = manifestFixture();
  traversal.bundles[0]!.entrypoint = "../credentials.js";
  mutations.push(traversal);
  const duplicate = manifestFixture();
  duplicate.bindings.push({ ...duplicate.bindings[0]! });
  mutations.push(duplicate);
  for (const name of ["__proto__", "constructor", "prototype"]) {
    const unsafeName = manifestFixture();
    unsafeName.bindings[0]!.name = name;
    mutations.push(unsafeName);
  }
  for (const input of mutations) {
    await assert.rejects(
      sealFlightManifest(input),
      (error: unknown) => error instanceof Error && !error.message.includes(forbidden),
    );
  }
  const environment = environmentFixture();
  for (const extra of [
    { value: forbidden },
    { encryptedValue: forbidden },
    { valueHash: h("f") },
    { secretVersion: "immutable-claim" },
  ]) {
    assert.throws(
      () =>
        parseFlightEnvironment({
          ...environment,
          secrets: [{ ...environment.secrets[0], ...extra }],
        }),
      (error: unknown) => error instanceof Error && !error.message.includes(forbidden),
    );
  }
});
