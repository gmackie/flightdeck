import {
  DeliveryError,
  type DeliveryResource,
  requireCondition as ensure,
} from "@flightdeckhq/delivery";
import type { AuthContext, DeliveryEnv, NathanVerifier } from "./bindings.ts";
import {
  boundedJson,
  type OAuthBridgeConfig,
  type OAuthBridgePorts,
  type OAuthSessionStore,
  requireSameOrigin,
  sessionTokens,
} from "./oauth-bridge.ts";
import { productionPdpOrigin } from "./production-pdp.ts";
import { stagingPdpOrigin } from "./staging-pdp.ts";

export function principalId(issuer: string, subject: string): string {
  return `principal:${encodeURIComponent(issuer)}:sub:${encodeURIComponent(subject)}`;
}
export function oauthConfig(env: DeliveryEnv): OAuthBridgeConfig {
  return {
    origin: env.FLIGHTDECK_ORIGIN,
    nathanOrigin: env.NATHAN_ORIGIN,
    clientId: env.NATHAN_CLIENT_ID,
    pdpClientId: env.PDP_OAUTH_CLIENT_ID,
    applicationResource: env.NATHAN_RESOURCE,
    applicationScopes: env.NATHAN_SCOPES,
    pdpResource: env.GATEKEEPER_RESOURCE,
    pdpScopes: env.GATEKEEPER_SCOPES,
    cookiePrefix: "flightdeck",
  };
}
export function sessions(env: DeliveryEnv): OAuthSessionStore {
  const stub = (id: string) => env.SESSIONS.get(env.SESSIONS.idFromName(id));
  return {
    put: (id, value) => stub(id).put(id, value),
    take: (id) => stub(id).take(id),
    get: (id) => stub(id).get(id),
    delete: (id) => stub(id).delete(id),
  };
}
export async function applicationGrant(binding: NathanVerifier, token: string, resource: string) {
  ensure(
    resource.startsWith("https://") && token.length > 0 && token.length <= 16384,
    "authentication_not_configured",
    "Configure the exact Nathan application resource.",
    503,
  );
  const grant = await binding.mcpGrant({ token, resource });
  ensure(
    grant?.active === true &&
      grant.resource === resource &&
      Number.isSafeInteger(grant.exp) &&
      grant.exp * 1000 > Date.now() &&
      typeof grant.sub === "string" &&
      grant.sub.length > 0 &&
      Array.isArray(grant.scopes),
    "invalid_grant",
    "A current Nathan application grant is required.",
    401,
  );
  return grant;
}
export function oauthPorts(env: DeliveryEnv): OAuthBridgePorts {
  return {
    sessions: sessions(env),
    fetch: globalThis.fetch,
    now: Date.now,
    validateApplicationToken: async (token) => ({
      expiresAt: (await applicationGrant(env.NATHAN, token, env.NATHAN_RESOURCE)).exp * 1000,
    }),
  };
}
function bearer(value: string | null): string | null {
  const match = /^Bearer ([^\s,]+)$/i.exec(value ?? "");
  return match?.[1] ?? null;
}

export async function authenticate(request: Request, env: DeliveryEnv) {
  ensure(
    env.NATHAN_ISSUER.startsWith("https://") && env.FLIGHTDECK_ORIGIN.startsWith("https://"),
    "authentication_not_configured",
    "Configure the application origin and exact Nathan token issuer.",
    503,
  );
  let applicationToken = bearer(request.headers.get("authorization"));
  let pdpToken = bearer(request.headers.get("x-gatekeeper-authorization"));
  let transport: AuthContext["transport"] = "bearer";
  if (!applicationToken) {
    ensure(
      !request.headers.has("authorization"),
      "invalid_authorization",
      "Use a Bearer access token.",
      401,
    );
    const tokens = await sessionTokens(request, oauthConfig(env), sessions(env), Date.now());
    ensure(
      tokens,
      "authentication_required",
      "Sign in with Nathan or present a delegated application grant.",
      401,
    );
    applicationToken = tokens.applicationToken;
    pdpToken = tokens.pdpToken;
    transport = "session";
    if (!["GET", "HEAD"].includes(request.method))
      requireSameOrigin(request, env.FLIGHTDECK_ORIGIN);
  }
  if (request.headers.has("origin"))
    ensure(
      request.headers.get("origin") === env.FLIGHTDECK_ORIGIN,
      "origin_not_allowed",
      "This origin is not allowed.",
      403,
    );
  const grant = await applicationGrant(env.NATHAN, applicationToken, env.NATHAN_RESOURCE);
  ensure(
    pdpToken && pdpToken !== applicationToken && pdpToken.length <= 16384,
    "pdp_grant_required",
    "A separate Gatekeeper PDP grant is required.",
    401,
  );
  const actor = { issuer: env.NATHAN_ISSUER, subject: grant.sub };

  const auth: AuthContext = {
    actor,
    principalId: principalId(actor.issuer, actor.subject),
    applicationToken,
    pdpToken,
    scopes: grant.scopes,
    expiresAt: grant.exp * 1000,
    transport,
  };

  return { auth, grant };
}
export type GatekeeperConfig = {
  origin: string;
  resources: string;
  binding?: Pick<Fetcher, "fetch">;
};
export async function authorize(
  auth: AuthContext,
  action: string,
  resource: DeliveryResource,
  config: GatekeeperConfig,
): Promise<void> {
  const neededScope = ["flightdeck.read", "flightdeck.list", "runway.clearance.read"].includes(
    action,
  )
    ? "flightdeck:read"
    : "flightdeck:write";
  return authorizeCatalogResource(
    auth,
    action,
    resource.workspaceId,
    config,
    "delivery",
    neededScope,
  );
}

