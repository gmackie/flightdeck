import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeliveryCaller } from "../src/client.ts";
import { serveHttpApi } from "../src/http-api.ts";
import { serveWithGrant as serveMcp } from "./mcp-fixture.ts";

const input = {
  legId: "deploy",
  subjectDigest: `sha256:${"a".repeat(64)}`,
  expectedVersion: 1,
  verdictId: "verdict-1",
};
const requestId = `rwc_${"b".repeat(64)}`;
const rest = (body: unknown) =>
  new Request("https://runway.example/api/v1/workspaces/acme/flights/flight-1/clearance-requests", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "submit-1" },
    body: JSON.stringify(body),
  });
const mcp = (name: string, args: unknown) =>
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
      params: { name, arguments: args },
    }),
  });
async function result(response: Response) {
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
const args = { workspaceId: "acme", runId: "flight-1", input, commandId: "submit-1" };

test("pending clearance submit is HTTP 202 and the same retryable authority record over MCP", async () => {
  const calls: unknown[] = [];
  const view = {
    request: { id: requestId, state: "pending" },
    reviewUrl: "https://approval.example/requests/" + requestId,
    retryAfterSeconds: 15,
  };
  const caller: DeliveryCaller = {
    async call(workspaceId, operation) {
      calls.push({ workspaceId, operation });
      return { ok: true, value: view };
    },
  };
  const response = await serveHttpApi(rest(input), caller);
  assert.equal(response.status, 202);
  assert.equal(response.headers.get("retry-after"), "15");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), view);
  const rpc = await result(await serveMcp(mcp("runway_clearance_request", args), caller));
  assert.deepEqual(rpc.result.structuredContent.result, view);
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[0], {
    workspaceId: "acme",
    operation: { type: "clearanceRequest", runId: "flight-1", input, commandId: "submit-1" },
  });
});

test("pending admission error preserves bounded retry metadata in REST and MCP", async () => {
  const details = { requestId, reviewUrl: null, retryAfterSeconds: 15, retryable: true as const };
  const caller: DeliveryCaller = {
    async call() {
      return {
        ok: false,
        error: { code: "approval_pending", message: "Review is pending.", status: 409, details },
      };
    },
  };
  const response = await serveHttpApi(rest(input), caller);
  assert.equal(response.status, 409);
  assert.equal(response.headers.get("retry-after"), "15");
  assert.deepEqual(
    ((await response.json()) as { error: { details: unknown } }).error.details,
    details,
  );
  const rpc = await result(await serveMcp(mcp("runway_clearance_request", args), caller));
  assert.equal(rpc.result.isError, true);
  assert.deepEqual(JSON.parse(rpc.result.content[0].text).error.details, details);
});

test("approval, actor, policy and value injection is refused without echo before coordinator call", async () => {
  let calls = 0;
  const caller: DeliveryCaller = {
    async call() {
      calls++;
      return { ok: true, value: {} };
    },
  };
  const marker = "private-marker-never-reflect";
  for (const body of [
    { ...input, approved: true },
    { ...input, policy: marker },
    { ...input, actor: marker },
    { ...input, secretValue: marker },
    { ...input, [marker]: true },
    { ...input, subjectDigest: marker },
  ]) {
    const response = await serveHttpApi(rest(body), caller);
    assert.equal(response.status, 400);
    assert.ok(!(await response.text()).includes(marker));
    const rpc = await result(
      await serveMcp(mcp("runway_clearance_request", { ...args, input: body }), caller),
    );
    assert.ok(rpc.error || rpc.result?.isError);
    assert.ok(!JSON.stringify(rpc).includes(marker));
  }
  assert.equal(calls, 0);
});

test("clearance read preserves exact reference and rejects duplicate or unexpected query inputs opaquely", async () => {
  const calls: unknown[] = [];
  const caller: DeliveryCaller = {
    async call(workspaceId, operation) {
      calls.push({ workspaceId, operation });
      return {
        ok: true,
        value: {
          request: { id: requestId, state: "approved" },
          reviewUrl: null,
          retryAfterSeconds: null,
        },
      };
    },
  };
  const path = `https://runway.example/api/v1/workspaces/acme/flights/flight-1/clearance-requests/${requestId}`;
  const query = new URLSearchParams({ ...input, expectedVersion: "1" });
  const response = await serveHttpApi(new Request(path + "?" + query), caller);
  assert.equal(response.status, 200);
  assert.deepEqual(calls[0], {
    workspaceId: "acme",
    operation: { type: "clearanceGet", runId: "flight-1", input: { ...input, requestId } },
  });
  const marker = "private-query-marker";
  for (const suffix of [`&${marker}=true`, "&legId=other", `&expectedVersion=${marker}`]) {
    const denied = await serveHttpApi(new Request(path + "?" + query + suffix), caller);
    assert.equal(denied.status, 400);
    assert.ok(!(await denied.text()).includes(marker));
  }
  assert.equal(calls.length, 1);
});
