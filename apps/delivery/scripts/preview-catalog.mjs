import { readFileSync } from "node:fs";
import { previewCatalogSources } from "../src/catalog-sources.ts";

const [snapshot, approval, forgejo] = process.argv.slice(2);
if (!forgejo) throw Error("Expected handoff.json review.json forgejo.json");
const read = (file) => readFileSync(file, "utf8");
console.log(
  JSON.stringify(
    await previewCatalogSources(
      read(snapshot),
      JSON.parse(read(approval)),
      JSON.parse(read(forgejo)),
    ),
    null,
    2,
  ),
);
