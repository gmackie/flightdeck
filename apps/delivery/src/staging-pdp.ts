import type { DeliveryEnv } from "./bindings.ts";

export const stagingPdpOrigin = "https://gatekeeper-runway-stg.gmac.io";
export const stagingPdpAudience = stagingPdpOrigin + "/mcp";
const workspace = "e3d5ca9f-afaa-4276-8b8b-494eeaa80457";
export const stagingDeliveryResource = "runway-delivery-" + workspace;
export const stagingDeliveryMap = JSON.stringify({
  [workspace]: { delivery: stagingDeliveryResource },
});

export function stagingClients(app?: string, pdp?: string) {
  return (
    typeof app === "string" &&
    typeof pdp === "string" &&
    /^[^\s,]{1,512}$/.test(app) &&
    /^[^\s,]{1,512}$/.test(pdp) &&
    app !== pdp
  );
}

// Only two profiles are valid. An anonymous preview has no policy binding or grants.
// The activation workflow emits the canonical single-workspace map above.
export function validStagingPolicy(env: DeliveryEnv) {
  if (
    env.GATEKEEPER_ORIGIN !== stagingPdpOrigin ||
    env.GATEKEEPER_SCOPES !== "authzen:evaluate" ||
    env.NATHAN_SCOPES !== "flightdeck:read flightdeck:write"
  )
    return false;
  if (env.GATEKEEPER === undefined)
    return (
      env.NATHAN_CLIENT_ID === "" &&
      env.PDP_OAUTH_CLIENT_ID === undefined &&
      env.GATEKEEPER_RESOURCE === "" &&
      env.FLIGHTDECK_GATEKEEPER_RESOURCES === "{}"
    );
  return (
    typeof env.GATEKEEPER?.fetch === "function" &&
    stagingClients(env.NATHAN_CLIENT_ID, env.PDP_OAUTH_CLIENT_ID) &&
    env.GATEKEEPER_RESOURCE === stagingPdpAudience &&
    env.FLIGHTDECK_GATEKEEPER_RESOURCES === stagingDeliveryMap
  );
}
