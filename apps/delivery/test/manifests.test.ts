import assert from "node:assert/strict";
import { test } from "node:test";
import {
  environmentFixture,
  h,
  manifestFixture,
} from "../../../packages/delivery/tests/fixtures/flight-manifest.ts";
import { inspectManifest, previewManifestLeg } from "../src/manifests.ts";

const forbidden = "synthetic-secret-must-not-appear";
const registry = (...values: unknown[]) => ({ RUNWAY_ENVIRONMENTS: JSON.stringify(values) });
const request = async (environmentId = "staging") => ({
  sealed: (await inspectManifest("acme", manifestFixture())).sealed,
  environmentId,
  legId: "deploy-staging",
});

/** Distinct runtime resources, while intentionally reusing the immutable OCI image. */
function anotherEnvironment(id = "production") {
  const environment = environmentFixture();
  environment.id = id;
  environment.alchemy.stage = id;
  environment.unitNames.forEach((item) => {
    item.workerName = `${item.workerName}-${id}`;
  });
  environment.resources.forEach((item) => {
    if (item.kind !== "container") item.resourceId = `${item.resourceId}-${id}`;
  });
  environment.secrets.forEach((item) => {
    item.secretName = `${item.secretName}-${id}`;
  });
  return environment;
}

function opaqueError(code: string, excluded: string[] = [forbidden]) {
  return (error: unknown) => {
    assert(error instanceof Error);
    assert.equal("code" in error && error.code, code);
    for (const text of excluded) assert.ok(!error.message.includes(text));
    return true;
  };
}

test("manifest inspection yields a scoped artifact identity without storage, byte verification or clearance", async () => {
  const result = await inspectManifest("acme", manifestFixture());
  assert.equal(result.workspaceId, "acme");
  assert.equal(result.artifact.digest, result.sealed.digest);
  assert.equal(result.artifact.manifestRef.kind, "flight-manifest");
  assert.equal(result.artifactBytesVerified, false);
  assert.equal(result.verificationGranted, false);
  assert.equal(result.operationCreated, false);
  await assert.rejects(inspectManifest("another-workspace", manifestFixture()), {
    code: "manifest_workspace_mismatch",
  });
});

test("environment selection is scoped to the authorized workspace and manifest system", async () => {
  const input = await request();
  const foreignWorkspace = anotherEnvironment("foreign-workspace");
  foreignWorkspace.workspaceId = "another-workspace";
  const foreignSystem = anotherEnvironment("foreign-system");
  foreignSystem.systemId = "analytics";
  const env = registry(environmentFixture(), foreignWorkspace, foreignSystem);
  const preview = await previewManifestLeg(env, "acme", input);
  assert.equal(preview.environmentId, "staging");
  assert.equal(preview.dispatchEnabled, false);
  assert.equal(preview.operationCreated, false);
  assert.equal(preview.observedProviderState, false);
  for (const environmentId of ["unregistered", foreignWorkspace.id, foreignSystem.id]) {
    await assert.rejects(
      previewManifestLeg(env, "acme", { ...input, environmentId }),
      opaqueError("flight_environment_unavailable", [
        foreignWorkspace.id,
        foreignSystem.id,
        foreignWorkspace.secrets[0]!.secretName,
      ]),
    );
  }
  await assert.rejects(previewManifestLeg({}, "acme", input), {
    code: "flight_environment_unavailable",
  });
  await assert.rejects(previewManifestLeg(env, "another-workspace", input), {
    code: "manifest_workspace_mismatch",
  });
});

test("request fields cannot replace server-owned account, environment or secret mappings", async () => {
  const registration = environmentFixture();
  const input = {
    ...(await request()),
    accountId: "c".repeat(32),
    environment: { ...anotherEnvironment(), value: forbidden },
    secrets: [{ requirementId: "payments-token", value: forbidden }],
    RUNWAY_ENVIRONMENTS: JSON.stringify([{ value: forbidden }]),
  };
  // Transport rejection of excess fields is covered separately; this function never reads them.
  const result = await previewManifestLeg(registry(registration), "acme", input);
  const secret = result.units
    .flatMap((unit) => unit.bindings)
    .find((binding) => binding.kind === "secret")!;
  assert.equal(result.accountId, registration.accountId);
  assert.equal(result.environmentId, registration.id);
  assert.deepEqual(secret.reference, registration.secrets[0]);
  assert.ok(!JSON.stringify(result).includes(forbidden));
});

test("duplicate environment identity, stack ownership and physical runtime resources fail closed", async () => {
  const input = await request();
  const base = environmentFixture();
  const variants = [
    { ...anotherEnvironment(), id: base.id },
    { ...anotherEnvironment(), alchemy: { ...base.alchemy } },
    (() => {
      const other = anotherEnvironment();
      other.unitNames[0]!.workerName = base.unitNames[0]!.workerName;
      return other;
    })(),
    (() => {
      const other = anotherEnvironment();
      other.resources[0]!.resourceId = base.resources[0]!.resourceId;
      return other;
    })(),
    (() => {
      const other = anotherEnvironment();
      other.secrets[0]!.secretName = base.secrets[0]!.secretName;
      return other;
    })(),
  ];
  for (const other of variants) {
    await assert.rejects(
      previewManifestLeg(registry(base, other), "acme", input),
      opaqueError("flight_environments_invalid"),
    );
  }
  for (const kind of ["r2", "d1", "kv", "queue", "service"] as const) {
    const first = environmentFixture();
    const second = anotherEnvironment();
    const shared = {
      requirementId: `shared-${kind}`,
      kind,
      accountId: first.accountId,
      resourceId: `shared-${kind}-resource`,
    };
    first.resources.push(shared);
    second.resources.push({ ...shared });
    await assert.rejects(
      previewManifestLeg(registry(first, second), "acme", input),
      opaqueError("flight_environments_invalid"),
    );
  }
});

