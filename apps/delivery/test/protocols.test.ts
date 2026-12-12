import { strict as assert } from "node:assert";
import { test } from "node:test";
import { publishPlan, startFlight } from "@flightdeckhq/delivery";
import { applicationGrant, authorize, principalId } from "../src/auth.ts";
import type { AuthContext } from "../src/bindings.ts";
import type { DeliveryCaller } from "../src/client.ts";
import { boundedRequest, serveHttpApi } from "../src/http-api.ts";
import type { RpcOperation } from "../src/objects.ts";
import { serveWithGrant as serveMcp } from "./mcp-fixture.ts";

const h = (character: string) => `sha256:${character.repeat(64)}`;
const actor = { issuer: "https://id.example/api/auth", subject: "user-1" };
async function fixture() {
  const plan = await publishPlan({
    workspaceId: "acme",
    id: "source-plan",
    name: "Source inspection",
    maxConcurrentLegs: 1,
    legs: [
      {
        id: "source",
        name: "Source",
        kind: "source",
        dependsOn: [],
        adapter: { id: "git", revision: "v1" },
        requiredChecks: [],
        clearance: {
          mode: "auto",
          requiredApprovals: 0,
          policyRevision: "policy-v1",
          maxAgeSeconds: 60,
        },
        maxAttempts: 1,
      },
    ],
  });
  const run = await startFlight(plan, {
    id: "run-1",
    actor,
    now: 1000,
    inputs: {
      specification: {
        workspaceId: "acme",
        authority: "kanbanger",
        kind: "specification",
        id: "spec-1",
        revision: "r1",
      },
      candidate: {
        repositoryId: "gmackie/flightdeck",
        baseRevision: "a".repeat(40),
        headRevision: "b".repeat(40),
        treeDigest: h("c"),
      },
      configurationDigest: h("d"),
      artifact: null,
    },
  });
  return { plan, run, result: { run, operationId: null, events: run.events } };
}
async function mcpResult(response: Response) {
  const text = await response.text();
  if (response.headers.get("content-type")?.includes("text/event-stream"))
    return JSON.parse(
      text
        .split("\n")
        .find((line) => line.startsWith("data: "))!
        .slice(6),
    );
  return JSON.parse(text);
}
test("Effect HttpApi and official MCP SDK share the exact durable command and schemas", async () => {
  const { result } = await fixture();
  const calls: RpcOperation[] = [];
  const caller: DeliveryCaller = {
    async call(workspaceId, operation) {
      assert.equal(workspaceId, "acme");
      calls.push(operation);
      return { ok: true, value: result };
    },
  };
  const command = { type: "hold", expectedVersion: 1 };
  const rest = await serveHttpApi(
    new Request("https://flightdeck.example/api/v1/workspaces/acme/flights/run-1/commands", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "hold-once" },
      body: JSON.stringify(command),
    }),
    caller,
  );
  assert.equal(rest.status, 200, await rest.clone().text());
  assert.deepEqual(await rest.json(), result);
  const mcp = await serveMcp(
    new Request("https://flightdeck.example/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "flightdeck_command",
          arguments: { workspaceId: "acme", runId: "run-1", command, commandId: "hold-once" },
        },
      }),
    }),
    caller,
  );
  const body = await mcpResult(mcp);
  assert.deepEqual(body.result.structuredContent.result, result);
  assert.deepEqual(calls, [
    { type: "command", runId: "run-1", command, commandId: "hold-once" },
    { type: "command", runId: "run-1", command, commandId: "hold-once" },
  ]);
});
test("HTTP policy refusal is explicit and malformed commands never reach the coordinator", async () => {
  let calls = 0;
  const caller: DeliveryCaller = {
    async call() {
      calls++;
      return {
        ok: false,
        error: {
          code: "access_denied",
          message: "Gatekeeper did not permit this action.",
          status: 403,
        },
      };
    },
  };
  const denied = await serveHttpApi(
    new Request("https://flightdeck.example/api/v1/workspaces/acme/flights"),
    caller,
  );
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error.code, "access_denied");
  const malformed = await serveHttpApi(
    new Request("https://flightdeck.example/api/v1/workspaces/acme/flights/run-1/commands", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "command-1" },
      body: JSON.stringify({ type: "invented", expectedVersion: 1 }),
    }),
    caller,
  );
  assert.equal(malformed.status, 400);
  assert.equal(calls, 1);
});

