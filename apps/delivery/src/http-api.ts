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
    HttpApiEndpoint.post("forgeGraphImportPreview", `${root}/migration/forgegraph/inspect`, {
      params: C.Workspace,
      payload: C.MigrationInput,
      success: Schema.Unknown,
    }),
    HttpApiEndpoint.get("fleetAdoptionPreview", `${root}/execution/fleets/:providerId/adoption`, {
      params: { ...C.Workspace, providerId: C.Id },
      success: Schema.Unknown,
    }),
    HttpApiEndpoint.get("status", `${root}/status`, { params: C.Workspace, success: C.Status }),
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
            ? { error: { code: error.code, message: error.message } }
            : {
                error: {
                  code: "delivery_unavailable",
                  message: "The request could not be completed.",
                },
              },
          {
            status: error instanceof DeliveryError ? error.status : 503,
            headers: { "cache-control": "no-store" },
          },
        ),
      ),
    ),
  );
}
export async function serveHttpApi(request: Request, caller: DeliveryCaller): Promise<Response> {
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
      .handle("status", ({ params }) =>
        handle(() => invoke(caller, params.workspaceId, { type: "status" }, C.Status)),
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