test("isolated environments may reuse immutable images and physical names in different accounts", async () => {
  const base = environmentFixture();
  const separate = anotherEnvironment();
  const sharedImage = separate.resources.find((item) => item.kind === "container")!;
  assert.equal(
    sharedImage.resourceId,
    base.resources.find((item) => item.kind === "container")!.resourceId,
  );
  assert.equal(
    (await previewManifestLeg(registry(base, separate), "acme", await request())).operationCreated,
    false,
  );

  const otherAccount = environmentFixture();
  otherAccount.id = "separate-account";
  otherAccount.accountId = "c".repeat(32);
  for (const resource of otherAccount.resources) {
    resource.accountId = otherAccount.accountId;
    if (resource.kind === "container")
      resource.resourceId = resource.resourceId.replace(base.accountId, otherAccount.accountId);
  }
  otherAccount.secrets.forEach((item) => {
    item.accountId = otherAccount.accountId;
  });
  const result = await previewManifestLeg(
    registry(base, otherAccount),
    "acme",
    await request(otherAccount.id),
  );
  assert.equal(result.accountId, otherAccount.accountId);
  assert.equal(result.observedProviderState, false);
});

test("mapping and ownership drift invalidate the preview digest without rebuilding the manifest", async () => {
  const input = await request();
  const initial = await previewManifestLeg(registry(environmentFixture()), "acme", input);
  for (const mutate of [
    (environment: ReturnType<typeof environmentFixture>) => {
      environment.revision = h("8");
    },
    (environment: ReturnType<typeof environmentFixture>) => {
      environment.ownershipEpoch++;
    },
    (environment: ReturnType<typeof environmentFixture>) => {
      environment.secrets[0]!.rotationRevision = "r005";
    },
    (environment: ReturnType<typeof environmentFixture>) => {
      environment.secrets[0]!.secretName = "payments-staging-token-r005";
    },
  ]) {
    const changed = environmentFixture();
    mutate(changed);
    const revised = await previewManifestLeg(registry(changed), "acme", input);
    assert.equal(revised.manifestDigest, initial.manifestDigest);
    assert.notEqual(revised.bindingSnapshotDigest, initial.bindingSnapshotDigest);
    assert.notEqual(revised.digest, initial.digest);
    assert.equal(revised.dispatchEnabled, false);
  }
  assert.deepEqual(
    await previewManifestLeg(registry(environmentFixture()), "acme", input),
    initial,
  );
});

test("cross-account and malformed registrations return opaque errors without leaking secret input", async () => {
  const input = await request();
  const foreignSecret = environmentFixture();
  foreignSecret.secrets[0]!.accountId = "c".repeat(32);
  const foreignResource = environmentFixture();
  foreignResource.resources[0]!.accountId = "c".repeat(32);
  for (const entry of [
    foreignSecret,
    foreignResource,
    { ...environmentFixture(), token: forbidden },
  ]) {
    await assert.rejects(
      previewManifestLeg(registry(entry), "acme", input),
      opaqueError("flight_environments_invalid"),
    );
  }
  for (const raw of [`invalid-json-${forbidden}`, JSON.stringify({ value: forbidden }), "[null]"]) {
    await assert.rejects(
      previewManifestLeg({ RUNWAY_ENVIRONMENTS: raw }, "acme", input),
      opaqueError("flight_environments_invalid"),
    );
  }
});

test("raw values, hashes, encrypted payloads and invented secret versions never enter previews", async () => {
  const input = await request();
  for (const extra of [
    { value: forbidden },
    { valueHash: h("f") },
    { encryptedValue: forbidden },
    { secretVersion: forbidden },
  ]) {
    const environment = environmentFixture();
    const poisoned = { ...environment, secrets: [{ ...environment.secrets[0], ...extra }] };
    await assert.rejects(
      previewManifestLeg(registry(poisoned), "acme", input),
      opaqueError("flight_environments_invalid"),
    );
  }
  for (const poisoned of [
    { ...manifestFixture(), secretValues: { token: forbidden } },
    {
      ...manifestFixture(),
      bindings: manifestFixture().bindings.map((binding) => ({ ...binding, value: forbidden })),
    },
  ]) {
    await assert.rejects(inspectManifest("acme", poisoned), opaqueError("invalid_flight_manifest"));
  }
  const missing = environmentFixture();
  missing.secrets = [];
  const plan = await previewManifestLeg(registry(missing), "acme", input);
  assert.ok(plan.blockers.includes("binding-mapping:api-unit:PAYMENTS_TOKEN"));
  assert.ok(plan.blockers.includes("secret-runtime-probe-required"));
  assert.equal(plan.dispatchEnabled, false);
});
