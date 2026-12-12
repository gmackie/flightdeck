import { DeliveryError } from "@flightdeckhq/delivery";
import {
  createMcpHandler,
  McpServer,
  type StandardSchemaWithJSON,
  type ToolAnnotations,
  type ToolCallback,
} from "@modelcontextprotocol/server";
import { Schema } from "effect";
import { type DeliveryCaller, invoke } from "./client.ts";
import { type ApplicationGrant, mcpToolAccess, type ToolScope } from "./mcp-policy.ts";
import * as C from "./schemas.ts";

/** All tools call the same coordinator commands as REST. No resource has a mutation back door. */
function mcpServer(caller: DeliveryCaller, canUse: ReturnType<typeof mcpToolAccess>): McpServer {
  const server = new McpServer({ name: "runway", version: "0.1.0" });

  // Keep the SDK's tools/list handler even for an empty catalog. Remove ineligible
  // names before connecting so tools/call cannot reach validation or the coordinator.
  function registerTool<Input extends StandardSchemaWithJSON>(
    scope: ToolScope,
    name: string,
    config: { description: string; inputSchema: Input; annotations: ToolAnnotations },
    handler: ToolCallback<Input>,
  ) {
    const tool = server.registerTool(name, config, handler);

    if (!canUse(name, scope)) tool.remove();
  }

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
                ...(error instanceof DeliveryError && error.details
                  ? { details: error.details }
                  : {}),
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

  registerTool(
    "flightdeck:write",
    "runway_clearance_request",
    {
      description:
        "Create or reconcile one OpenApproval clearance request for an exact leg binding. Automated policy and manual review share a durable request. Retry a pending result with the same commandId and unchanged inputs; this never dispatches a flight.",
      inputSchema: C.opaqueStandard(
        Schema.Struct({ ...C.Flight, input: C.ClearanceRequestInput, commandId: C.Id }),
        "Provide only the declared clearance identifiers. Decisions and policy come from the trusted authority.",
      ),
      annotations: { ...write, destructiveHint: false },
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          {
            type: "clearanceRequest",
            runId: input.runId,
            input: input.input,
            commandId: input.commandId,
          },
          Schema.Unknown,
        ),
      ),
  );
  registerTool(
    "flightdeck:read",
    "runway_clearance_get",
    {
      description:
        "Read and revalidate an OpenApproval clearance request against the current exact leg binding. Returns pending review navigation or current decision evidence; it does not approve, grant, or dispatch.",
      inputSchema: C.opaqueStandard(
        Schema.Struct({ ...C.Flight, input: C.ClearanceReadInput }),
        "Provide only the declared clearance identifiers. Decisions and policy come from the trusted authority.",
      ),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          { type: "clearanceGet", runId: input.runId, input: input.input },
          Schema.Unknown,
        ),
      ),
  );

  for (const toolName of ["runway_status", "flightdeck_status"])
    registerTool(
      "flightdeck:read",
      toolName,
      {
        description:
          "Read the workspace's executor/proof integrations and active operation/outbox counts.",
        inputSchema: C.standard(Schema.Struct(C.Workspace)),
        annotations: read,
      },
      (input) => output(() => invoke(caller, input.workspaceId, { type: "status" }, C.Status)),
    );
  registerTool(
    "flightdeck:read",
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
  registerTool(
    "flightdeck:read",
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
  registerTool(
    "flightdeck:read",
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

  for (const toolName of ["runway_plans", "flightdeck_plans"])
    registerTool(
      "flightdeck:read",
      toolName,
      {
        description: "List published Flight Plans visible to the current principal.",
        inputSchema: C.standard(Schema.Struct(C.Workspace)),
        annotations: read,
      },
      (input) => output(() => invoke(caller, input.workspaceId, { type: "listPlans" }, C.Plans)),
    );

  for (const toolName of ["runway_plan_publish", "flightdeck_plan_publish"])
    registerTool(
      "flightdeck:write",
      toolName,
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

  for (const toolName of ["runway_plan", "flightdeck_plan"])
    registerTool(
      "flightdeck:read",
      toolName,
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

  for (const toolName of ["runway_flights", "flightdeck_flights"])
    registerTool(
      "flightdeck:read",
      toolName,
      {
        description: "List visible flights and observed status.",
        inputSchema: C.standard(Schema.Struct(C.Workspace)),
        annotations: read,
      },
      (input) => output(() => invoke(caller, input.workspaceId, { type: "listRuns" }, C.Runs)),
    );

  for (const toolName of ["runway_flight", "flightdeck_flight"])
    registerTool(
      "flightdeck:read",
      toolName,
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

  for (const toolName of ["runway_start", "flightdeck_start"])
    registerTool(
      "flightdeck:write",
      toolName,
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

  for (const toolName of ["runway_binding", "flightdeck_binding"])
    registerTool(
      "flightdeck:read",
      toolName,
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

  for (const toolName of ["runway_command", "flightdeck_command"])
    registerTool(
      "flightdeck:write",
      toolName,
      {
        description:
          "Grant, dispatch, hold, resume, cancel, retry or revoke a flight command at an exact expectedVersion. Proofs are resolved by trusted service references. Dispatch consumes clearance once; cancellation does not claim rollback.",
        inputSchema: C.standard(
          Schema.Struct({ ...C.Flight, command: C.Command, commandId: C.Id }),
        ),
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

  for (const toolName of ["runway_receipt_record", "flightdeck_receipt_record"])
    registerTool(
      "flightdeck:write",
      toolName,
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

  for (const toolName of ["runway_events", "flightdeck_events"])
    registerTool(
      "flightdeck:read",
      toolName,
      {
        description:
          "Replay durable flight events after a sequence cursor; safe across reconnects.",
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
  registerTool(
    "flightdeck:read",
    "runway_execution_providers",
    {
      description:
        "List trusted build provider registrations for this authorized workspace. Configuration does not establish execution readiness.",
      inputSchema: C.standard(Schema.Struct(C.Workspace)),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(caller, input.workspaceId, { type: "executionProviders" }, C.ExecutionCatalog),
      ),
  );
  registerTool(
    "flightdeck:read",
    "runway_build_plan",
    {
      description:
        "Bind an immutable build request to a workspace-registered Cloudflare Builds or private fleet profile. Creates no operation, build, deployment, or clearance.",
      inputSchema: C.standard(Schema.Struct({ ...C.Workspace, request: C.ExecutionRequest })),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          { type: "executionPlan", input: input.request },
          C.ExecutionProposal,
        ),
      ),
  );
  registerTool(
    "flightdeck:read",
    "runway_catalog_read",
    {
      description:
        "Read the persisted Atlas and Forgejo migration inventory and receipt for this workspace. Repository observations confer no delivery authority.",
      inputSchema: C.standard(Schema.Struct(C.Workspace)),
      annotations: read,
    },
    (input) =>
      output(() => invoke(caller, input.workspaceId, { type: "catalogRead" }, Schema.Unknown)),
  );
  registerTool(
    "flightdeck:read",
    "runway_forgegraph_import_preview",
    {
      description:
        "Inspect parsed ForgeGraph deployment configuration and produce a scoped migration inventory. No secrets, commands, resources, or controller ownership are changed.",
      inputSchema: C.standard(Schema.Struct({ ...C.Workspace, configuration: Schema.Unknown })),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          { type: "forgeGraphImportPreview", configuration: input.configuration },
          Schema.Unknown,
        ),
      ),
  );
  registerTool(
    "flightdeck:read",
    "runway_fleet_adoption_preview",
    {
      description:
        "Inspect a workspace-registered private fleet and its pending adoption gates. Static configuration never proves live capacity or transferred scheduling authority. Creates no jobs and changes no network or ownership.",
      inputSchema: C.standard(Schema.Struct({ ...C.Workspace, providerId: C.Id })),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          { type: "fleetAdoptionPreview", providerId: input.providerId },
          Schema.Unknown,
        ),
      ),
  );
  registerTool(
    "flightdeck:read",
    "runway_manifest_inspect",
    {
      description:
        "Validate and digest a reference-only flight manifest containing package bundles and owning Worker deployment units. Does not upload artifacts, persist a release, attest bytes, or grant Verify clearance.",
      inputSchema: C.standard(Schema.Struct({ ...C.Workspace, manifest: Schema.Unknown })),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          { type: "manifestInspect", manifest: input.manifest },
          Schema.Unknown,
        ),
      ),
  );
  registerTool(
    "flightdeck:read",
    "runway_manifest_leg_plan",
    {
      description:
        "Preview a sealed flight manifest against a server-registered environment. Binds destination mappings, account, Alchemy version and ownership epoch; secrets are native references only. Creates no operation or deployment and never grants readiness.",
      inputSchema: C.standard(Schema.Struct({ ...C.Workspace, ...C.ManifestLegInput.fields })),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          {
            type: "manifestLegPlan",
            input: { sealed: input.sealed, environmentId: input.environmentId, legId: input.legId },
          },
          Schema.Unknown,
        ),
      ),
  );
  registerTool(
    "runway:secrets:read",
    "runway_secret_intake_preview",
    {
      description:
        "Review a registered secret requirement, destination, consumer, method and lifetime. Requires the separate secrets-read permission. Accepts metadata only: never pass a value, token, private handle or upload URL. Creates no collection session and performs no credential or storage mutation.",
      inputSchema: C.opaqueIntakeStandard(
        Schema.Struct({ ...C.Workspace, ...C.SecretIntakeInput.fields }),
      ),
      annotations: read,
    },
    (input) =>
      output(() =>
        invoke(
          caller,
          input.workspaceId,
          {
            type: "secretIntakePreview",
            input: {
              systemId: input.systemId,
              environmentId: input.environmentId,
              requirementId: input.requirementId,
              consumerId: input.consumerId,
              method: input.method,
              accessTtlSeconds: input.accessTtlSeconds,
            },
          },
          Schema.Unknown,
        ),
      ),
  );
  return server;
}

export async function serveMcp(
  request: Request,
  caller: DeliveryCaller,
  grant: ApplicationGrant,
): Promise<Response> {
  const canUse = mcpToolAccess(grant);

  const handler = createMcpHandler(() => mcpServer(caller, canUse), {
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
