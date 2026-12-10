import type { Principal } from "@flightdeckhq/delivery";
import type { DeliveryCoordinator, DeliverySessions } from "./objects.ts";
export interface NathanVerifier {
  mcpGrant(input: { token: string; resource: string }): Promise<
    | { active: false }
    | {
        active: true;
        sub: string;
        clientId: string;
        grantId: string;
        resource: string;
        scope: string;
        scopes: string[];
        exp: number;
        principalKind: "agent";
      }
  >;
}
/** RPC entrypoints have contracts separate from generated plain Fetcher bindings. */
export type DeliveryEnv = Omit<Cloudflare.Env, "NATHAN" | "DELIVERY" | "SESSIONS"> & {
  NATHAN: NathanVerifier;
  DELIVERY: DurableObjectNamespace<DeliveryCoordinator>;
  SESSIONS: DurableObjectNamespace<DeliverySessions>;
  GATEKEEPER?: Fetcher;
  VERIFY?: Fetcher;
  OPEN_APPROVAL?: Fetcher;
  EXECUTOR?: Fetcher;
  EVENTS?: Fetcher;
  /** Trusted, workspace-scoped provider registrations. Credentials stay in separate secrets. */
  RUNWAY_BUILD_PROVIDERS?: string;
  /** Reference-only, system-scoped Cloudflare destinations; no secret values or credentials. */
  RUNWAY_ENVIRONMENTS?: string;
  /** Reference-only intake policies; provider credentials and transient handles are prohibited. */
  RUNWAY_SECRET_POLICIES?: string;
  SESSION_ENCRYPTION_KEY?: string;
  VERIFY_NATHAN_TOKEN?: string;
  VERIFY_GATEKEEPER_TOKEN?: string;
  OPEN_APPROVAL_NATHAN_TOKEN?: string;
  OPEN_APPROVAL_GATEKEEPER_TOKEN?: string;
};
export type AuthContext = {
  actor: Principal;
  principalId: string;
  applicationToken: string;
  pdpToken: string;
  scopes: string[];
  expiresAt: number;
  transport: "bearer" | "session";
};
