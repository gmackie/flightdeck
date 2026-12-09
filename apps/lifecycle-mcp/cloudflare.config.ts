import { bindings, defineConfig } from "cf/config";

/**
 * Secret-like files were detected but not read or migrated: .env.example. Only `secrets.required` entries are migrated.
 * @see https://developers.cloudflare.com/workers/configuration/secrets/
 */

export default defineConfig({
  worker: {
    name: "flightdeck-lifecycle-mcp",
    compatibilityDate: "2026-11-17",
    entrypoint: "src/index.ts",
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
    },
    env: {
      LIFECYCLE_MCP_ENVIRONMENT: bindings.text("production"),
      LIFECYCLE_MCP_SOURCE: bindings.text("disabled"),
      ACCESS_TEAM_DOMAIN: bindings.text(""),
      ACCESS_AUD: bindings.text(""),
      LIFECYCLE_MCP_RESOURCE: bindings.text(""),
      LIFECYCLE_MCP_MIN_COHORT: bindings.text("5"),
      LIFECYCLE_MCP_ALLOWED_ORIGINS: bindings.text(""),
      LIFECYCLE_MCP_DEV: bindings.text("0"),
    },
  },
});
