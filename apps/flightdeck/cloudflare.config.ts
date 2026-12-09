import { bindings, defineConfig, exports, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "flightdeck",
    compatibilityDate: "2026-11-17",
    entrypoint: "src/index.ts",
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*", "/_fd/*", "/v1/*", "/healthz", "/__dev/*"],
    },
    triggers: [
      triggers.scheduled({
        schedule: "*/5 * * * *",
      }),
    ],
    env: {
      ACCESS_TEAM_DOMAIN: bindings.text(""),
      ACCESS_AUD: bindings.text(""),
      LIFECYCLE_MCP_READ_ENABLED: bindings.text("0"),
      LIFECYCLE_MCP_ACCESS_AUD: bindings.text(""),
      LIFECYCLE_PRIVACY_MODE: bindings.text("disabled"),
      LIFECYCLE_PRIVACY_RESTRICTED: bindings.text("deny"),
      LIFECYCLE_ERASURE_MODE: bindings.text("off"),
      LIFECYCLE_RETENTION_MODE: bindings.text("off"),
      READ_AUTHZ_MODE: bindings.text("legacy"),
      FLIGHTDECK_WORKER_NAME: bindings.text("flightdeck"),
      LIFECYCLE_ADMINS: bindings.text(""),
      FLIGHTDECK_DEV: bindings.text("0"),
      DB: bindings.d1({
        name: "flightdeck",
        id: "fa1402e6-0f7a-4ba0-ba1b-348d0dee8ae1",
      }),
      EVENTS: bindings.pipeline({
        streamId: "ff8610cd69224104bafad28a00accabd",
      }),
      SESSIONS: bindings.pipeline({
        streamId: "a8da4675e9bc42bf838cf3fc2b8fd947",
      }),
      SESSION: bindings.durableObject({
        worker: "flightdeck",
        exportName: "SessionDO",
      }),
      APP: bindings.durableObject({
        worker: "flightdeck",
        exportName: "AppDO",
      }),
    },
    exports: {
      SessionDO: exports.durableObject({
        storage: "sqlite",
      }),
      AppDO: exports.durableObject({
        storage: "sqlite",
      }),
    },
  },
});
