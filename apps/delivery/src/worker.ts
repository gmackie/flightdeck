import { DeliveryError } from "@flightdeckhq/delivery";
import { authenticate, oauthConfig, oauthPorts } from "./auth.ts";
import type { DeliveryEnv } from "./bindings.ts";
import { deliveryCaller } from "./client.ts";
import { boundedRequest, serveHttpApi } from "./http-api.ts";
import { serveMcp } from "./mcp.ts";
import { handleOAuth, OAuthBridgeError, validateOAuthConfig } from "./oauth-bridge.ts";

export { DeliveryCoordinator, DeliverySessions } from "./objects.ts";
export { RunnerFleetCoordinator } from "./runner-fleet-do.ts";

function secure(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  headers.set(
    "content-security-policy",
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`,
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
    product: "Runway",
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
            service: "runway-delivery",
            status: "available",
            configured: configuration(env).signInReady,
          }),
        );
      if (path === "/auth/config" && original.method === "GET")
        return secure(Response.json(configuration(env)));
      if (
        path === "/.well-known/oauth-protected-resource" ||
        path === "/.well-known/oauth-protected-resource/mcp"
      ) {
        const scopes = env.NATHAN_SCOPES?.match(/\S+/g);
        if (!env.NATHAN_ORIGIN || !env.NATHAN_RESOURCE || !scopes)
          throw new DeliveryError(
            "authentication_not_configured",
            "Configure the Nathan issuer, application resource and registered scopes.",
            503,
          );
        return secure(
          Response.json({
            resource: env.NATHAN_RESOURCE,
            authorization_servers: [`${env.NATHAN_ORIGIN}/mcp-oauth`],
            scopes_supported: [...new Set(scopes)],
            bearer_methods_supported: ["header"],
          }),
        );
      }
      if (
        [
          "/login",
          "/login.html",
          "/login.js",
          "/app.css",
          "/appearance.js",
          "/runway.svg",
        ].includes(path) &&
        ["GET", "HEAD"].includes(original.method)
      ) {
        // Native assets canonicalize /login.html to /login. Rewriting back loops forever.
        return secure(await env.ASSETS.fetch(original));
      }
      const oauth = await handleOAuth(original, oauthConfig(env), oauthPorts(env));
      if (oauth) return secure(oauth);
      // A slow upload must not retain a decision made before revocation.
      const buffered = path === "/mcp" ? await boundedRequest(original) : undefined;
      let identity;
      try {
        identity = await authenticate(buffered ?? original, env);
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

      const { auth, grant } = identity;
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
      const catalogUpload =
        original.method === "POST" &&
        /^\/api\/v1\/workspaces\/[^/]+\/migration\/catalog$/.test(path);
      const request =
        buffered ?? (await boundedRequest(original, catalogUpload ? 524288 : undefined));
      const caller = deliveryCaller(env, auth);
      if (path === "/mcp") {
        if (auth.applicationToken === auth.pdpToken)
          throw new DeliveryError(
            "pdp_grant_required",
            "A separate Gatekeeper PDP grant is required.",
            401,
          );

        return secure(await serveMcp(request, caller, grant));
      }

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
                '<aside class="prototype-notice">Design reference · Simulated data · <a href="/">Open Runway delivery</a></aside>',
                { html: true },
              );
            },
          })
          .transform(asset);
      }
      return secure(asset);
    } catch (error) {
      return secure(errorResponse(error, env));
    }
  },
} satisfies ExportedHandler<DeliveryEnv>;
