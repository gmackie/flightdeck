export const productionPin = {
  workspaceId: "e3d5ca9f-afaa-4276-8b8b-494eeaa80457",
  resourceId: "acme-policy",
  tenant: "fixture-tenant",
  origin: "https://runway-fixture.gmac.io",
  service: "runway-policy-fixture",
  versionId: "00000000-0000-4000-8000-000000000111",
  appClientId: "nmcp_" + "a".repeat(43),
  pdpClientId: "nmcp_" + "b".repeat(43),
};

export const productionVars = {
  RUNWAY_PRODUCTION_PDP: JSON.stringify(productionPin),
  NATHAN_CLIENT_ID: productionPin.appClientId,
  PDP_OAUTH_CLIENT_ID: productionPin.pdpClientId,
  GATEKEEPER_ORIGIN: productionPin.origin,
  GATEKEEPER_RESOURCE: productionPin.origin + "/mcp",
  GATEKEEPER_SCOPES: "authzen:evaluate",
  FLIGHTDECK_GATEKEEPER_RESOURCES: JSON.stringify({
    [productionPin.workspaceId]: { delivery: productionPin.resourceId },
  }),
};
