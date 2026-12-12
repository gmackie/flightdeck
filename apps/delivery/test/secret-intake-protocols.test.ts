import assert from "node:assert/strict";
import { test } from "node:test";
import { intakeInput } from "../../../packages/delivery/tests/fixtures/secret-intake.ts";
import type { DeliveryCaller } from "../src/client.ts";
import { serveHttpApi } from "../src/http-api.ts";
import { serveWithGrant as serveMcp } from "./mcp-fixture.ts";

const rest = (body: unknown) =>
  new Request("https://runway.example/api/v1/workspaces/acme/secrets/intake/preview", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const mcp = (input: unknown) =>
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
      params: { name: "runway_secret_intake_preview", arguments: input },
    }),
  });
async function mcpBody(response: Response) {
  const text = await response.text();
  return JSON.parse(
    response.headers.get("content-type")?.includes("text/event-stream")
      ? text
          .split("\n")
          .find((line) => line.startsWith("data: "))!
          .slice(6)
      : text,
  );
}

test("mint and protected entry share the same metadata-only REST and MCP operation", async () => {
  const calls: unknown[] = [];
  const caller: DeliveryCaller = {
    async call(workspaceId, operation) {
      calls.push({ workspaceId, operation });
      return { ok: true, value: { collectionEnabled: false, secretStored: false } };
    },
  };
  for (const method of ["cloudflare-mint", "protected-entry"] as const) {
    const input = { ...intakeInput(), method };
    const response = await serveHttpApi(rest(input), caller);
    assert.equal(response.status, 200);
    const result = await mcpBody(await serveMcp(mcp({ workspaceId: "acme", ...input }), caller));
    assert.deepEqual(result.result.structuredContent.result, await response.json());
  }
  assert.deepEqual(
    calls,
    ["cloudflare-mint", "protected-entry"].flatMap((method) =>
      Array(2).fill({
        workspaceId: "acme",
        operation: { type: "secretIntakePreview", input: { ...intakeInput(), method } },
      }),
    ),
  );
});

test("secret value/handle/destination injection is rejected without echo in either protocol", async () => {
  let calls = 0;
  const caller: DeliveryCaller = {
    async call() {
      calls++;
      return { ok: true, value: {} };
    },
  };
  const marker = "private-value-do-not-echo";
  for (const payload of [
    { ...intakeInput(), secretValue: marker },
    { ...intakeInput(), secretRef: marker },
    { ...intakeInput(), uploadUrl: `https://untrusted.example/${marker}` },
    { ...intakeInput(), method: marker },
    { ...intakeInput(), accessTtlSeconds: marker },
    { ...intakeInput(), [marker]: "unexpected-property-name" },
  ]) {
    const response = await serveHttpApi(rest(payload), caller);
    assert.equal(response.status, 400);
    assert.ok(!(await response.text()).includes(marker));
    const result = await mcpBody(await serveMcp(mcp({ workspaceId: "acme", ...payload }), caller));
    assert.ok(result.error || result.result?.isError);
    assert.ok(!JSON.stringify(result).includes(marker));
  }
  assert.equal(calls, 0);
});

test("secret-policy denial remains a denial across protocol surfaces", async () => {
  const caller: DeliveryCaller = {
    async call() {
      return { ok: false, error: { code: "access_denied", message: "Denied.", status: 403 } };
    },
  };
  const response = await serveHttpApi(rest(intakeInput()), caller);
  assert.equal(response.status, 403);
  const result = await mcpBody(
    await serveMcp(mcp({ workspaceId: "acme", ...intakeInput() }), caller),
  );
  assert.equal(result.result.isError, true);
});
