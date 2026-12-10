import { DeliveryError } from "@flightdeckhq/delivery";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { Schema } from "effect";
import { type DeliveryCaller, invoke } from "./client.ts";
import * as C from "./schemas.ts";

/** All tools call the same coordinator commands as REST. No resource has a mutation back door. */
export function mcpServer(caller: DeliveryCaller): McpServer {
  const server = new McpServer({ name: "runway", version: "0.1.0" });
  const output = async (work: () => Promise<unknown>) => {
    try {
      const result = await work();
      return {
        content: [{ type: "text" as const, text: JSON.stringify(result) }],
        structuredContent: { result },
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              error: {
                code: error instanceof DeliveryError ? error.code : "delivery_unavailable",
                message:
                  error instanceof DeliveryError
                    ? error.message
                    : "The operation could not be completed.",
              },
            }),
          },
        ],
      };
    }
  };
  const read = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  };
  const write = {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: true,
  };
  server.registerTool(
    "flightdeck_status",
    {
      description:
        "Read the workspace's executor/proof integrations and active operation/outbox counts.",
      inputSchema: C.standard(Schema.Struct(C.Workspace)),
      annotations: read,
    },
    (input) => output(() => invoke(caller, input.workspaceId, { type: "status" }, C.Status)),
  );
  server.registerTool(
    "runway_runner_fleet",
    {
      description:
        "Read authenticated runner OS, architecture, CPU, memory, scratch disk, pressure, reservations and health for this workspace.",
      inputSchema: C.standard(Schema.Struct(C.Workspace)),
      annotations: read,
    },
    (input) =>
      output(() => invoke(caller, input.workspaceId, { type: "fleetRead" }, C.RunnerFleetView)),
  );
  server.registerTool(
    "runway_runner_events",
    {
      description:
        "Replay audited runner registration, health, reservation, quarantine and cleanup transitions after a sequence cursor.",
      inputSchema: C.standard(Schema.Struct({ ...C.Workspace, after: Schema.Int })),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          { type: "fleetEvents", after: input.after },
          C.RunnerEvents,
        ),
      ),
  );
  server.registerTool(
    "runway_runner_samples",
    {
      description:
        "Read bounded OS CPU/RAM/disk telemetry samples for one authorized runner without exposing host credentials.",
      inputSchema: C.standard(Schema.Struct({ ...C.Workspace, runnerId: C.Id, limit: Schema.Int })),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          { type: "fleetSamples", runnerId: input.runnerId, limit: input.limit },
          C.RunnerSamples,
        ),
      ),
  );
  server.registerTool(
    "flightdeck_plans",
    {
      description: "List published Flight Plans visible to the current principal.",
      inputSchema: C.standard(Schema.Struct(C.Workspace)),
      annotations: read,
    },
    (input) => output(() => invoke(caller, input.workspaceId, { type: "listPlans" }, C.Plans)),
  );
  server.registerTool(
    "flightdeck_plan_publish",
    {
      description:
        "Publish an immutable, cycle-checked plan revision. No leg runs until its separate clearance and dispatch commands.",
      inputSchema: C.standard(Schema.Struct({ ...C.Workspace, plan: C.PlanInput })),
      annotations: write,
    },
    (input) =>
      output(() =>
        invoke(caller, input.workspaceId, { type: "publish", plan: input.plan }, C.Plan),
      ),
  );
  server.registerTool(
    "flightdeck_plan",
    {
      description: "Read one exact immutable Flight Plan revision.",
      inputSchema: C.standard(Schema.Struct({ ...C.Workspace, id: C.Id, revision: C.Digest })),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          { type: "getPlan", id: input.id, revision: input.revision },
          C.Plan,
        ),
      ),
  );
  server.registerTool(
    "flightdeck_flights",
    {
      description: "List visible flights and observed status.",
      inputSchema: C.standard(Schema.Struct(C.Workspace)),
      annotations: read,
    },
    (input) => output(() => invoke(caller, input.workspaceId, { type: "listRuns" }, C.Runs)),
  );
  server.registerTool(
    "flightdeck_flight",
    {
      description: "Read one flight with version, legs, receipts and audit events.",
      inputSchema: C.standard(Schema.Struct(C.Flight)),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(caller, input.workspaceId, { type: "getRun", runId: input.runId }, C.Run),
      ),
  );
  server.registerTool(
    "flightdeck_start",
    {
      description:
        "Start a flight from a pinned Kanbanger specification, source candidate, artifact and published plan revision. Use a stable commandId when retrying.",
      inputSchema: C.standard(
        Schema.Struct({ ...C.Workspace, input: C.StartInput, commandId: C.Id }),
      ),
      annotations: write,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          { type: "start", input: input.input, commandId: input.commandId },
          C.Result,
        ),
      ),
  );
  server.registerTool(
    "flightdeck_binding",
    {
      description:
        "Resolve the exact versioned clearance subject and SHA-256 digest for a leg. Use this subject when requesting Verify and OpenApproval proof.",
      inputSchema: C.standard(Schema.Struct({ ...C.Flight, legId: C.Id })),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          { type: "binding", runId: input.runId, legId: input.legId },
          C.Binding,
        ),
      ),
  );
  server.registerTool(
    "flightdeck_command",
    {
      description:
        "Grant, dispatch, hold, resume, cancel, retry or revoke a flight command at an exact expectedVersion. Proofs are resolved by trusted service references. Dispatch consumes clearance once; cancellation does not claim rollback.",
      inputSchema: C.standard(Schema.Struct({ ...C.Flight, command: C.Command, commandId: C.Id })),
      annotations: write,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          {
            type: "command",
            runId: input.runId,
            command: input.command,
            commandId: input.commandId,
          },
          C.Result,
        ),
      ),
  );
  server.registerTool(
    "flightdeck_receipt_record",
    {
      description:
        "Reconcile an existing operation by resolving an immutable executor receipt ID. Caller-supplied receipt bodies are never accepted.",
      inputSchema: C.standard(
        Schema.Struct({ ...C.Flight, ...C.RecordInput.fields, commandId: C.Id }),
      ),
      annotations: write,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          {
            type: "record",
            runId: input.runId,
            legId: input.legId,
            receiptId: input.receiptId,
            expectedVersion: input.expectedVersion,
            commandId: input.commandId,
          },
          C.Result,
        ),
      ),
  );
  server.registerTool(
    "flightdeck_events",
    {
      description: "Replay durable flight events after a sequence cursor; safe across reconnects.",
      inputSchema: C.standard(Schema.Struct({ ...C.Flight, after: Schema.Int })),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          { type: "events", runId: input.runId, after: input.after },
          C.Events,
        ),
      ),
  );
  return server;
}
export async function serveMcp(request: Request, caller: DeliveryCaller): Promise<Response> {
  const handler = createMcpHandler(() => mcpServer(caller), {
    legacy: "stateless",
    responseMode: "json",
    maxRequestBodySize: 262144,
  });
  try {
    return await handler.fetch(request);
  } finally {
    await handler.close();
  }
}
