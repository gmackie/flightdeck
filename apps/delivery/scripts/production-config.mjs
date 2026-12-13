import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { productionMap, productionRegistration } from "../src/production-pdp.ts";

import { connectServices, servicePins } from "./production-services.mjs";

const issuer = "https://id.gmac.io/api/auth";
function registrationMatches(bindings, pin) {
  if (!Array.isArray(bindings) || bindings.some((b) => b.name?.startsWith("STAGING_")))
    return false;
  function binding(name, type = "plain_text") {
    const hits = bindings.filter((b) => b.name === name);
    if (hits.length !== 1 || hits[0].type !== type)
      throw new Error("Missing or ambiguous PDP binding");
    return hits[0].text;
  }
  binding("NATHAN_DIRECTORY_CLIENT_SECRET", "secret_text");
  const providers = JSON.parse(binding("AUTHZEN_IDENTITY_PROVIDERS"));
  const pip = JSON.parse(binding("NATHAN_PIP"));
  const audience = pin.origin + "/mcp";
  const provider = providers[0];
  return (
    binding("PRODUCTION_PRODUCT") === "runway" &&
    binding("PRODUCTION_RESOURCE_ID") === pin.resourceId &&
    binding("AUTHZEN_PDP_ORIGIN") === pin.origin &&
    binding("AUTHZEN_PDP_AUDIENCE") === audience &&
    binding("AUTHZEN_PDP_ALLOWED_CLIENT_IDS") === pin.pdpClientId &&
    Array.isArray(providers) &&
    providers.length === 1 &&
    provider.kind === "oidc" &&
    provider.issuer === issuer &&
    provider.jwksUri === issuer + "/jwks" &&
    provider.audience === audience &&
    Array.isArray(provider.algorithms) &&
    provider.algorithms.length === 1 &&
    provider.algorithms[0] === "EdDSA" &&
    Number.isInteger(provider.maxTokenLifetimeSeconds) &&
    provider.maxTokenLifetimeSeconds > 0 &&
    provider.maxTokenLifetimeSeconds <= 300 &&
    provider.accessTokenProfile?.kind === "rfc9068" &&
    provider.kindClaim?.name === "principal_kind" &&
    provider.kindClaim.values?.agent === "agent" &&
    Object.keys(provider.kindClaim.values).length === 1 &&
    Array.isArray(provider.allowedClientIds) &&
    provider.allowedClientIds.length === 1 &&
    provider.allowedClientIds[0] === pin.pdpClientId &&
    pip.issuer === issuer &&
    typeof provider.id === "string" &&
    !!provider.id &&
    pip.providerId === provider.id &&
    typeof pip.clientId === "string" &&
    !!pip.clientId.trim() &&
    ![pin.appClientId, pin.pdpClientId].includes(pip.clientId) &&
    Array.isArray(pip.applications) &&
    pip.applications.length === 1 &&
    pip.applications[0].app === "flightdeck" &&
    pip.applications[0].tenant === pin.tenant
  );
}

