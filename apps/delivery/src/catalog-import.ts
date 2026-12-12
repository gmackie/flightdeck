import { DeliveryError, digest, requireCondition as ensure } from "@flightdeckhq/delivery";
import { authorize } from "./auth.ts";
import type { AuthContext, DeliveryEnv } from "./bindings.ts";
import { previewCatalogSources } from "./catalog-sources.ts";

type Pin = Parameters<typeof previewCatalogSources>[1] & { forgejoSha256: string };
type Import = { handoff: string; forgejo: string };
type Catalog = Awaited<ReturnType<typeof previewCatalogSources>>;
type Receipt = {
  revision: string;
  importedAt: number;
  importedBy: string;
  catalogSha256: string;
  forgejoSha256: string;
  inventoryDigest: string;
  counts: Record<string, number>;
  executionEnabled: false;
  writerTransfer: false;
};
const hash = /^[0-9a-f]{64}$/;
function pinFor(raw: string | undefined, workspaceId: string): Pin {
  let pin: Pin;
  try {
    pin = JSON.parse(raw ?? "null");
  } catch {
    throw new DeliveryError("catalog_not_configured", "Configure a reviewed catalog pin.", 503);
  }
  ensure(
    pin?.workspaceId === workspaceId &&
      typeof pin.sourceWorkspaceId === "string" &&
      /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(pin.sourceWorkspaceId) &&
      typeof pin.sha256 === "string" &&
      hash.test(pin.sha256) &&
      typeof pin.forgejoSha256 === "string" &&
      hash.test(pin.forgejoSha256) &&
      pin.forgejoOrigin === "https://git.forgegraf.com",
    "catalog_not_configured",
    "Configure a reviewed catalog pin for this workspace.",
    503,
  );
  return pin;
}

async function reconcile(input: Import, pin: Pin): Promise<Catalog> {
  try {
    const inventory = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(input.forgejo),
    );
    if (
      Array.from(new Uint8Array(inventory), (b) => b.toString(16).padStart(2, "0")).join("") !==
      pin.forgejoSha256
    )
      throw Error();
    const catalog = await previewCatalogSources(input.handoff, pin, JSON.parse(input.forgejo));
    if (!catalog.products.length) throw Error();
    return catalog;
  } catch {
    throw new DeliveryError(
      "catalog_mismatch",
      "The files do not match the reviewed Atlas and Forgejo inventory. Check workspace, digests and references.",
      409,
    );
  }
}

function counts(catalog: Catalog) {
  return {
    products: catalog.products.length,
    systems: catalog.products.reduce((n, p) => n + p.systems.length, 0),
    projects: catalog.products.flatMap((p) => p.systems).filter((s) => s.projectId !== null).length,
    components: catalog.components.length,
    repositories: catalog.repositories.length,
    repositoriesForReview: catalog.repositories.filter((r) => r.blockers.length).length,
    componentsWithoutRepository: catalog.components.filter((c) => !c.repositoryId).length,
    workloads: catalog.workloads.length,
    schedules: catalog.workloads.filter((w) => w.type === "schedule").length,
    targetsForReview: catalog.workloads.filter((w) => w.needsHostReview || w.needsScriptReview)
      .length,
  };
}

/** One immutable projection per deployment-controlled pin. No flight, writer or scheduling effects. */
export async function workspaceCatalog(
  env: DeliveryEnv,
  sql: SqlStorage,
  auth: AuthContext,
  workspaceId: string,
  input?: Import,
) {
  await authorize(
    auth,
    input ? "runway.catalog.import" : "flightdeck.read",
    { workspaceId, kind: "workspace", id: workspaceId },
    {
      origin: env.GATEKEEPER_ORIGIN,
      resources: env.FLIGHTDECK_GATEKEEPER_RESOURCES,
      binding: env.GATEKEEPER,
    },
  );
  const pin = pinFor(env.RUNWAY_CATALOG_PIN, workspaceId);
  const revision = await digest({
    schema: "runway-catalog/v1",
    workspaceId,
    sourceWorkspaceId: pin.sourceWorkspaceId,
    forgejoOrigin: pin.forgejoOrigin,
    catalogSha256: pin.sha256,
    forgejoSha256: pin.forgejoSha256,
  });
  if (input) {
    const catalog = await reconcile(input, pin);
    const inventoryDigest = await digest(catalog);
    const payload = JSON.stringify(catalog);
    ensure(
      new TextEncoder().encode(payload).byteLength <= 1048576,
      "catalog_too_large",
      "The normalized inventory exceeds 1 MiB.",
      413,
    );
    const receipt: Receipt = {
      revision,
      importedAt: Date.now(),
      importedBy: auth.principalId,
      catalogSha256: pin.sha256,
      forgejoSha256: pin.forgejoSha256,
      inventoryDigest,
      counts: counts(catalog),
      executionEnabled: false,
      writerTransfer: false,
    };
    // A single SQLite statement records data and provenance. Concurrent replay returns the first receipt.
    sql.exec(
      "INSERT INTO runway_catalog(revision,receipt,payload) VALUES (?,?,?) ON CONFLICT(revision) DO NOTHING",
      revision,
      JSON.stringify(receipt),
      payload,
    );
  }
  const stored = sql
    .exec<{ receipt: string; payload: string }>(
      "SELECT receipt,payload FROM runway_catalog WHERE revision=?",
      revision,
    )
    .toArray()[0];
  ensure(
    stored,
    "catalog_not_imported",
    "This workspace has no import for its active catalog pin.",
    404,
  );
  const receipt = JSON.parse(stored.receipt) as Receipt;
  if (input) return receipt;
  const catalog = JSON.parse(stored.payload) as Catalog;
  ensure(
    receipt.revision === revision &&
      catalog.workspaceId === workspaceId &&
      (await digest(catalog)) === receipt.inventoryDigest,
    "catalog_unavailable",
    "Unable to verify the stored catalog revision.",
    503,
  );
  return { receipt, catalog };
}