test("Runway provider catalog has identical REST and MCP routing and scoped refusal", async () => {
  const calls: RpcOperation[] = [];
  const catalog = {
    workspaceId: "acme",
    providers: [],
    configuration: "unconfigured",
    dispatchEnabled: false,
    reason: "No qualified provider connected.",
  };
  const caller: DeliveryCaller = {
    async call(workspaceId, operation) {
      assert.equal(workspaceId, "acme");
      calls.push(operation);
      return { ok: true, value: catalog };
    },
  };
  const rest = await serveHttpApi(
    new Request("https://runway.example/api/v1/workspaces/acme/execution/providers"),
    caller,
  );
  assert.equal(rest.status, 200);
  assert.deepEqual(await rest.json(), catalog);
  const mcp = await serveMcp(
    new Request("https://runway.example/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "runway_execution_providers", arguments: { workspaceId: "acme" } },
      }),
    }),
    caller,
  );
  assert.deepEqual((await mcpResult(mcp)).result.structuredContent.result, catalog);
  assert.deepEqual(calls, [{ type: "executionProviders" }, { type: "executionProviders" }]);
  const denied = await serveHttpApi(
    new Request("https://runway.example/api/v1/workspaces/acme/execution/providers"),
    {
      async call() {
        return { ok: false, error: { code: "access_denied", message: "Denied.", status: 403 } };
      },
    },
  );
  assert.equal(denied.status, 403);
});

test("fleet adoption REST and MCP use the same authorized registry lookup and reject injected claims", async () => {
  const calls: RpcOperation[] = [];
  const report = { providerId: "hetzner-ci", transferReady: false, dispatchEnabled: false };
  const caller: DeliveryCaller = {
    async call(workspaceId, operation) {
      assert.equal(workspaceId, "acme");
      calls.push(operation);
      return { ok: true, value: report };
    },
  };
  const url = "https://runway.example/api/v1/workspaces/acme/execution/fleets/hetzner-ci/adoption";
  const rest = await serveHttpApi(new Request(url), caller);
  assert.equal(rest.status, 200);
  assert.deepEqual(await rest.json(), report);
  const request = (args: Record<string, unknown>) =>
    new Request("https://runway.example/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "runway_fleet_adoption_preview", arguments: args },
      }),
    });
  const mcp = await serveMcp(request({ workspaceId: "acme", providerId: "hetzner-ci" }), caller);
  assert.deepEqual((await mcpResult(mcp)).result.structuredContent.result, report);
  assert.deepEqual(calls, [
    { type: "fleetAdoptionPreview", providerId: "hetzner-ci" },
    { type: "fleetAdoptionPreview", providerId: "hetzner-ci" },
  ]);
  const injected = await serveMcp(
    request({
      workspaceId: "acme",
      providerId: "hetzner-ci",
      scheduler: "runway",
      ownershipEpoch: 99,
      inventory: { freeSlots: 10 },
    }),
    caller,
  );
  const refusal = await mcpResult(injected);
  assert.ok(refusal.error || refusal.result?.isError);
  assert.equal(calls.length, 2);
  const denied = await serveHttpApi(new Request(url), {
    async call() {
      return { ok: false, error: { code: "access_denied", message: "Denied.", status: 403 } };
    },
  });
  assert.equal(denied.status, 403);
});

test("canonical Runway commands retain the same guarded operation as legacy aliases", async () => {
  const { result } = await fixture();
  const calls: RpcOperation[] = [];
  const caller: DeliveryCaller = {
    async call(workspaceId, operation) {
      assert.equal(workspaceId, "acme");
      calls.push(operation);
      return { ok: true, value: result };
    },
  };
  for (const name of ["runway_command", "flightdeck_command"]) {
    const response = await serveMcp(
      new Request("https://runway.example/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name,
            arguments: {
              workspaceId: "acme",
              runId: "run-1",
              command: { type: "hold", expectedVersion: 1 },
              commandId: "hold-same",
            },
          },
        }),
      }),
      caller,
    );
    assert.deepEqual((await mcpResult(response)).result.structuredContent.result, result);
  }
  assert.deepEqual(calls[0], calls[1]);
});

