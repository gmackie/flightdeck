// Read exact reviewed paths. Only an allowlist of provider metadata leaves this process.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { previewCatalogSources } from "../src/catalog-sources.ts";

const host = "https://git.forgegraf.com";
export async function observeForgejo(handoff, pin, token, request = fetch) {
  if (pin.forgejoOrigin !== host || !token)
    throw Error("Supply the Forgejo pin and RUNWAY_FORGEJO_READ_TOKEN.");
  const reviewed = await previewCatalogSources(handoff, pin, []);
  const inventory = [];
  const get = async (path, optional = false) => {
    const response = await request(host + "/api/v1/repos/" + path, {
      headers: { accept: "application/json", authorization: "token " + token },
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    if (optional && response.status === 404) return null;
    if (!response.ok) throw Error("Forgejo returned HTTP " + response.status);
    return response.json();
  };
  for (const { legacyPath } of reviewed.repositories) {
    const repo = await get(legacyPath, true);
    if (!repo) continue;
    const { id, full_name, html_url, default_branch, archived, mirror, empty } = repo;
    if (
      full_name.toLowerCase() !== legacyPath.toLowerCase() ||
      html_url !== host + "/" + full_name ||
      typeof default_branch !== "string" ||
      !default_branch ||
      default_branch === "." ||
      default_branch === ".."
    )
      throw Error("Forgejo repository identity changed. Review the mapping before continuing.");
    const branch = empty
      ? null
      : await get(legacyPath + "/branches/" + encodeURIComponent(default_branch));
    if (!empty && (branch?.name !== default_branch || !branch.commit?.id))
      throw Error("Missing default branch evidence");
    inventory.push({
      id,
      full_name,
      html_url,
      default_branch,
      archived,
      mirror,
      empty,
      push: repo.permissions?.push === true,
      ...(branch ? { head: branch.commit.id } : {}),
    });
  }
  if (reviewed.repositories.length && !inventory.length)
    throw Error("No reviewed repository was visible. Check the read grant.");
  await previewCatalogSources(handoff, pin, inventory);
  const forgejo = JSON.stringify(inventory, null, 2) + "\n";
  const { workspaceId, sourceWorkspaceId, sha256 } = pin;
  return {
    forgejo,
    pin: {
      workspaceId,
      sourceWorkspaceId,
      sha256,
      forgejoOrigin: host,
      forgejoSha256: createHash("sha256").update(forgejo).digest("hex"),
    },
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [folder] = process.argv.slice(2);
  if (!folder)
    throw Error(
      "Expected a private directory containing the reviewed handoff and catalog-pin.json.",
    );
  const read = (path) => readFileSync(join(folder, path), "utf8");
  const { forgejo, pin } = await observeForgejo(
    read("catalog-preview/handoff.json"),
    JSON.parse(read("catalog-pin.json")),
    process.env.RUNWAY_FORGEJO_READ_TOKEN,
  );
  const save = (name, data) => writeFileSync(join(folder, name), data, { flag: "wx", mode: 0o600 });
  save("forgejo-refs.json", forgejo);
  save("runway-catalog-pin.json", JSON.stringify(pin, null, 2) + "\n");
  console.log("Review the candidate Forgejo snapshot and pin before publishing.");
}
