import { DeliveryError } from "@flightdeckhq/delivery";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/unstable/http";
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/unstable/httpapi";
import { type DeliveryCaller, invoke } from "./client.ts";
import * as C from "./schemas.ts";

const root = "/api/v1/workspaces/:workspaceId";
const commands = { "idempotency-key": C.Id };
export const DeliveryApi = HttpApi.make("runway.delivery.v1").add(
  HttpApiGroup.make("delivery").add(
    HttpApiEndpoint.get("executionProviders", `${root}/execution/providers`, {
      params: C.Workspace,
      success: C.ExecutionCatalog,
    }),
    HttpApiEndpoint.post("executionPlan", `${root}/execution/plan`, {
      params: C.Workspace,
      payload: C.ExecutionRequest,
      success: C.ExecutionProposal,
    }),
    HttpApiEndpoint.get("catalogRead", `${root}/migration/catalog`, {
      params: C.Workspace,
      success: Schema.Unknown,
    }),
    HttpApiEndpoint.post("catalogImport", `${root}/migration/catalog`, {
      params: C.Workspace,
      payload: C.CatalogImport,
      success: Schema.Unknown,
    }),
    HttpApiEndpoint.post("forgeGraphImportPreview", `${root}/migration/forgegraph/inspect`, {
      params: C.Workspace,
      payload: C.MigrationInput,
      success: Schema.Unknown,
    }),
    HttpApiEndpoint.get("fleetAdoptionPreview", `${root}/execution/fleets/:providerId/adoption`, {
      params: { ...C.Workspace, providerId: C.Id },
      success: Schema.Unknown,
    }),
    HttpApiEndpoint.post("manifestInspect", `${root}/manifests/inspect`, {
      params: C.Workspace,
      payload: C.ManifestInspectInput,
      success: Schema.Unknown,
    }),
    HttpApiEndpoint.post("manifestLegPlan", `${root}/manifests/legs/plan`, {
      params: C.Workspace,
      payload: C.ManifestLegInput,
      success: Schema.Unknown,
    }),
    HttpApiEndpoint.post("secretIntakePreview", `${root}/secrets/intake/preview`, {
      params: C.Workspace,
      payload: C.SecretIntakeInput,
      success: Schema.Unknown,
    }),
    HttpApiEndpoint.get("status", `${root}/status`, { params: C.Workspace, success: C.Status }),
    HttpApiEndpoint.get("runnerFleet", `${root}/fleet`, {
      params: C.Workspace,
      success: C.RunnerFleetView,
    }),
    HttpApiEndpoint.get("runnerEvents", `${root}/fleet/events`, {
      params: C.Workspace,
      query: { after: Schema.optionalKey(Schema.NumberFromString) },
      success: C.RunnerEvents,
    }),
    HttpApiEndpoint.get("runnerSamples", `${root}/fleet/runners/:runnerId/samples`, {
      params: { ...C.Workspace, runnerId: C.Id },
      query: { limit: Schema.optionalKey(Schema.NumberFromString) },
      success: C.RunnerSamples,
    }),
    HttpApiEndpoint.get("listPlans", `${root}/plans`, { params: C.Workspace, success: C.Plans }),
    HttpApiEndpoint.get("getPlan", `${root}/plans/:planId`, {
      params: { ...C.Workspace, planId: C.Id },
      query: { revision: C.Digest },
      success: C.Plan,
    }),
    HttpApiEndpoint.post("publish", `${root}/plans`, {
      params: C.Workspace,
      payload: C.PlanInput,
      success: C.Plan,
    }),
    HttpApiEndpoint.get("listRuns", `${root}/flights`, { params: C.Workspace, success: C.Runs }),
    HttpApiEndpoint.get("getRun", `${root}/flights/:runId`, { params: C.Flight, success: C.Run }),
    HttpApiEndpoint.post("start", `${root}/flights`, {
      params: C.Workspace,
      headers: commands,
      payload: C.StartInput,
      success: C.Result,
    }),
    HttpApiEndpoint.get("binding", `${root}/flights/:runId/legs/:legId/binding`, {
      params: { ...C.Flight, legId: C.Id },
      success: C.Binding,
    }),
    HttpApiEndpoint.post("clearanceRequest", `${root}/flights/:runId/clearance-requests`, {
      params: C.Flight,
      headers: commands,
      payload: C.ClearanceRequestInput,
      success: Schema.Unknown,
    }),
    HttpApiEndpoint.get("clearanceGet", `${root}/flights/:runId/clearance-requests/:requestId`, {
      params: { ...C.Flight, requestId: C.Id },
      query: {
        legId: C.Id,
        subjectDigest: C.Digest,
        expectedVersion: Schema.NumberFromString,
        verdictId: Schema.optionalKey(C.Id),
      },
      success: Schema.Unknown,
    }),
    HttpApiEndpoint.post("command", `${root}/flights/:runId/commands`, {
      params: C.Flight,
      headers: commands,
      payload: C.Command,
      success: C.Result,
    }),
    HttpApiEndpoint.post("record", `${root}/flights/:runId/receipts`, {
      params: C.Flight,
      headers: commands,
      payload: C.RecordInput,
      success: C.Result,
    }),
    HttpApiEndpoint.get("events", `${root}/flights/:runId/events`, {
      params: C.Flight,
      query: { after: Schema.optionalKey(Schema.NumberFromString) },
      success: C.Events,
    }),
  ),
);

