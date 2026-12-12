import assert from "node:assert/strict";
import { test } from "node:test";
import { Array } from "effect";
import { applicationGrant } from "../src/auth.ts";
import type { DeliveryCaller } from "../src/client.ts";
import { serveMcp } from "../src/mcp.ts";
import { agentGrant, rpcBody } from "./mcp-fixture.ts";

function message(name?: string, args = {}) {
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
      method: name ? "tools/call" : "tools/list",
      params: name ? { name, arguments: { workspaceId: "acme", ...args } } : {},
    }),
  });
}

test("discovery and invocation intersect exact names with independent application scopes", async () => {
  const calls: string[] = [];

  const caller: DeliveryCaller = {
    async call(workspace, operation) {
      calls.push(workspace + ":" + operation.type);

      return { ok: true, value: [] };
    },
  };

  const grant = agentGrant(["flightdeck:read"]);
  const rpc = async (name?: string) => rpcBody(await serveMcp(message(name), caller, grant));

  const names = async () =>
    Array.map((await rpc()).result.tools, (tool: { name: string }) => tool.name);

  grant.tools = {
    enforced: true,
    needScopes: {},
    allowed: ["runway_plans", "flightdeck_start", "runway_secret_intake_preview", "unknown"],
  };
  assert.deepEqual(await names(), ["runway_plans"]);
  assert.deepEqual((await rpc("runway_plans")).result.structuredContent.result, []);

  for (const name of ["flightdeck_plans", "flightdeck_start", "runway_secret_intake_preview"]) {
    assert.equal((await rpc(name)).error.code, -32602);
  }

  grant.tools = { enforced: true, needScopes: {}, allowed: [] };
  assert.deepEqual(await names(), []);
  assert.equal((await rpc("runway_plans")).error.code, -32602);
  assert.deepEqual(calls, ["acme:listPlans"]);

  grant.tools = { enforced: false, needScopes: {}, allowed: [] };
  const visible = await names();

  assert.ok(visible.includes("flightdeck_plans"));
  assert.ok(!visible.includes("runway_command"));
  assert.ok(!visible.includes("runway_secret_intake_preview"));
});

test("catalog reads require current tool permission and the read scope independently", async () => {
  const name = "runway_catalog_read";
  const calls: string[] = [];
  const caller: DeliveryCaller = {
    async call(workspace, operation) {
      calls.push(workspace + ":" + operation.type);
      return { ok: true, value: { writerTransfer: false } };
    },
  };
  for (const [scopes, allowed, visible] of [
    [["flightdeck:read"], [name], true],
    [["flightdeck:read"], [], false],
    [["flightdeck:write"], [name], false],
    [["runway:secrets:read"], [name], false],
  ] as const) {
    const grant = agentGrant([...scopes]);
    grant.tools = { enforced: true, allowed: [...allowed], needScopes: {} };
    const list = await rpcBody(await serveMcp(message(), caller, grant));
    assert.deepEqual(
      list.result.tools.map((tool: { name: string }) => tool.name),
      visible ? [name] : [],
    );
    const call = await rpcBody(await serveMcp(message(name), caller, grant));
    if (visible) assert.deepEqual(call.result.structuredContent.result, { writerTransfer: false });
    else assert.equal(call.error.code, -32602);
  }
  assert.deepEqual(calls, ["acme:catalogRead"]);
});

test("a write scope cannot dispatch a denied command through its legacy alias", async () => {
  const grant = agentGrant();

  grant.tools = { enforced: true, needScopes: {}, allowed: ["runway_command"] };

  const request = message("flightdeck_command", {
    runId: "run-1",
    commandId: "hold-once",
    command: { type: "hold", expectedVersion: 1 },
  });

  let dispatched = false;

  const caller: DeliveryCaller = {
    async call() {
      dispatched = true;

      return { ok: true, value: {} };
    },
  };

  const denied = await rpcBody(await serveMcp(request, caller, grant));

  assert.equal(denied.error.code, -32602);
  assert.equal(dispatched, false);
});

test("invalid tool policies and stale identities fail before listing or dispatch", async () => {
  let calls = 0;

  const caller: DeliveryCaller = {
    async call() {
      calls++;

      return { ok: true, value: [] };
    },
  };

  for (const tools of [
    { enforced: false, allowed: [] },
    undefined,
    null,
    {},
    { enforced: "false", allowed: [] },
    { enforced: false },
    { enforced: true, allowed: "runway_plans" },
    { enforced: true, allowed: ["runway_plans", 1] },
    { enforced: false, allowed: ["bad name"] },
    { enforced: true, needScopes: {}, allowed: ["runway_plans", "runway_plans"] },
    { enforced: true, allowed: [], needScopes: { runway_plans: [null] } },
    { enforced: false, allowed: [], needScopes: { other: ["flightdeck:read", "flightdeck:read"] } },
    { enforced: false, allowed: [], needScopes: { other: ["openid"] } },
    { enforced: false, allowed: [], needScopes: { other: ["nathan:admin"] } },
    {
      enforced: false,
      allowed: Array.makeBy(200, (i) => "tool_" + i),
      needScopes: { other: ["flightdeck:read"] },
    },
    {
      enforced: true,
      allowed: ["runway_plans"],
      needScopes: { runway_plans: ["flightdeck:read"] },
    },
  ]) {
    for (const name of [undefined, "runway_plans"]) {
      await assert.rejects(serveMcp(message(name), caller, { ...agentGrant(), tools }), {
        code: "invalid_tool_policy",
      });
    }
  }

  for (const patch of [
    { sub: " " },
    { grantId: "" },
    { grantId: "control\u0000char" },
    { clientId: "control\u007fchar" },
    { clientId: "bad client" },
    { scope: "other" },
    { scopes: [] },
    { scopes: ["bad scope"], scope: "bad scope" },
    { exp: Math.floor(Date.now() / 1000) },
  ]) {
    await assert.rejects(serveMcp(message("runway_plans"), caller, { ...agentGrant(), ...patch }), {
      code: "invalid_grant",
    });
  }

  assert.equal(calls, 0);
});

test("the application verifier refuses non-integer and expired Nathan timestamps", async () => {
  for (const exp of [0, Number.NaN, Infinity, Date.now() / 1000 + 60.12345]) {
    const grant = { ...agentGrant(), exp };

    await assert.rejects(
      applicationGrant(
        {
          async mcpGrant() {
            return grant;
          },
        },
        "product-token",
        grant.resource,
      ),
      { code: "invalid_grant" },
    );
  }
});
