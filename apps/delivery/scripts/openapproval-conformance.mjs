import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join, resolve } from "node:path";

// Optional cross-repository qualification. Both checkouts must already have their pinned dependencies.
const checkout = process.env.RUNWAY_OPENAPPROVAL_CHECKOUT;
if (
  !checkout ||
  !isAbsolute(checkout) ||
  !existsSync(join(checkout, "contracts/runway-clearance.ts"))
) {
  throw new Error(
    "Set RUNWAY_OPENAPPROVAL_CHECKOUT to the absolute reviewed OpenApproval companion checkout.",
  );
}
const root = resolve(import.meta.dirname, "..");
const run = (command, args, cwd, env = process.env) => {
  const result = spawnSync(command, args, { cwd, env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
};
run("npm", ["run", "build"], root);
run("npm", ["run", "build:bridge"], checkout);
const companionRequire = createRequire(join(checkout, "package.json"));
run(
  process.execPath,
  ["--experimental-strip-types", "--test", "test/worker.integration.ts"],
  root,
  {
    ...process.env,
    RUNWAY_OPENAPPROVAL_WORKER: join(checkout, ".openapproval/build/worker.js"),
    // Use the companion's pinned newer runtime without changing either production compatibility date.
    RUNWAY_WORKER_TEST_RUNTIME: companionRequire.resolve("miniflare"),
  },
);
