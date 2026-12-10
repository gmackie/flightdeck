/**
 * Read-only, deterministic Preflight -> Runway mobile registration inventory.
 *
 * This module deliberately performs no imports, secret reads, scheduling,
 * signing, store mutations, or entitlement discovery. Its output is an
 * operator-reviewable transition proposal, not an execution receipt.
 */
export type LegacyPreflightVariant = {
  id: string;
  name: string;
  status: string;
  bundleId: string | null;
  androidApplicationId: string | null;
};

export type LegacyPreflightApp = {
  id: string;
  name: string;
  status: string;
  variants: LegacyPreflightVariant[];
};

export type MobilePlatform = "ios" | "android";

export type MobileMigrationTarget = {
  migrationKey: string;
  legacyAppId: string;
  legacyVariantId: string;
  appName: string;
  variantName: string;
  platform: MobilePlatform;
  applicationId: string;
  legacyStatus: string;
  state: "unverified" | "archived";
  sourceBinding: null;
  signingReadiness: "unknown";
  nativeRunnerReadiness: "unknown";
  storeConnectionReadiness: "unknown";
};

export type MobileMigrationFinding = {
  code:
    | "invalid_app"
    | "duplicate_app_id"
    | "invalid_variant"
    | "duplicate_variant_id"
    | "missing_platform_identity"
    | "ambiguous_active_application_identity";
  severity: "warning" | "blocker";
  legacyAppId: string;
  legacyVariantId: string | null;
  detail: string;
};

export type MobileMigrationPlan = {
  schemaVersion: 1;
  source: "preflight";
  mode: "read_only_dry_run";
  applications: Array<{
    legacyAppId: string;
    displayName: string;
    status: string;
    legacyVariantIds: string[];
  }>;
  targets: MobileMigrationTarget[];
  findings: MobileMigrationFinding[];
  canProceedToReconciliation: boolean;
};

function nonempty(value: unknown, maxLength = 256): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim().length > 0
  );
}

function comparable(a: MobileMigrationTarget, b: MobileMigrationTarget): number {
  return a.migrationKey.localeCompare(b.migrationKey, "en");
}

const sortFindings = (a: MobileMigrationFinding, b: MobileMigrationFinding): number =>
  [a.code, a.legacyAppId, a.legacyVariantId ?? ""]
    .join(":")
    .localeCompare([b.code, b.legacyAppId, b.legacyVariantId ?? ""].join(":"), "en");

/**
 * Produce a sanitized plan containing no credentials or unrecognized input
 * fields. Missing native identities remain visible as findings rather than
 * being silently assigned a fake bundle ID.
 *
 * An operator must separately reconcile Source and Create identities,
 * credentials, running workflows, signing, artifacts, stores, and the fleet.
 */
export function planPreflightMobileMigration(
  input: readonly LegacyPreflightApp[],
): MobileMigrationPlan {
  if (!Array.isArray(input) || input.length > 5000) {
    throw new TypeError("Preflight inventory must be a bounded array of applications");
  }
  const seenApps = new Set<string>();
  const seenVariants = new Set<string>();
  const findings: MobileMigrationFinding[] = [];
  const applications: MobileMigrationPlan["applications"] = [];
  const targets: MobileMigrationTarget[] = [];
  for (const app of input) {
    if (
      !app ||
      !nonempty(app.id) ||
      !nonempty(app.name) ||
      !nonempty(app.status) ||
      !Array.isArray(app.variants) ||
      app.variants.length > 500
    ) {
      findings.push({
        code: "invalid_app",
        severity: "blocker",
        legacyAppId: typeof app?.id === "string" ? app.id.slice(0, 256) : "(unknown)",
        legacyVariantId: null,
        detail: "Application requires an ID, name, status, and bounded variants array.",
      });
      continue;
    }
    if (seenApps.has(app.id)) {
      findings.push({
        code: "duplicate_app_id",
        severity: "blocker",
        legacyAppId: app.id,
        legacyVariantId: null,
        detail: "An app ID occurs more than once; do not guess canonical ownership.",
      });
      continue;
    }
    seenApps.add(app.id);
    applications.push({
      legacyAppId: app.id,
      displayName: app.name,
      status: app.status,
      legacyVariantIds: [],
    });
    for (const variant of app.variants) {
      if (
        !variant ||
        !nonempty(variant.id) ||
        !nonempty(variant.name) ||
        !nonempty(variant.status) ||
        (variant.bundleId !== null && !nonempty(variant.bundleId)) ||
        (variant.androidApplicationId !== null && !nonempty(variant.androidApplicationId))
      ) {
        findings.push({
          code: "invalid_variant",
          severity: "blocker",
          legacyAppId: app.id,
          legacyVariantId: typeof variant?.id === "string" ? variant.id.slice(0, 256) : null,
          detail: "Invalid variant identity or bundle/application ID; review source record.",
        });
        continue;
      }
      if (seenVariants.has(variant.id)) {
        findings.push({
          code: "duplicate_variant_id",
          severity: "blocker",
          legacyAppId: app.id,
          legacyVariantId: variant.id,
          detail: "Variant identity is not unique across the source portfolio.",
        });
        continue;
      }
      seenVariants.add(variant.id);
      applications[applications.length - 1]!.legacyVariantIds.push(variant.id);
      const isArchived = app.status === "archived" || variant.status === "archived";
      const ids: Array<[MobilePlatform, string | null]> = [
        ["ios", variant.bundleId],
        ["android", variant.androidApplicationId],
      ];
      let foundIdentity = false;
      for (const [platform, applicationId] of ids) {
        if (applicationId === null) continue;
        foundIdentity = true;
        targets.push({
          migrationKey: "preflight:" + variant.id + ":" + platform,
          legacyAppId: app.id,
          legacyVariantId: variant.id,
          appName: app.name,
          variantName: variant.name,
          platform,
          applicationId,
          legacyStatus: variant.status,
          state: isArchived ? "archived" : "unverified",
          sourceBinding: null,
          signingReadiness: "unknown",
          nativeRunnerReadiness: "unknown",
          storeConnectionReadiness: "unknown",
        });
      }
      if (!foundIdentity) {
        findings.push({
          code: "missing_platform_identity",
          severity: "warning",
          legacyAppId: app.id,
          legacyVariantId: variant.id,
          detail:
            "Variant has no iOS bundle ID or Android application ID; retain it as an unresolved registration.",
        });
      }
    }
  }

  const activeIdentities = new Map<string, MobileMigrationTarget>();
  for (const target of targets) {
    if (target.state === "archived") continue;
    const key = JSON.stringify([target.platform, target.applicationId]);
    const prior = activeIdentities.get(key);
    if (prior && prior.legacyVariantId !== target.legacyVariantId) {
      findings.push({
        code: "ambiguous_active_application_identity",
        severity: "blocker",
        legacyAppId: target.legacyAppId,
        legacyVariantId: target.legacyVariantId,
        detail:
          "Active " +
          target.platform +
          " identity " +
          target.applicationId +
          " also belongs to legacy variant " +
          prior.legacyVariantId +
          "; verify Apple/Google ownership before import.",
      });
    } else if (!prior) {
      activeIdentities.set(key, target);
    }
  }
  applications.sort((a, b) => a.legacyAppId.localeCompare(b.legacyAppId, "en"));
  for (const app of applications) app.legacyVariantIds.sort();
  targets.sort(comparable);
  findings.sort(sortFindings);
  return {
    schemaVersion: 1,
    source: "preflight",
    mode: "read_only_dry_run",
    applications,
    targets,
    findings,
    canProceedToReconciliation: !findings.some((finding) => finding.severity === "blocker"),
  };
}
