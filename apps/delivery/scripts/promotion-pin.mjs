// Run only in the trusted upload verifier. The two roots must represent separate
// storage boundaries. No deployment credentials or provider calls are needed.
import { readFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { canonical, digest } from "../../../packages/delivery/src/hash.ts";
import { registration } from "../src/worker-promotion.ts";
import { verifyWorkerPackage } from "./worker-package.mjs";

export async function promotionPin(folder, readback, record, targets) {
  if (!readback || (await realpath(folder)) === (await realpath(readback)))
    throw Error("Independent readback required");
  const checked = await verifyWorkerPackage(folder, record.packageDigest, readback);
  const { sealed, release } = JSON.parse(
    await readFile(join(folder, "worker-package.json"), "utf8"),
  );
  if (
    !checked.readbackBytesCompared ||
    release.versionMetadata !== "CF_VERSION_METADATA" ||
    record.product !== release.product ||
    record.version.id !== record.candidateVersion ||
    !record.version.resources?.script?.etag ||
    record.version.annotations?.["workers/message"] !== "runway:" + checked.artifact.digest ||
    !record.version.resources.bindings?.some(
      (b) => b.type === "version_metadata" && b.name === "CF_VERSION_METADATA",
    )
  )
    throw Error("Uploaded Worker version not verified");
  const pin = {
    account: record.account,
    product: record.product,
    stage: record.stage,
    targetId: record.targetId,
    targetDigest: record.targetDigest,
    environmentId: record.environmentId,
    stagingEnvironmentId: record.stagingEnvironmentId,
    epoch: record.epoch,
    deployment: record.deployment,
    candidateVersion: record.candidateVersion,
    resourcesDigest: await digest(record.version.resources),
    configurationDigest: record.configurationDigest,
    packageDigest: checked.artifact.digest,
    sealed,
  };
  await registration({
    PROMOTION: canonical(pin),
    STAGE: record.stage,
    DEPLOY_TARGETS: JSON.stringify(targets),
  });
  return pin;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [folder, readback, record, targets, file] = process.argv.slice(2);
    const parse = async (path) => JSON.parse(await readFile(path, "utf8"));
    const pin = await promotionPin(folder, readback, await parse(record), await parse(targets));
    await writeFile(file, canonical(pin), { mode: 0o600, flag: "wx" });
    console.log("Verified promotion pin", await digest(pin));
  } catch {
    console.error("Promotion pin unavailable. Verify independent release and version evidence.");
    process.exitCode = 1;
  }
}
