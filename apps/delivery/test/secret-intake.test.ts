import assert from "node:assert/strict";
import { test } from "node:test";
import { environmentFixture } from "../../../packages/delivery/tests/fixtures/flight-manifest.ts";
import {
  intakeInput,
  intakePolicy,
} from "../../../packages/delivery/tests/fixtures/secret-intake.ts";
import { authorizeSecretPlanning } from "../src/auth.ts";
import type { AuthContext } from "../src/bindings.ts";
import { previewSecretIntake } from "../src/secret-intake.ts";

const configuration = () => ({
  RUNWAY_ENVIRONMENTS: JSON.stringify([environmentFixture()]),
  RUNWAY_SECRET_POLICIES: JSON.stringify([intakePolicy()]),
});
const auth = (): AuthContext => ({
  actor: { issuer: "https://nathan.example", subject: "operator" },
  principalId: "principal:operator",
  applicationToken: "synthetic-application-grant",
  pdpToken: "synthetic-pdp-grant",
  scopes: ["runway:secrets:read"],
  expiresAt: Date.now() + 60_000,
  transport: "bearer",
});

test("secret planning uses registered policies and current environment metadata", async () => {
  const plan = await previewSecretIntake(configuration(), "acme", intakeInput());
  assert.equal(plan.workspaceId, "acme");
  assert.equal(plan.collectionEnabled, false);
  await assert.rejects(previewSecretIntake(configuration(), "other-workspace", intakeInput()));
  await assert.rejects(
    previewSecretIntake(configuration(), "acme", { ...intakeInput(), environmentId: "production" }),
  );
});

test("malformed or conflicting policy registrations are opaque and never accept injected values", async () => {
  const marker = "private-test-marker";
  for (const value of [
    marker,
    JSON.stringify([{ ...intakePolicy(), value: marker }]),
    JSON.stringify([intakePolicy(), intakePolicy()]),
  ]) {
    await assert.rejects(
      previewSecretIntake(
        { ...configuration(), RUNWAY_SECRET_POLICIES: value },
        "acme",
        intakeInput(),
      ),
      (error: unknown) =>
        error instanceof Error &&
        error.message === "A valid secret-intake policy registry is required." &&
        !error.message.includes(marker),
    );
  }
  await assert.rejects(previewSecretIntake({}, "acme", intakeInput()));
});

test("secret inspection requires its own scope and registered policy resource", async () => {
  const calls: unknown[] = [];
  const config = {
    origin: "https://gatekeeper.example",
    resources: JSON.stringify({
      acme: { delivery: "delivery-resource", secrets: "secrets-resource" },
    }),
    binding: {
      async fetch(request: Request) {
        calls.push(await request.json());
        return Response.json({ decision: true });
      },
    } as Pick<Fetcher, "fetch">,
  };
  for (const scopes of [[], ["flightdeck:read"], ["flightdeck:write"]])
    await assert.rejects(authorizeSecretPlanning({ ...auth(), scopes }, "acme", config));
  assert.equal(calls.length, 0);
  await authorizeSecretPlanning(auth(), "acme", config);
  assert.deepEqual(calls, [
    {
      subject: { type: "identity", id: "principal:operator" },
      action: { name: "runway.secret.inspect" },
      resource: { type: "gatekeeper-resource", id: "secrets-resource" },
    },
  ]);
  await assert.rejects(
    authorizeSecretPlanning(auth(), "acme", {
      ...config,
      resources: JSON.stringify({ acme: { delivery: "delivery-resource" } }),
    }),
  );
  await assert.rejects(
    authorizeSecretPlanning(auth(), "acme", {
      ...config,
      binding: {
        async fetch() {
          return Response.json({ decision: false });
        },
      } as Pick<Fetcher, "fetch">,
    }),
  );
});
