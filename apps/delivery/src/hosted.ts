import { validId } from "@flightdeckhq/delivery";
import type { DeliveryEnv } from "./bindings.ts";
import { stagingPdpAudience, stagingPdpOrigin, validStagingPolicy } from "./staging-pdp.ts";

const staging = {
  origin: "https://runway-delivery-staging.gmac.workers.dev",
  nathan: "https://nathan-stg.gmac.io",
  kanbanger: "https://beta.tasks.gmac.io",
};
const production = {
  origin: "https://runway.gmac.io",
  nathan: "https://id.gmac.io",
  kanbanger: "https://tasks.gmac.io",
};

function hostedOrigin(value: string) {
  const host = URL.parse(value)?.hostname.replace(/\.$/, "");
  return host === "runway.gmac.io" || host === "runway-delivery-staging.gmac.workers.dev";
}

// A missing stage marker cannot turn either hosted route into a standalone installation.
export function validDeliveryIdentity(env: DeliveryEnv, requestOrigin: string) {
  const profile =
    env.RUNWAY_HOSTED_STAGE === "staging"
      ? staging
      : env.RUNWAY_HOSTED_STAGE === "production"
        ? production
        : undefined;
  if (!profile) {
    return (
      env.RUNWAY_HOSTED_STAGE === undefined &&
      ![requestOrigin, env.FLIGHTDECK_ORIGIN, env.NATHAN_RESOURCE].some(hostedOrigin)
    );
  }
  return (
    requestOrigin === profile.origin &&
    env.FLIGHTDECK_ORIGIN === profile.origin &&
    env.NATHAN_ORIGIN === profile.nathan &&
    env.NATHAN_ISSUER === profile.nathan + "/api/auth" &&
    env.NATHAN_RESOURCE === profile.origin + "/mcp" &&
    env.KANBANGER_ORIGIN === profile.kanbanger &&
    (profile === staging
      ? validStagingPolicy(env)
      : env.GATEKEEPER_ORIGIN !== stagingPdpOrigin &&
        env.GATEKEEPER_RESOURCE !== stagingPdpAudience) &&
    typeof env.NATHAN?.mcpGrant === "function"
  );
}

function workspaceEntry(raw: string | undefined, workspaceId: string): unknown {
  if (!raw) return;
  try {
    const mapping = JSON.parse(raw);
    if (
      mapping &&
      typeof mapping === "object" &&
      !Array.isArray(mapping) &&
      Object.hasOwn(mapping, workspaceId)
    )
      return mapping[workspaceId];
  } catch {
    // A malformed deployment registration never grants access.
  }
}

// Alarms recheck the same authority as HTTP. Never fall back to the other stage.
export function kanbangerAccess(env: DeliveryEnv, workspaceId: string) {
  const origin = env.KANBANGER_ORIGIN;
  if (!env.KANBANGER || !origin || !validDeliveryIdentity(env, env.FLIGHTDECK_ORIGIN)) return;
  const beta = env.RUNWAY_HOSTED_STAGE === "staging";
  if (!beta && URL.parse(origin)?.hostname.replace(/\.$/, "") === "beta.tasks.gmac.io") return;
  const token = beta ? env.KANBANGER_STAGING_READ_TOKEN : env.KANBANGER_READ_TOKEN;
  const other = beta ? env.KANBANGER_READ_TOKEN : env.KANBANGER_STAGING_READ_TOKEN;
  if (!token || token.trim() !== token || token === other) return;
  const plans = workspaceEntry(
    beta ? env.KANBANGER_STAGING_PLAN_PROJECTS : env.KANBANGER_PLAN_PROJECTS,
    workspaceId,
  );
  if (
    !plans ||
    typeof plans !== "object" ||
    Array.isArray(plans) ||
    !Object.values(plans).some(validId)
  )
    return;
  return { token, origin, plans: plans as Record<string, unknown> };
}

// Staging can reach only explicitly registered sandbox destinations. The executor
// independently fences each physical target and holds no production credentials.
export function allowsDeployment(env: DeliveryEnv, workspaceId: string, environmentId: string) {
  if (!validDeliveryIdentity(env, env.FLIGHTDECK_ORIGIN)) return false;
  if (env.RUNWAY_HOSTED_STAGE !== "staging") return true;
  const ids = workspaceEntry(env.RUNWAY_STAGING_ENVIRONMENT_IDS, workspaceId);
  return Array.isArray(ids) && ids.every(validId) && ids.includes(environmentId);
}
