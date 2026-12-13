import {
  canonical,
  digest,
  requireCondition as ensure,
  manifestArtifact,
  verifyFlightManifest,
} from "@flightdeckhq/delivery";
import { Schema as S } from "effect";
import { type Execute, registeredTargets } from "./executor-admission.ts";
import { boundedJson } from "./oauth-bridge.ts";
import { Digest, Id } from "./schemas.ts";

// This private adapter promotes existing versions. Upload, installation, migrations,
// credentials and ownership transfer belong to separate reviewed workflows.
const uuid = S.String.check(S.isPattern(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/));
const Pin = S.Struct({
  account: S.String.check(S.isPattern(/^[a-f0-9]{32}$/)),
  product: S.Literals(["runway", "atlas"]),
  stage: S.Literals(["staging", "production"]),
  targetId: Id,
  targetDigest: Digest,
  environmentId: Id,
  stagingEnvironmentId: Id,
  deployment: uuid,
  epoch: S.Int,
  candidateVersion: uuid,
  // Immutable resource fingerprint from the independent upload/readback record.
  resourcesDigest: Digest,
  configurationDigest: Digest,
  packageDigest: Digest,
  sealed: S.Unknown,
});
const decode = S.decodeUnknownSync(Pin, { onExcessProperty: "error" });
export type Promotion = typeof Pin.Type;

const hosts = {
  runway: {
    production: ["runway-delivery", "https://runway.gmac.io/health"],
    staging: ["runway-delivery-staging", "https://runway-delivery-staging.gmac.workers.dev/health"],
  },
  atlas: {
    production: ["atlas", "https://atlas.gmac.io/healthz"],
    staging: ["atlas-staging", "https://atlas-staging.gmac.workers.dev/healthz"],
  },
} as const;

export async function registration(env: {
  PROMOTION: string;
  DEPLOY_TARGETS: string;
  STAGE: string;
}) {
  ensure(
    env.PROMOTION && env.PROMOTION.length <= 131072,
    "missing_pin",
    "Missing release pin.",
    503,
  );
  const pin = decode(JSON.parse(env.PROMOTION));
  const targets = await registeredTargets(env.DEPLOY_TARGETS);
  const [target] = targets.values();
  ensure(
    target &&
      targets.size === 1 &&
      target.targetId === pin.targetId &&
      pin.stage === env.STAGE &&
      pin.targetId === "worker:" + pin.product + ":" + pin.stage &&
      pin.targetDigest === (await digest(target)) &&
      Number.isSafeInteger(pin.epoch + 1) &&
      pin.epoch >= 0 &&
      pin.configurationDigest === target.configurationDigest,
    "invalid_pin",
    "Wrong target.",
  );
  const leg = target.plan.legs.find((l) => l.id === target.legId)!;
  ensure(
    pin.stage !== "production" ||
      (leg.clearance.mode === "manual" && leg.clearance.requiredApprovals >= 1),
    "production_quorum",
    "Production requires independent approval.",
  );
  ensure(
    leg.environmentId === pin.environmentId &&
      (pin.stage === "staging"
        ? pin.stagingEnvironmentId === pin.environmentId
        : pin.stagingEnvironmentId !== pin.environmentId &&
          target.plan.legs.some(
            (l) =>
              l.kind === "deploy" &&
              l.environmentId === pin.stagingEnvironmentId &&
              leg.dependsOn.includes(l.id),
          )),
    "wrong_environment",
    "Expected approved environment and staging predecessor.",
  );
  const sealed = await verifyFlightManifest(pin.sealed);
  const { manifest } = sealed;
  ensure(
    sealed.digest === pin.packageDigest &&
      manifest.systemId === target.systemId &&
      manifest.workspaceId === target.plan.workspaceId &&
      manifest.source.repositoryId === target.repositoryId &&
      manifest.build.recipeDigest === target.buildRecipeDigest &&
      manifest.units.length === 1 &&
      manifest.units[0]?.id === pin.product,
    "wrong_package",
    "Unexpected Worker package.",
  );
  const [script, health] = hosts[pin.product][pin.stage];
  return {
    pin,
    script,
    health,
    target,
    environmentId: leg.environmentId!,
    workspaceId: target.plan.workspaceId,
    source: manifest.source.revision,
    artifact: await manifestArtifact(sealed),
    physical: canonical([pin.account, script]),
  };
}

export type Registration = Awaited<ReturnType<typeof registration>>;
export function matchesFlight(input: Execute, r: Registration) {
  ensure(
    input.subject.candidate.headRevision === r.source &&
      canonical(input.subject.artifact) === canonical(r.artifact) &&
      input.subject.environment?.epoch === r.pin.epoch,
    "release_mismatch",
    "Unapproved source, artifact or epoch.",
  );
}

const decodeDeployment = S.decodeUnknownSync(
  S.Struct({
    id: uuid,
    annotations: S.optionalKey(S.Struct({ "workers/message": S.optionalKey(S.String) })),
    versions: S.Array(S.Struct({ version_id: uuid, percentage: S.Number })),
  }),
);
export function cloudflare(r: Registration, token: string) {
  const api =
    "https://api.cloudflare.com/client/v4/accounts/" +
    r.pin.account +
    "/workers/scripts/" +
    r.script;
  async function request(path: string, body?: unknown) {
    ensure(
      token && token.trim() === token,
      "missing_credential",
      "Missing provider credential.",
      503,
    );
    const response = await fetch(api + path, {
      method: body ? "POST" : "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(4000),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await boundedJson(response, 1048576);
    ensure(
      response.ok && data.success === true && data.result && typeof data.result === "object",
      "cloudflare_unavailable",
      "Cloudflare readback failed.",
      503,
    );
    return data.result as Record<string, unknown>;
  }
  return {
    async current() {
      const { deployments } = await request("/deployments?per_page=2");
      ensure(
        Array.isArray(deployments) && deployments.length,
        "missing_deployment",
        "No active deployment.",
      );
      const active = decodeDeployment(deployments[0]);
      const [version] = active.versions;
      ensure(
        active.versions.length === 1 && version?.percentage === 100,
        "split_traffic",
        "Expected one serving version.",
      );
      return {
        deployment: active.id,
        version: version.version_id,
        marker: active.annotations?.["workers/message"],
        previous: deployments[1]?.id,
      };
    },
    async validateVersion() {
      const v = await request("/versions/" + r.pin.candidateVersion);
      ensure(
        v.id === r.pin.candidateVersion &&
          v.resources &&
          (v.annotations as Record<string, unknown> | undefined)?.["workers/message"] ===
            "runway:" + r.pin.packageDigest &&
          (await digest(v.resources)) === r.pin.resourcesDigest,
        "version_mismatch",
        "Version metadata differs.",
      );
    },
    async promote(marker: string) {
      await request("/deployments", {
        strategy: "percentage",
        versions: [{ version_id: r.pin.candidateVersion, percentage: 100 }],
        annotations: { "workers/message": marker },
      });
    },
    async healthy() {
      const response = await fetch(r.health, {
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      });
      const data = await boundedJson(response, 4096);
      return (
        response.status === 200 &&
        response.headers.get("x-runway-version") === r.pin.candidateVersion &&
        (r.pin.product === "atlas"
          ? data.product === "atlas" && data.status === "ok" && data.check === "liveness"
          : data.service === "runway-delivery" &&
            data.status === "available" &&
            data.configured === true)
      );
    },
  };
}
