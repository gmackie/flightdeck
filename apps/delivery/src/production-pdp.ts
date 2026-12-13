import type { DeliveryEnv } from "./bindings.ts";

const workspace = "e3d5ca9f-afaa-4276-8b8b-494eeaa80457";
const nonProduction =
  /(?:^|-)(?:stg|stage|staging|dev|development|test|beta|preview|console|atlas|legacy)(?:-|$)/;
const label = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/;
const id = /^[a-zA-Z0-9._:-]{1,256}$/;
const fields = [
  "appClientId",
  "origin",
  "pdpClientId",
  "resourceId",
  "service",
  "tenant",
  "versionId",
  "workspaceId",
] as const;
const publicClient = /^nmcp_[a-zA-Z0-9_-]{20,80}$/;
export function productionClients(app: string, pdp: string) {
  return app !== pdp && publicClient.test(app) && publicClient.test(pdp);
}

export function productionPdpOrigin(origin: string) {
  const host = /^https:\/\/([a-z0-9-]+)\.gmac\.io$/.exec(origin)?.[1];
  return (
    !!host &&
    label.test(host) &&
    host !== "runway" &&
    host.split("-").includes("runway") &&
    !nonProduction.test(host)
  );
}

// An independent installation supplies the reviewed registration. Never derive it
// from a request, the shared console, or the staging stack.
export function productionRegistration(raw?: string) {
  if (!raw || raw.length > 4096) return;
  try {
    const pin = JSON.parse(raw);
    if (
      !pin ||
      Object.keys(pin).length !== fields.length ||
      !fields.every((key) => Object.hasOwn(pin, key) && typeof pin[key] === "string") ||
      !label.test(pin.service) ||
      nonProduction.test(pin.service) ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(pin.versionId) ||
      !productionPdpOrigin(pin.origin) ||
      pin.workspaceId !== workspace ||
      !id.test(pin.resourceId) ||
      !id.test(pin.tenant) ||
      pin.tenant === workspace ||
      !productionClients(pin.appClientId, pin.pdpClientId)
    )
      return;
    return pin as Record<(typeof fields)[number], string>;
  } catch {
    return;
  }
}

export function productionMap(resource: string) {
  return JSON.stringify({ [workspace]: { delivery: resource } });
}

export function validProductionPolicy(env: DeliveryEnv) {
  const pin = productionRegistration(env.RUNWAY_PRODUCTION_PDP);
  return (
    !!pin &&
    typeof env.GATEKEEPER?.fetch === "function" &&
    env.GATEKEEPER_ORIGIN === pin.origin &&
    env.GATEKEEPER_RESOURCE === pin.origin + "/mcp" &&
    env.NATHAN_CLIENT_ID === pin.appClientId &&
    env.PDP_OAUTH_CLIENT_ID === pin.pdpClientId &&
    env.NATHAN_SCOPES === "flightdeck:read flightdeck:write" &&
    env.GATEKEEPER_SCOPES === "authzen:evaluate" &&
    env.FLIGHTDECK_GATEKEEPER_RESOURCES === productionMap(pin.resourceId)
  );
}
