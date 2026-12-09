import { cpSync, rmSync } from "node:fs";

const app = new URL("../", import.meta.url);
const prototype = new URL("../../../docs/prototypes/flightdeck/dist/", import.meta.url);
const assets = new URL(".assets/", app);

rmSync(assets, { recursive: true, force: true });
cpSync(new URL("public/", app), assets, { recursive: true });
cpSync(prototype, new URL("prototype/", assets), { recursive: true });
cpSync(new URL("appearance.js", prototype), new URL("appearance.js", assets));