// Read-only verification of the protected installation output. The Cloudflare
// credential belongs to the approval runner and is never copied into Wrangler.
export async function productionConfig(env, request = fetch) {
  const pin = productionRegistration(env.RUNWAY_PRODUCTION_PDP);
  assert.ok(pin, "Missing or invalid production policy registration");
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  assert.ok(
    /^[a-f0-9]{32}$/.test(account) && env.CLOUDFLARE_API_TOKEN,
    "Cloudflare readback required",
  );
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  const prod = config.env.production;
  assert.ok(
    prod.name === "runway-delivery" &&
      prod.vars.RUNWAY_HOSTED_STAGE === "production" &&
      prod.workers_dev === false &&
      prod.preview_urls === false &&
      !prod.services.some((s) => s.binding === "GATEKEEPER" || s.service === pin.service) &&
      !config.services.some((s) => s.service === pin.service) &&
      ![config.name, prod.name].includes(pin.service),
    "Unexpected controller profile",
  );
  const metadata = async (path) => {
    const response = await request("https://api.cloudflare.com/client/v4/" + path, {
      headers: { authorization: "Bearer " + env.CLOUDFLARE_API_TOKEN },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    const body = response.ok && (await response.json().catch(() => null));
    assert.ok(
      body?.success === true && body.result,
      "Cannot verify Cloudflare production metadata",
    );
    return body;
  };
  const get = async (path) => (await metadata("accounts/" + account + "/workers/" + path)).result;
  const services =
    env.RUNWAY_PRODUCTION_SERVICES === undefined
      ? null
      : servicePins(env.RUNWAY_PRODUCTION_SERVICES, [
          pin.service,
          config.name,
          prod.name,
          ...prod.services.map((s) => s.service),
          ...config.services.map((s) => s.service),
        ]);
  // A Worker can also be public through a route on a different zone.
  // The independent installation reader must cover every zone in this account.
  const zones = [];
  for (let page = 1; ; page++) {
    const { result, result_info: info } = await metadata(
      "zones?account.id=" + account + "&per_page=50&page=" + page,
    );
    assert.ok(
      Array.isArray(result) &&
        info?.page === page &&
        Number.isSafeInteger(info.total_pages) &&
        info.total_pages >= page &&
        result.every((z) => z.account?.id === account && /^[0-9a-f]{32}$/.test(z.id)),
      "Cannot verify Cloudflare zone inventory",
    );
    zones.push(...result);
    if (page === info.total_pages) {
      assert.ok(
        zones.some((z) => z.name === "gmac.io" && z.status === "active") &&
          new Set(zones.map((z) => z.id)).size === info.total_count &&
          zones.length === info.total_count,
        "Incomplete or crossed production zone inventory",
      );
      break;
    }
  }
  const inspect = async (pin) => {
    const script = "scripts/" + pin.service;
    const dev = await get(script + "/subdomain");
    const domains = await get("domains?service=" + pin.service);
    assert.ok(
      dev.enabled === false &&
        dev.previews_enabled === false &&
        Array.isArray(domains) &&
        domains.length === 0,
      "Public Gatekeeper Worker refused",
    );
    for (let i = 0; i < zones.length; i += 5) {
      await Promise.all(
        zones.slice(i, i + 5).map(async (zone) => {
          const { result } = await metadata("zones/" + zone.id + "/workers/routes");
          assert.ok(
            Array.isArray(result) && !result.some((route) => route.script === pin.service),
            "Public private service route refused",
          );
        }),
      );
    }
    const deployed = (await get(script + "/deployments")).deployments?.[0]?.versions;
    assert.ok(
      Array.isArray(deployed) &&
        deployed.length === 1 &&
        deployed[0].percentage === 100 &&
        deployed[0].version_id === pin.versionId,
      "Unreviewed private service deployment",
    );
    const version = await get(script + "/versions/" + pin.versionId);
    assert.ok(
      version.id === pin.versionId && Array.isArray(version.resources?.bindings),
      "Missing private Worker metadata",
    );
    return version.resources.bindings;
  };
  const live = await inspect(pin);
  try {
    assert.ok(registrationMatches(live, pin));
  } catch {
    throw new Error("Gatekeeper production version does not match the reviewed registration");
  }
  prod.services.push({ binding: "GATEKEEPER", service: pin.service });
  Object.assign(prod.vars, {
    RUNWAY_PRODUCTION_PDP: JSON.stringify(pin),
    NATHAN_CLIENT_ID: pin.appClientId,
    PDP_OAUTH_CLIENT_ID: pin.pdpClientId,
    GATEKEEPER_ORIGIN: pin.origin,
    GATEKEEPER_RESOURCE: pin.origin + "/mcp",
    FLIGHTDECK_GATEKEEPER_RESOURCES: productionMap(pin.resourceId),
  });
  if (services) await connectServices(prod, services, live, pin.workspaceId, inspect);
  // Keep the production environment explicit. An accidental default invocation
  // must never publish production settings as the staging service.
  return config;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  assert.ok(process.env.RUNWAY_PRODUCTION_SERVICES, "Protected delivery service pins required");
  await writeFile(
    ".wrangler-production.json",
    JSON.stringify(await productionConfig(process.env)),
    { mode: 0o600, flag: "wx" },
  );
}
