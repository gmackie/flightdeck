import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

export function catalogPin(raw, source = process.env.RUNWAY_STAGING_SOURCE_WORKSPACE_ID) {
  assert.ok(raw, "Set the reviewed RUNWAY_CATALOG_PIN before deployment");
  const pin = JSON.parse(raw);
  const { workspaceId, sourceWorkspaceId, forgejoOrigin, sha256, forgejoSha256 } = pin;
  const expected = { workspaceId, sourceWorkspaceId, forgejoOrigin, sha256, forgejoSha256 };
  assert.equal(workspaceId, "e3d5ca9f-afaa-4276-8b8b-494eeaa80457");
  assert.match(
    source,
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/,
    "Configure the source workspace independently",
  );
  assert.equal(sourceWorkspaceId, source);
  assert.equal(forgejoOrigin, "https://git.forgegraf.com");
  assert.match(sha256, /^[0-9a-f]{64}$/);
  assert.match(forgejoSha256, /^[0-9a-f]{64}$/);
  assert.equal(
    Object.keys(pin).length,
    Object.keys(expected).length,
    "Unexpected catalog pin keys",
  );
  return JSON.stringify(expected);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(catalogPin(process.env.RUNWAY_CATALOG_PIN));
