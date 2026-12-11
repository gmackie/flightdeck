import assert from "node:assert/strict";
import { test } from "node:test";
import { type LegacyPreflightApp, planPreflightMobileMigration } from "../src/mobile-migration.ts";

const app = (overrides: Partial<LegacyPreflightApp> = {}): LegacyPreflightApp => ({
  id: "pfapp_example",
  name: "Example",
  status: "active",
  variants: [
    {
      id: "pfvar_dev",
      name: "Development",
      status: "active",
      bundleId: "com.example.app.dev",
      androidApplicationId: "com.example.app.dev",
    },
  ],
  ...overrides,
});

test("creates separate iOS and Android targets without asserting readiness", () => {
  const plan = planPreflightMobileMigration([app()]);
  assert.equal(plan.mode, "read_only_dry_run");
  assert.equal(plan.canProceedToReconciliation, true);
  assert.deepEqual(
    plan.targets.map((target) => target.platform),
    ["android", "ios"],
  );
  assert.deepEqual(
    plan.targets.map((target) => target.signingReadiness),
    ["unknown", "unknown"],
  );
  assert.deepEqual(
    plan.targets.map((target) => target.sourceBinding),
    [null, null],
  );
  assert.equal(plan.targets[0]?.state, "unverified");
});

test("preserves registration with no known mobile identity as an unresolved warning", () => {
  const plan = planPreflightMobileMigration([
    app({
      variants: [
        {
          id: "pfvar_incomplete",
          name: "Unconfigured",
          status: "active",
          bundleId: null,
          androidApplicationId: null,
        },
      ],
    }),
  ]);
  assert.equal(plan.applications.length, 1);
  assert.equal(plan.targets.length, 0);
  assert.equal(plan.findings[0]?.code, "missing_platform_identity");
  assert.equal(plan.canProceedToReconciliation, true);
});

test("blocks conflicting active platform identities until ownership is reviewed", () => {
  const plan = planPreflightMobileMigration([
    app(),
    app({
      id: "pfapp_other",
      name: "Other",
      variants: [
        {
          id: "pfvar_other",
          name: "Production",
          status: "active",
          bundleId: "com.example.app.dev",
          androidApplicationId: "com.other.app",
        },
      ],
    }),
  ]);
  assert.equal(plan.canProceedToReconciliation, false);
  assert.ok(
    plan.findings.some(
      (finding) =>
        finding.code === "ambiguous_active_application_identity" && finding.severity === "blocker",
    ),
  );
});

test("keeps archived variants for audit without importing an active release", () => {
  const plan = planPreflightMobileMigration([app({ status: "archived" })]);
  assert.ok(plan.targets.every((target) => target.state === "archived"));
  assert.equal(plan.canProceedToReconciliation, true);
});

test("is deterministic, bounded, does not mutate inputs, and never echoes extra secrets", () => {
  const one = app();
  const two = app({
    id: "pfapp_two",
    name: "Second",
    variants: [
      {
        id: "pfvar_two",
        name: "Beta",
        status: "active",
        bundleId: null,
        androidApplicationId: "com.second.beta",
      },
    ],
  });
  const extended = { ...one, secret: "should never appear in output" };
  const a = planPreflightMobileMigration([extended, two]);
  const b = planPreflightMobileMigration([two, extended]);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(a).includes("should never appear"), false);
  assert.equal(one.variants[0]?.name, "Development");
  assert.throws(() => planPreflightMobileMigration(Array(5001).fill(one)), TypeError);
});

test("rejects duplicate source identifiers rather than silently merging records", () => {
  const duplicated = planPreflightMobileMigration([app(), app()]);
  assert.equal(duplicated.canProceedToReconciliation, false);
  assert.ok(duplicated.findings.some((finding) => finding.code === "duplicate_app_id"));
});