test("build planning refuses client provider configuration before coordinator dispatch", async () => {
  let calls = 0;
  const response = await serveHttpApi(
    new Request("https://runway.example/api/v1/workspaces/acme/execution/plan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        providerId: "untrusted",
        endpoint: "https://arbitrary.invalid",
        token: "never-forward",
      }),
    }),
    {
      async call() {
        calls++;
        throw new Error("Malformed request reached coordinator");
      },
    },
  );
  assert.equal(response.status, 400);
  assert.equal(calls, 0);
});
test("OpenAPI is generated from the live Effect contract", async () => {
  const caller: DeliveryCaller = {
    async call() {
      throw new Error("not called");
    },
  };
  const response = await serveHttpApi(
    new Request("https://flightdeck.example/api/openapi.json"),
    caller,
  );
  assert.equal(response.status, 200);
  const document = await response.json();
  assert(document.paths["/api/v1/workspaces/{workspaceId}/flights/{runId}/commands"].post);
});
test("Gatekeeper receives fixed action, registered resource and Nathan's canonical principal; denies remain denied", async () => {
  const auth: AuthContext = {
    actor,
    principalId: principalId(actor.issuer, actor.subject),
    applicationToken: "app",
    pdpToken: "pdp",
    scopes: ["flightdeck:read", "flightdeck:write"],
    expiresAt: Date.now() + 60000,
    transport: "bearer",
  };
  let decision: unknown = { decision: true };
  let calls = 0;
  const config = {
    origin: "https://policy.example",
    resources: JSON.stringify({ acme: { delivery: "registered-acme-delivery" } }),
    binding: {
      async fetch(request: Request) {
        calls++;
        assert.equal(request.url, "https://policy.example/access/v1/evaluation");
        assert.equal(request.headers.get("authorization"), "Bearer pdp");
        assert.deepEqual(await request.json(), {
          subject: { type: "identity", id: principalId(actor.issuer, actor.subject) },
          action: { name: "flightdeck.read" },
          resource: { type: "gatekeeper-resource", id: "registered-acme-delivery" },
        });
        return Response.json(decision);
      },
    },
  };
  await authorize(
    auth,
    "flightdeck.read",
    { workspaceId: "acme", kind: "flight", id: "run-1" },
    config,
  );
  for (const value of [
    { decision: false },
    { decision: "true" },
    { decision: true, obligations: ["unfulfilled"] },
  ]) {
    decision = value;
    await assert.rejects(
      authorize(
        auth,
        "flightdeck.read",
        { workspaceId: "acme", kind: "flight", id: "run-1" },
        config,
      ),
      { code: "access_denied" },
    );
  }
  await assert.rejects(
    authorize(
      auth,
      "flightdeck.read",
      { workspaceId: "another", kind: "flight", id: "run-1" },
      config,
    ),
    { code: "policy_not_configured" },
  );
  assert.equal(calls, 4);
});
test("Nathan grants must be active for the exact registered application resource", async () => {
  await assert.rejects(
    applicationGrant(
      {
        async mcpGrant() {
          return { active: false };
        },
      },
      "presented",
      "https://flightdeck.example/mcp",
    ),
    { code: "invalid_grant" },
  );
  await assert.rejects(
    applicationGrant(
      {
        async mcpGrant() {
          return {
            active: true,
            sub: "a",
            clientId: "a",
            grantId: "a",
            resource: "https://other.example",
            scope: "flightdeck:read",
            scopes: ["flightdeck:read"],
            exp: Date.now() / 1000 + 60,
            principalKind: "agent",
          };
        },
      },
      "presented",
      "https://flightdeck.example/mcp",
    ),
    { code: "invalid_grant" },
  );
});
test("body bounds apply to streamed input before protocol decoding", async () => {
  await assert.rejects(
    boundedRequest(
      new Request("https://flightdeck.example/api", { method: "POST", body: "x".repeat(2048) }),
      1024,
    ),
    { code: "body_too_large" },
  );
});
test("catalog MCP and REST read the same durable inventory", async () => {
  const received: RpcOperation[] = [];
  const caller: DeliveryCaller = {
    async call(workspaceId, operation) {
      assert.equal(workspaceId, "acme");
      received.push(operation);
      return { ok: true, value: { receipt: { writerTransfer: false } } };
    },
  };
  const rest = await serveHttpApi(
    new Request("https://flightdeck.example/api/v1/workspaces/acme/migration/catalog"),
    caller,
  );
  const mcp = await serveMcp(
    new Request("https://flightdeck.example/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "runway_catalog_read", arguments: { workspaceId: "acme" } },
      }),
    }),
    caller,
  );
  assert.deepEqual((await mcpResult(mcp)).result.structuredContent.result, await rest.json());
  assert.deepEqual(received, [{ type: "catalogRead" }, { type: "catalogRead" }]);
});
