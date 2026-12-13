import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import {
  stagingClients,
  stagingDeliveryMap,
  stagingDeliveryResource,
  stagingPdpAudience,
  stagingPdpOrigin,
  validStagingPolicy,
} from "../src/staging-pdp.ts";

function stagingWorker(raw) {
  let workers;
  try {
    workers = JSON.parse(raw);
  } catch {
    throw new Error("Missing or invalid Gatekeeper staging stack outputs");
  }
  assert.ok(
    workers &&
      Object.keys(workers).length === 2 &&
      [workers.atlas, workers.runway].every(
        (name) => typeof name === "string" && /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(name),
      ) &&
      workers.atlas !== workers.runway,
    "Require two distinct private Worker names from GatekeeperStagingPdp",
  );
  return workers.runway;
}

export async function stagingConfig(env, request = fetch) {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.equal(config.name, "runway-delivery-staging");
  assert.equal(config.vars.RUNWAY_HOSTED_STAGE, "staging");
  assert.ok(
    validStagingPolicy(config.vars) && !config.services.some((s) => s.binding === "GATEKEEPER"),
  );
  const service = stagingWorker(env.GATEKEEPER_STAGING_WORKERS);
  assert.ok(
    !service.startsWith("gatekeeper-console-") &&
      !config.env.production.services.some((s) => s.service === service),
    "Production binding refused",
  );
  assert.ok(
    stagingClients(env.APP_CLIENT_ID, env.PDP_CLIENT_ID),
    "Require distinct Nathan clients",
  );
  assert.ok(env.PDP_AUDIENCE === stagingPdpAudience, "Unexpected staging PDP audience");
  assert.ok(env.DELIVERY_RESOURCE === stagingDeliveryResource, "Unexpected delivery resource");
  assert.ok(env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN, "Cloudflare readback required");

  // The protected stack outputs select the service. Independently check the deployed
  // product, audience, resource and allowed client before binding it to Runway.
  const response = await request(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID)}/workers/scripts/${service}/settings`,
    {
      headers: { authorization: "Bearer " + env.CLOUDFLARE_API_TOKEN },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    },
  );
  assert.ok(response.ok, "Cannot read the Gatekeeper staging Worker settings");
  const settings = await response.json().catch(() => null);
  const bindings = settings?.result?.bindings;
  assert.ok(
    settings?.success === true && Array.isArray(bindings),
    "Missing Gatekeeper staging metadata",
  );
  for (const [name, expected] of Object.entries({
    STAGING_PRODUCT: "runway",
    STAGING_RESOURCE_ID: stagingDeliveryResource,
    AUTHZEN_PDP_ORIGIN: stagingPdpOrigin,
    AUTHZEN_PDP_AUDIENCE: stagingPdpAudience,
    AUTHZEN_PDP_ALLOWED_CLIENT_IDS: env.PDP_CLIENT_ID,
  })) {
    const matches = bindings.filter((binding) => binding?.name === name);
    assert.ok(
      matches.length === 1 && matches[0].type === "plain_text" && matches[0].text === expected,
      "Gatekeeper staging registration mismatch for " + name,
    );
  }

  delete config.env;
  config.services.push({ binding: "GATEKEEPER", service });
  Object.assign(config.vars, {
    NATHAN_CLIENT_ID: env.APP_CLIENT_ID,
    PDP_OAUTH_CLIENT_ID: env.PDP_CLIENT_ID,
    GATEKEEPER_RESOURCE: stagingPdpAudience,
    FLIGHTDECK_GATEKEEPER_RESOURCES: stagingDeliveryMap,
  });
  return config;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const config = await stagingConfig(process.env);
  await writeFile(".wrangler-staging.json", JSON.stringify(config), { mode: 0o600, flag: "wx" });
}
