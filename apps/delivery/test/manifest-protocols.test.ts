import assert from "node:assert/strict";
import { test } from "node:test";
import { sealFlightManifest } from "@flightdeckhq/delivery";
import { manifestFixture } from "../../../packages/delivery/tests/fixtures/flight-manifest.ts";
import type { DeliveryCaller } from "../src/client.ts";
import { serveHttpApi } from "../src/http-api.ts";
import type { RpcOperation } from "../src/objects.ts";
import { serveWithGrant as serveMcp } from "./mcp-fixture.ts";

function mcpRequest(name: string, args: Record<string, unknown>) {
  return new Request("https://runway.example/mcp", {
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
      params: { name, arguments: args },
    }),
  });
}
function restRequest(path: string, body: unknown) {
  return new Request(`https://runway.example/api/v1/workspaces/acme/manifests/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
async function mcpResult(response: Response) {
  const text = await response.text();
  if (response.headers.get("content-type")?.includes("text/event-stream")) {
    return JSON.parse(
      text
        .split("\n")
        .find((line) => line.startsWith("data: "))!
        .slice(6),
    );
  }
  return JSON.parse(text);
}

test("manifest REST and MCP use identical authorized inspection and leg planning operations", async () => {
  const manifest = manifestFixture();
  const sealed = await sealFlightManifest(manifest);
  const input = { sealed, environmentId: "staging", legId: "deploy-staging" };
  const calls: RpcOperation[] = [];
  const result = { dispatchEnabled: false, operationCreated: false };
  const caller: DeliveryCaller = {
    async call(workspace, operation) {
      assert.equal(workspace, "acme");
      calls.push(operation);
      return { ok: true, value: result };
    },
  };
  for (const [path, body, tool] of [
    ["inspect", { manifest }, "runway_manifest_inspect"],
    ["legs/plan", input, "runway_manifest_leg_plan"],
  ] as const) {
    const rest = await serveHttpApi(restRequest(path, body), caller);
    assert.equal(rest.status, 200, await rest.clone().text());
    assert.deepEqual(await rest.json(), result);
    const mcp = await serveMcp(mcpRequest(tool, { workspaceId: "acme", ...body }), caller);
    assert.deepEqual((await mcpResult(mcp)).result.structuredContent.result, result);
  }
  assert.deepEqual(calls, [
    { type: "manifestInspect", manifest },
    { type: "manifestInspect", manifest },
    { type: "manifestLegPlan", input },
    { type: "manifestLegPlan", input },
  ]);
});

test("caller-supplied destinations/secret values never override the trusted environment registry", async () => {
  let calls = 0;
  const caller: DeliveryCaller = {
    async call() {
      calls++;
      return { ok: true, value: {} };
    },
  };
  const sealed = await sealFlightManifest(manifestFixture());
  const input = {
    sealed,
    environmentId: "staging",
    legId: "deploy-staging",
    environment: { accountId: "forged" },
    secretValue: "private-test-marker",
  };
  const rest = await serveHttpApi(restRequest("legs/plan", input), caller);
  assert.equal(rest.status, 400);
  assert.ok(!(await rest.text()).includes("private-test-marker"));
  const mcp = await serveMcp(
    mcpRequest("runway_manifest_leg_plan", { workspaceId: "acme", ...input }),
    caller,
  );
  const body = await mcpResult(mcp);
  assert.ok(body.error || body.result?.isError);
  assert.ok(!JSON.stringify(body).includes("private-test-marker"));
  assert.equal(calls, 0);
});

test("workspace policy denial does not reveal registered environment or manifest state", async () => {
  const caller: DeliveryCaller = {
    async call() {
      return { ok: false, error: { code: "access_denied", message: "Denied.", status: 403 } };
    },
  };
  const sealed = await sealFlightManifest(manifestFixture());
  const response = await serveHttpApi(
    restRequest("legs/plan", { sealed, environmentId: "unknown", legId: "deploy" }),
    caller,
  );
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: { code: "access_denied", message: "Denied." } });
});
