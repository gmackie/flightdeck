import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseSecretIntakeInput,
  parseSecretIntakePolicy,
  planSecretIntake,
  secretIntakeNavigation,
} from "../src/secret-intake.ts";
import { environmentFixture, h } from "./fixtures/flight-manifest.ts";
import { intakeInput, intakePolicy } from "./fixtures/secret-intake.ts";

test("intake preview pins exact metadata and keeps all live capabilities unconfirmed", async () => {
  const environment = environmentFixture();
  const policy = intakePolicy();
  const plan = await planSecretIntake(intakeInput(), policy, environment);
  assert.equal(plan.storage.mode, "new-generation-name");
  assert.equal(plan.storage.existingBindingName, environment.secrets[0].secretName);
  assert.equal(plan.storage.accountId, environment.accountId);
  assert.equal(plan.collection.mode, "trusted-mint-and-store");
  for (const field of [
    "credentialMinted",
    "secretStored",
    "runtimeValidated",
    "bindingChanged",
    "collectionEnabled",
    "operationCreated",
  ] as const)
    assert.equal(plan[field], false);
  assert.equal(plan.collection.referenceGrantsAccess, false);
  assert.equal(plan.collection.privateFileFallbackAllowed, false);
  assert.deepEqual(plan, await planSecretIntake(intakeInput(), policy, environment));
  policy.permissionTemplate!.permissionIds.push("another-permission");
  assert.notEqual(plan.digest, (await planSecretIntake(intakeInput(), policy, environment)).digest);
});

test("scope, environment revision, ownership, consumer and maximum lifetime are enforced", async () => {
  const environment = environmentFixture();
  for (const change of [
    { workspaceId: "another" },
    { systemId: "another" },
    { environmentId: "production" },
    { environmentRevision: h("9") },
    { ownershipEpoch: 3 },
    { requirementId: "another" },
    { consumers: [{ id: "another", kind: "worker" }] },
    { maxAccessTtlSeconds: 60 },
    { methods: ["protected-entry"] },
  ]) {
    await assert.rejects(
      planSecretIntake(intakeInput(), { ...intakePolicy(), ...change }, environment),
    );
  }
  await assert.rejects(
    planSecretIntake(
      { ...intakeInput(), consumerId: "missing-worker" },
      {
        ...intakePolicy(),
        consumers: [{ id: "missing-worker", kind: "worker" }],
      },
      environment,
    ),
  );
});

test("protected entry is client-independent and keeps values outside planning while provider expiry remains unobserved", async () => {
  const plan = await planSecretIntake(
    { ...intakeInput(), method: "protected-entry" },
    intakePolicy(),
    environmentFixture(),
  );
  assert.equal(plan.lifetime.providerExpiry, "requires-provider-observation");
  assert.equal(plan.collection.mode, "destination-bound-private-handoff");
  assert.equal(plan.collection.agentValueAccess, false);
  assert.equal(plan.collection.ordinaryToolResultAllowed, false);
  assert.equal(plan.collection.privateFileFallbackAllowed, false);
  assert.equal(plan.collectionEnabled, false);
  assert.equal(plan.lifetime.accessTtlSeconds, 3600);
  assert.ok(plan.blockers.includes("protected-entry-handoff-unqualified"));
  const changed = environmentFixture();
  changed.secrets[0].rotationRevision = "r005";
  assert.notEqual(
    plan.digest,
    (
      await planSecretIntake(
        { ...intakeInput(), method: "protected-entry" },
        intakePolicy(),
        changed,
      )
    ).digest,
  );
});

test("closed intake schemas reject values, handles, forged URLs and coercion without echoing input", () => {
  const marker = "canary-private-value-do-not-echo";
  for (const key of ["value", "secretRef", "token", "uploadUrl", "accountId", "permissionIds"]) {
    assert.throws(
      () => parseSecretIntakeInput({ ...intakeInput(), [key]: marker }),
      (error: unknown) => error instanceof Error && !error.message.includes(marker),
    );
  }
  assert.throws(() => parseSecretIntakeInput({ ...intakeInput(), accessTtlSeconds: "3600" }));
  assert.throws(() =>
    parseSecretIntakeInput({ ...intakeInput(), method: { toString: () => "protected-entry" } }),
  );
  const policy = intakePolicy();
  assert.throws(() =>
    parseSecretIntakePolicy({ ...policy, consumers: [policy.consumers[0], policy.consumers[0]] }),
  );
  assert.throws(() =>
    parseSecretIntakePolicy({
      ...policy,
      permissionTemplate: { ...policy.permissionTemplate, value: marker },
    }),
  );
  assert.throws(() => parseSecretIntakePolicy({ ...policy, credentialKind: "external-token" }));
});

test("canonical policy order cannot change a review and parser outputs do not alias caller state", async () => {
  const policy = intakePolicy();
  policy.consumers.push({ id: "executor", kind: "deploy-executor" });
  policy.permissionTemplate!.permissionIds.push("another-permission");
  const before = await planSecretIntake(intakeInput(), policy, environmentFixture());
  policy.consumers.reverse();
  policy.methods.reverse();
  policy.permissionTemplate!.permissionIds.reverse();
  const after = await planSecretIntake(intakeInput(), policy, environmentFixture());
  assert.equal(after.digest, before.digest);
  const parsed = parseSecretIntakePolicy(policy);
  policy.consumers[0].id = "changed";
  assert.ok(!parsed.consumers.some((consumer) => consumer.id === "changed"));
});

test("secure navigation contains only a non-authorizing opaque ID on an exact HTTPS origin", () => {
  const requestId = `sreq_${"a".repeat(32)}`;
  assert.equal(
    secretIntakeNavigation("https://secrets.example", requestId),
    `https://secrets.example/intake/${requestId}`,
  );
  for (const origin of [
    "http://secrets.example",
    "https://user:pass@secrets.example",
    "https://secrets.example/path",
    "https://secrets.example?token=canary",
    "https://secrets.example#canary",
  ])
    assert.throws(() => secretIntakeNavigation(origin, requestId));
  assert.throws(() => secretIntakeNavigation("https://secrets.example", "Bearer-canary"));
});
