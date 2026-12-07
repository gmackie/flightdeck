import { DeliveryError } from "@flightdeckhq/delivery";
import { authenticate, oauthConfig, oauthPorts } from "./auth.ts";
import type { DeliveryEnv } from "./bindings.ts";
import { deliveryCaller } from "./client.ts";
import { boundedRequest, serveHttpApi } from "./http-api.ts";
import { serveMcp } from "./mcp.ts";
import { handleOAuth, OAuthBridgeError, validateOAuthConfig } from "./oauth-bridge.ts";

export { DeliveryCoordinator, DeliverySessions } from "./objects.ts";

function secure(response: Response, prototype = false): Response {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  headers.set(
    "content-security-policy",
    `default-src 'self'; script-src 'self'${prototype ? " 'unsafe-inline'" : ""}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`,
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
function configuration(env: DeliveryEnv) {
  let signInReady = false;
  try {
    validateOAuthConfig(oauthConfig(env));
    signInReady = !!env.SESSION_ENCRYPTION_KEY;
  } catch {
    /* Public login exposes capability readiness only. */
  }
  return {
    product: "Flightdeck",
    signInReady,
    authentication: "Nathan",
    authorization: "Gatekeeper",
    protocolVersion: 1,
  };
}
function errorResponse(error: unknown, env: DeliveryEnv): Response {
  const known = error instanceof DeliveryError || error instanceof OAuthBridgeError;
  const status = known ? error.status : 503;
  const headers = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  if (status === 401 && env.FLIGHTDECK_ORIGIN)
    headers.set(
      "www-authenticate",
      `Bearer resource_metadata="${env.FLIGHTDECK_ORIGIN}/.well-known/oauth-protected-resource"`,
    );
  return new Response(
    JSON.stringify({
      error: {
        code: known ? error.code : "delivery_unavailable",
        message: known
          ? error.message
          : "The delivery service is unavailable. Retry with the same command identity.",
      },
    }),
    { status, headers },
  );
}
export default {
  async fetch(original: Request, env: DeliveryEnv): Promise<Response> {
    const url = new URL(original.url);
    const path = url.pathname;
    try {
      if (path === "/health")
        return secure(
          Response.json({
            service: "flightdeck-delivery",
            status: "available",
            configured: configuration(env).signInReady,
          }),
        );
      if (path === "/auth/config" && original.method === "GET")
        return secure(Response.json(configuration(env)));
      if (path === "/.well-known/oauth-protected-resource") {
        if (!env.NATHAN_RESOURCE)
          throw new DeliveryError(
            "authentication_not_configured",
            "Register the Nathan application resource.",
            503,
          );
        return secure(
          Response.json({
            resource: env.NATHAN_RESOURCE,
            authorization_servers: [`${env.NATHAN_ORIGIN}/mcp-oauth`],
            scopes_supported: ["flightdeck:read", "flightdeck:write"],
            bearer_methods_supported: ["header"],
          }),
        );
      }
      if (
        ["/login", "/login.html", "/login.js", "/app.css", "/flightdeck.svg"].includes(path) &&
        ["GET", "HEAD"].includes(original.method)
      ) {
        const target = new URL(original.url);
        if (path === "/login") target.pathname = "/login.html";
        return secure(await env.ASSETS.fetch(new Request(target, original)));
      }
      const oauth = await handleOAuth(original, oauthConfig(env), oauthPorts(env));
      if (oauth) return secure(oauth);
      let auth;
      try {
        auth = await authenticate(original, env);
      } catch (error) {
        if (
          original.method === "GET" &&
          !path.startsWith("/api/") &&
          path !== "/mcp" &&
          original.headers.get("accept")?.includes("text/html")
        )
          return secure(Response.redirect(new URL("/login", original.url).toString(), 303));
        throw error;
      }
      if (path === "/api/me")
        return secure(
          Response.json({
            actor: auth.actor,
            scopes: auth.scopes,
            expiresAt: auth.expiresAt,
            transport: auth.transport,
            authMethod: "delegated Nathan grants",
          }),
        );
      const request = await boundedRequest(original);
      const caller = deliveryCaller(env, auth);
      if (path === "/mcp") return secure(await serveMcp(request, caller));
      if (path.startsWith("/api/")) return secure(await serveHttpApi(request, caller));
      if (!["GET", "HEAD"].includes(request.method))
        throw new DeliveryError("method_not_allowed", "This resource is read only.", 405);
      let asset = await env.ASSETS.fetch(request);
      const prototype = path.startsWith("/prototype/");
      if (prototype && asset.headers.get("content-type")?.includes("text/html")) {
        asset = new HTMLRewriter()
          .on("body", {
            element(element) {
              element.prepend(
                '<aside style="position:relative;z-index:10000;padding:12px 20px;background:#41371f;color:#f5d998;font:14px system-ui;text-align:center">Recovered design reference · Simulated data and local browser state · <a href="/" style="color:inherit;text-decoration:underline">Open live delivery</a></aside>',
                { html: true },
              );
            },
          })
          .transform(asset);
      }
      return secure(asset, prototype);
    } catch (error) {
      return secure(errorResponse(error, env));
    }
  },
} satisfies ExportedHandler<DeliveryEnv>;
