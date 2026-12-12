import assert from "node:assert/strict";
import { Array } from "effect";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { agentGrant, rpcBody } from "./mcp-fixture.ts";

export async function mcpWorker(
  profile: Record<string, string | Record<string, string>> = {},
  bindPolicy = true,
) {
  const grant = agentGrant();
  const resource = String(profile.NATHAN_RESOURCE ?? grant.resource);
  const issuer = String(profile.NATHAN_ISSUER ?? "https://id.example/api/auth");
  const policyCalls: string[] = [];
  const verifications: string[] = [];

  const current = {
    ...grant,
    resource,
    tools: { enforced: true, allowed: ["runway_plans"], needScopes: {} },
  };

  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "delivery",
          modules: true,
          scriptPath: "build/worker.js",
          compatibilityDate: "2026-11-24",
          compatibilityFlags: ["nodejs_compat"],
          durableObjects: {
            DELIVERY: { className: "DeliveryCoordinator", useSQLite: true },
            SESSIONS: { className: "DeliverySessions", useSQLite: true },
          },
          bindings: {
            FLIGHTDECK_ORIGIN: new URL(resource).origin,
            NATHAN_ORIGIN: new URL(issuer).origin,
            NATHAN_ISSUER: issuer,
            NATHAN_RESOURCE: resource,
            GATEKEEPER_ORIGIN: "https://policy.example",
            FLIGHTDECK_GATEKEEPER_RESOURCES: JSON.stringify({
              acme: { delivery: "acme-policy" },
              other: { delivery: "other-policy" },
            }),
            ...profile,
          },
          serviceBindings: {
            NATHAN: {
              name: "nathan",
              entrypoint: "NathanVerifier",
              props: { applicationId: "flightdeck" },
            },
            ...(bindPolicy && {
              GATEKEEPER: async (request: Request) => {
                if (request.method === "GET") {
                  const origin = profile.GATEKEEPER_ORIGIN;
                  assert.equal(request.url, origin + "/.well-known/authzen-configuration");
                  assert.equal(request.headers.get("authorization"), null);
                  return Response.json({
                    policy_decision_point: origin,
                    access_evaluation_endpoint: origin + "/access/v1/evaluation",
                  });
                }
                const input = await request.json();

                assert.equal(request.headers.get("authorization"), "Bearer pdp-token");
                assert.equal(
                  input.subject.id,
                  `principal:${encodeURIComponent(issuer)}:sub:operator`,
                );
                assert.equal(input.action.name, "flightdeck.list");
                policyCalls.push(input.resource.id);

                if (profile.GATEKEEPER_ORIGIN)
                  assert.equal(request.url, profile.GATEKEEPER_ORIGIN + "/access/v1/evaluation");
                return Response.json({ decision: input.resource.id === "acme-policy" });
              },
            }),
          },
        },
        {
          name: "nathan",
          modules: true,
          compatibilityDate: "2026-11-24",
          script: `import { WorkerEntrypoint } from "cloudflare:workers";
          export class NathanVerifier extends WorkerEntrypoint {
            async mcpGrant({token, resource}) {
              if (this.ctx.props.applicationId !== "flightdeck") return {active: false};
              return (await this.env.GRANTS.fetch("https://fixture.example", {
                method: "POST", body: JSON.stringify({token, resource})
              })).json();
            }
          }
          export default { fetch() { return new Response(null, {status: 404}); } };`,
          serviceBindings: {
            GRANTS: async (request: Request) => {
              const input = await request.json();

              assert.equal(input.resource, resource);
              verifications.push(input.token);

              if (input.token === "direct" || input.token === "delegated")
                return Response.json(current);

              if (input.token === "web")
                return Response.json({ ...grant, resource, tools: undefined });

              return Response.json({ active: false });
            },
          },
        },
      ],
    }),
  );

  async function rpc(token: string, name?: string, workspaceId = "acme", pdp = "pdp-token") {
    const response = await runtime.dispatchFetch(resource, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
        authorization: "Bearer " + token,
        ...(pdp && { "x-gatekeeper-authorization": "Bearer " + pdp }),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: name ? "tools/call" : "tools/list",
        params: name ? { name, arguments: { workspaceId } } : {},
      }),
    });

    return { status: response.status, body: await rpcBody(response) };
  }

  async function names(token: string) {
    const { status, body } = await rpc(token);

    assert.equal(status, 200, JSON.stringify(body));

    return Array.map(body.result.tools, (tool: { name: string }) => tool.name);
  }

  return { runtime, current, resource, issuer, policyCalls, verifications, rpc, names };
}