/** Intake policy inspection has its own resource; existing deployment binding references retain delivery authorization. */
export async function authorizeSecretPlanning(
  auth: AuthContext,
  workspaceId: string,
  config: GatekeeperConfig,
): Promise<void> {
  return authorizeCatalogResource(
    auth,
    "runway.secret.inspect",
    workspaceId,
    config,
    "secrets",
    "runway:secrets:read",
  );
}

async function authorizeCatalogResource(
  auth: AuthContext,
  action: string,
  workspaceId: string,
  config: GatekeeperConfig,
  catalog: "delivery" | "secrets",
  neededScope: string,
): Promise<void> {
  ensure(auth.expiresAt > Date.now(), "invalid_grant", "The Nathan grant has expired.", 401);
  ensure(
    auth.scopes.includes(neededScope),
    "insufficient_scope",
    `The application grant lacks ${neededScope}.`,
    403,
  );
  let mapping: unknown;
  try {
    mapping = JSON.parse(config.resources);
  } catch {
    throw new DeliveryError(
      "policy_not_configured",
      "Configure Gatekeeper workspace resource IDs.",
      503,
    );
  }
  const workspace =
    mapping && typeof mapping === "object" && !Array.isArray(mapping)
      ? (mapping as Record<string, unknown>)[workspaceId]
      : null;
  const row =
    workspace && typeof workspace === "object" && !Array.isArray(workspace)
      ? (workspace as Record<string, unknown>)
      : null;
  // The workspace catalog is one registered policy boundary. Object IDs remain local authority data.
  const registeredId = row?.[catalog];
  ensure(
    typeof registeredId === "string" &&
      registeredId.length > 0 &&
      registeredId.length <= 256 &&
      config.binding &&
      config.origin.startsWith("https://"),
    "policy_not_configured",
    "Register this workspace's policy resource and Gatekeeper binding.",
    503,
  );
  ensure(
    new URL(config.origin).origin === config.origin,
    "policy_not_configured",
    "Configure Gatekeeper's exact PDP origin.",
    503,
  );
  let response: Response;
  try {
    // Detect a crossed service binding without disclosing the caller's PDP token.
    if (config.origin === stagingPdpOrigin || productionPdpOrigin(config.origin)) {
      const discovery = await config.binding.fetch(
        new Request(config.origin + "/.well-known/authzen-configuration", {
          redirect: "manual",
          signal: AbortSignal.timeout(5000),
        }),
      );
      const metadata = discovery.status === 200 ? await boundedJson(discovery, 4096) : undefined;
      if (
        metadata?.policy_decision_point !== config.origin ||
        metadata.access_evaluation_endpoint !== config.origin + "/access/v1/evaluation"
      )
        throw new Error("Unexpected private policy service");
      if (auth.expiresAt <= Date.now()) throw new Error("Grant expired during discovery");
    }
    response = await config.binding.fetch(
      new Request(`${config.origin}/access/v1/evaluation`, {
        method: "POST",
        headers: { authorization: `Bearer ${auth.pdpToken}`, "content-type": "application/json" },
        body: JSON.stringify({
          subject: { type: "identity", id: auth.principalId },
          action: { name: action },
          resource: { type: "gatekeeper-resource", id: registeredId },
        }),
        signal: AbortSignal.timeout(10_000),
        redirect: "manual",
      }),
    );
  } catch {
    throw new DeliveryError(
      "policy_unavailable",
      "Gatekeeper could not establish a current decision.",
      503,
    );
  }
  ensure(
    response.ok,
    "policy_unavailable",
    "Gatekeeper did not accept this PDP request.",
    response.status === 401 || response.status === 403 ? 403 : 503,
  );
  const result = await boundedJson(response, 16384);
  ensure(
    result.decision === true &&
      (result.obligations === undefined ||
        (Array.isArray(result.obligations) && result.obligations.length === 0)),
    "access_denied",
    "Gatekeeper did not permit this action.",
    403,
  );
}
