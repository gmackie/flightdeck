// Node 24. Run offline validation before transmitting either private inventory file.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { digest } from "@flightdeckhq/delivery";
import { previewCatalogSources } from "../src/catalog-sources.ts";

const [directory, origin, mode = "--check"] = process.argv.slice(2);
if (
  !directory ||
  !["https://runway.gmac.io", "https://runway-delivery-staging.gmac.workers.dev"].includes(
    origin,
  ) ||
  !["--check", "--apply", "--verify"].includes(mode)
)
  throw Error(
    "Usage: node scripts/import-catalog.mjs <private-folder> <Runway HTTPS origin> [--check|--apply|--verify]",
  );
const read = (name) => readFileSync(join(directory, name), "utf8");
const pin = JSON.parse(read("runway-catalog-pin.json"));
const handoff = read("catalog-preview/handoff.json"),
  forgejo = read("forgejo-refs.json");
if (
  pin.forgejoOrigin !== "https://git.forgegraf.com" ||
  pin.forgejoSha256 !== createHash("sha256").update(forgejo).digest("hex")
)
  throw Error("Invalid Forgejo pin");
const catalog = await previewCatalogSources(handoff, pin, JSON.parse(forgejo));
const body = JSON.stringify({ handoff, forgejo });
if (Buffer.byteLength(body) > 524288 || !catalog.products.length)
  throw Error("Invalid catalog size");
const inventoryDigest = await digest(catalog);
if (mode === "--check") {
  console.log(
    JSON.stringify(
      {
        mode,
        inventoryDigest,
        products: catalog.products.length,
        repositories: catalog.repositories.length,
        components: catalog.components.length,
        workloads: catalog.workloads.length,
      },
      null,
      2,
    ),
  );
} else {
  const token = process.env.RUNWAY_APPLICATION_TOKEN,
    pdp = process.env.RUNWAY_PDP_TOKEN;
  if (!token || !pdp) throw Error("Provide RUNWAY_APPLICATION_TOKEN and RUNWAY_PDP_TOKEN.");
  const url =
    origin + "/api/v1/workspaces/" + encodeURIComponent(pin.workspaceId) + "/migration/catalog";
  async function api(method) {
    const response = await fetch(url, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      headers: {
        Authorization: "Bearer " + token,
        "X-Gatekeeper-Authorization": "Bearer " + pdp,
        "Content-Type": "application/json",
      },
      ...(method === "POST" ? { body } : {}),
    });
    if (!response.ok) {
      const code = (await response.json().catch(() => null))?.error?.code;
      throw Error(
        method +
          " returned HTTP " +
          response.status +
          (/^[a-z_]{1,64}$/.test(code) ? " (" + code + ")" : ""),
      );
    }
    return response.json();
  }
  const written = mode === "--apply" ? await api("POST") : null;
  const { receipt, catalog: stored } = await api("GET");
  if (
    !isDeepStrictEqual(catalog, stored) ||
    receipt.inventoryDigest !== inventoryDigest ||
    receipt.catalogSha256 !== pin.sha256 ||
    receipt.forgejoSha256 !== pin.forgejoSha256 ||
    receipt.executionEnabled !== false ||
    receipt.writerTransfer !== false ||
    (mode === "--apply" && !isDeepStrictEqual(written, receipt))
  )
    throw Error("Runway catalog readback mismatch");
  console.log(JSON.stringify({ mode, origin, verified: true, receipt }, null, 2));
}