function handle<T>(operation: () => Promise<T>) {
  return Effect.tryPromise({ try: operation, catch: (error) => error }).pipe(
    Effect.catch((error) =>
      Effect.succeed(
        HttpServerResponse.jsonUnsafe(
          error instanceof DeliveryError
            ? {
                error: {
                  code: error.code,
                  message: error.message,
                  ...(error.details ? { details: error.details } : {}),
                },
              }
            : {
                error: {
                  code: "delivery_unavailable",
                  message: "The request could not be completed.",
                },
              },
          {
            status: error instanceof DeliveryError ? error.status : 503,
            headers: {
              "cache-control": "no-store",
              ...(error instanceof DeliveryError && error.details
                ? { "retry-after": String(error.details.retryAfterSeconds) }
                : {}),
            },
          },
        ),
      ),
    ),
  );
}
export async function serveHttpApi(request: Request, caller: DeliveryCaller): Promise<Response> {
  // Effect's default struct decoder strips excess properties. Planning endpoints
  // reject them explicitly so request-supplied environment/credential claims are
  // never silently accepted. Keep validation failures opaque and value-free.
  const clearanceRoute = new URL(request.url).pathname.match(
    /^\/api\/v1\/workspaces\/([^/]+)\/flights\/([^/]+)\/clearance-requests(?:\/([^/]+))?$/,
  );
  if (clearanceRoute) {
    try {
      Schema.decodeUnknownSync(Schema.Struct(C.Flight), { onExcessProperty: "error" })({
        workspaceId: decodeURIComponent(clearanceRoute[1]!),
        runId: decodeURIComponent(clearanceRoute[2]!),
      });
      if (request.method === "POST") {
        if (clearanceRoute[3]) throw new Error("Invalid route");
        Schema.decodeUnknownSync(C.Id)(request.headers.get("idempotency-key"));
        Schema.decodeUnknownSync(C.ClearanceRequestInput, { onExcessProperty: "error" })(
          await request.clone().json(),
        );
      } else if (request.method === "GET") {
        const params = new URL(request.url).searchParams;
        const allowed = new Set(["legId", "subjectDigest", "expectedVersion", "verdictId"]);
        if ([...params.keys()].some((key) => !allowed.has(key) || params.getAll(key).length !== 1))
          throw new Error("Invalid metadata");
        if (!clearanceRoute[3] || !/^\d+$/.test(params.get("expectedVersion") ?? ""))
          throw new Error("Invalid metadata");
        Schema.decodeUnknownSync(C.ClearanceReadInput, { onExcessProperty: "error" })({
          ...Object.fromEntries(params),
          expectedVersion: Number(params.get("expectedVersion")),
          requestId: decodeURIComponent(clearanceRoute[3]),
        });
      }
    } catch {
      return Response.json(
        {
          error: {
            code: "clearance_request_invalid",
            message:
              "Provide only the declared clearance identifiers. Decisions and policy come from the trusted authority.",
          },
        },
        { status: 400, headers: { "cache-control": "no-store" } },
      );
    }
  }
  if (
    request.method === "POST" &&
    /^\/api\/v1\/workspaces\/[^/]+\/migration\/catalog$/.test(new URL(request.url).pathname)
  ) {
    try {
      Schema.decodeUnknownSync(C.CatalogImport, { onExcessProperty: "error" })(
        await request.clone().json(),
      );
    } catch {
      return Response.json(
        {
          error: {
            code: "invalid_catalog_request",
            message: "Provide only the exact Atlas handoff and Forgejo inventory text.",
          },
        },
        { status: 400, headers: { "cache-control": "no-store" } },
      );
    }
  }
  const manifestRoute =
    request.method === "POST"
      ? new URL(request.url).pathname.match(
          /^\/api\/v1\/workspaces\/[^/]+\/manifests\/(inspect|legs\/plan)$/,
        )?.[1]
      : undefined;
  if (manifestRoute) {
    try {
      const body: unknown = await request.clone().json();
      if (manifestRoute === "inspect")
        Schema.decodeUnknownSync(C.ManifestInspectInput, { onExcessProperty: "error" })(body);
      else Schema.decodeUnknownSync(C.ManifestLegInput, { onExcessProperty: "error" })(body);
    } catch {
      return Response.json(
        {
          error: {
            code: "manifest_request_invalid",
            message:
              "Provide only the declared manifest planning inputs; destinations come from the trusted registry.",
          },
        },
        { status: 400, headers: { "cache-control": "no-store" } },
      );
    }
  }
  if (
    request.method === "POST" &&
    /^\/api\/v1\/workspaces\/[^/]+\/secrets\/intake\/preview$/.test(new URL(request.url).pathname)
  ) {
    try {
      Schema.decodeUnknownSync(C.SecretIntakeInput, { onExcessProperty: "error" })(
        await request.clone().json(),
      );
    } catch {
      return Response.json(
        {
          error: {
            code: "secret_intake_request_invalid",
            message:
              "Provide only declared intake metadata. Credentials belong in the protected channel.",
          },
        },
        { status: 400, headers: { "cache-control": "no-store" } },
      );
    }
  }
  const handlers = HttpApiBuilder.group(DeliveryApi, "delivery", (handlers) =>
    handlers
      .handle("executionProviders", ({ params }) =>
        handle(() =>
          invoke(caller, params.workspaceId, { type: "executionProviders" }, C.ExecutionCatalog),
        ),
      )
      .handle("executionPlan", ({ params, payload }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            { type: "executionPlan", input: payload },
            C.ExecutionProposal,
          ),
        ),
      )
      .handle("catalogRead", ({ params }) =>
        handle(() => invoke(caller, params.workspaceId, { type: "catalogRead" }, Schema.Unknown)),
      )
      .handle("catalogImport", ({ params, payload }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            { type: "catalogImport", input: payload },
            Schema.Unknown,
          ),
        ),
      )
      .handle("forgeGraphImportPreview", ({ params, payload }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            { type: "forgeGraphImportPreview", configuration: payload.configuration },
            Schema.Unknown,
          ),
        ),
      )
      .handle("fleetAdoptionPreview", ({ params }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            { type: "fleetAdoptionPreview", providerId: params.providerId },
            Schema.Unknown,
          ),
        ),
      )
      .handle("manifestInspect", ({ params, payload }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            { type: "manifestInspect", manifest: payload.manifest },
            Schema.Unknown,
          ),
        ),
      )
      .handle("manifestLegPlan", ({ params, payload }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            { type: "manifestLegPlan", input: payload },
            Schema.Unknown,
          ),
        ),
      )
      .handle("secretIntakePreview", ({ params, payload }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            { type: "secretIntakePreview", input: payload },
            Schema.Unknown,
          ),
        ),
      )
      .handle("clearanceRequest", ({ params, payload, headers }) =>
        handle(async () => {
          const value = (await invoke(
            caller,
            params.workspaceId,
            {
              type: "clearanceRequest",
              runId: params.runId,
              input: payload,
              commandId: headers["idempotency-key"],
            },
            Schema.Unknown,
          )) as { request: { state: string }; retryAfterSeconds: number | null };
          const pending = value.request.state === "pending";
          return HttpServerResponse.jsonUnsafe(value, {
            status: pending ? 202 : 200,
            headers: {
              "cache-control": "no-store",
              ...(pending && value.retryAfterSeconds
                ? { "retry-after": String(value.retryAfterSeconds) }
                : {}),
            },
          });
        }),
      )
      .handle("clearanceGet", ({ params, query }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            {
              type: "clearanceGet",
              runId: params.runId,
              input: { ...query, requestId: params.requestId },
            },
            Schema.Unknown,
          ),
        ),
      )
      .handle("status", ({ params }) =>
        handle(() => invoke(caller, params.workspaceId, { type: "status" }, C.Status)),
      )
      .handle("runnerFleet", ({ params }) =>
        handle(() => invoke(caller, params.workspaceId, { type: "fleetRead" }, C.RunnerFleetView)),
      )
      .handle("runnerEvents", ({ params, query }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            { type: "fleetEvents", after: query.after ?? 0 },
            C.RunnerEvents,
          ),
        ),
      )
      .handle("runnerSamples", ({ params, query }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            { type: "fleetSamples", runnerId: params.runnerId, limit: query.limit ?? 60 },
            C.RunnerSamples,
          ),
        ),
      )
      .handle("listPlans", ({ params }) =>
        handle(() => invoke(caller, params.workspaceId, { type: "listPlans" }, C.Plans)),
      )
      .handle("getPlan", ({ params, query }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            { type: "getPlan", id: params.planId, revision: query.revision },
            C.Plan,
          ),
        ),
      )
      .handle("publish", ({ params, payload }) =>
        handle(() =>
          invoke(caller, params.workspaceId, { type: "publish", plan: payload }, C.Plan),
        ),
      )
      .handle("listRuns", ({ params }) =>
        handle(() => invoke(caller, params.workspaceId, { type: "listRuns" }, C.Runs)),
      )
      .handle("getRun", ({ params }) =>
        handle(() =>
          invoke(caller, params.workspaceId, { type: "getRun", runId: params.runId }, C.Run),
        ),
      )
      .handle("start", ({ params, payload, headers }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            { type: "start", input: payload, commandId: headers["idempotency-key"] },
            C.Result,
          ),
        ),
      )
      .handle("binding", ({ params }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            { type: "binding", runId: params.runId, legId: params.legId },
            C.Binding,
          ),
        ),
      )
      .handle("command", ({ params, payload, headers }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            {
              type: "command",
              runId: params.runId,
              command: payload,
              commandId: headers["idempotency-key"],
            },
            C.Result,
          ),
        ),
      )
      .handle("record", ({ params, payload, headers }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            {
              type: "record",
              runId: params.runId,
              ...payload,
              commandId: headers["idempotency-key"],
            },
            C.Result,
          ),
        ),
      )
      .handle("events", ({ params, query }) =>
        handle(() =>
          invoke(
            caller,
            params.workspaceId,
            { type: "events", runId: params.runId, after: query.after ?? 0 },
            C.Events,
          ),
        ),
      ),
  );
  const app = HttpApiBuilder.layer(DeliveryApi, { openapiPath: "/api/openapi.json" }).pipe(
    Layer.provide(handlers),
    Layer.provide(HttpServer.layerServices),
  );
  const server = HttpRouter.toWebHandler(app, { disableLogger: true });
  try {
    return await server.handler(request);
  } finally {
    await server.dispose();
  }
}
/** Bound all request bodies before Effect or MCP decoding, including chunked bodies. */
export async function boundedRequest(request: Request, limit = 262144): Promise<Request> {
  if (!request.body) return request;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    length += chunk.value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new DeliveryError("body_too_large", "The request body exceeded its limit.", 413);
    }
    chunks.push(chunk.value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Request(request, { method: request.method, body: bytes });
}
