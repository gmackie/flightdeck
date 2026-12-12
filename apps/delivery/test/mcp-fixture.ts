import type { DeliveryCaller } from "../src/client.ts";
import { serveMcp } from "../src/mcp.ts";
import type { ApplicationGrant } from "../src/mcp-policy.ts";

export function agentGrant(
  scopes = ["flightdeck:read", "flightdeck:write", "runway:secrets:read"],
): ApplicationGrant {
  return {
    active: true,
    resource: "https://runway.example/mcp",
    principalKind: "agent",
    sub: "operator",
    grantId: "runway-grant",
    clientId: "client",
    scope: scopes.join(" "),
    scopes,
    exp: Math.floor(Date.now() / 1000) + 300,
    tools: { enforced: false, allowed: [], needScopes: {} },
  };
}

/** Protocol parity tests exercise all handlers under explicit scope-only policy. */
export function serveWithGrant(request: Request, caller: DeliveryCaller) {
  return serveMcp(request, caller, agentGrant());
}

export async function rpcBody(response: Response) {
  const text = await response.text();
  const data = /^data: (.+)$/m.exec(text);

  return JSON.parse(data?.[1] ?? text);
}
