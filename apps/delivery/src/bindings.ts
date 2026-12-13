import type { Principal } from "@flightdeckhq/delivery";
import type { DeliveryCoordinator, DeliverySessions } from "./objects.ts";
import type { RunnerFleetCoordinator } from "./runner-fleet-do.ts";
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
        // Validate at the MCP boundary. Web sessions do not require a tool catalog.
        tools?: unknown;
      }
  >;
}
/** RPC entrypoints have contracts separate from generated plain Fetcher bindings. */
export type DeliveryEnv = Omit<Cloudflare.Env, "NATHAN" | "DELIVERY" | "SESSIONS"> & {
  RUNWAY_HOSTED_STAGE?: string;
  RUNWAY_STAGING_ENVIRONMENT_IDS?: string;
  NATHAN: NathanVerifier;
  DELIVERY: DurableObjectNamespace<DeliveryCoordinator>;
  SESSIONS: DurableObjectNamespace<DeliverySessions>;
  RUNNER_FLEET: DurableObjectNamespace<RunnerFleetCoordinator>;
  GATEKEEPER?: Fetcher;
  PDP_OAUTH_CLIENT_ID?: string;
  KANBANGER?: Fetcher;
  KANBANGER_ORIGIN?: string;
  KANBANGER_PLAN_PROJECTS?: string;
  KANBANGER_READ_TOKEN?: string;
  KANBANGER_STAGING_READ_TOKEN?: string;
  KANBANGER_STAGING_PLAN_PROJECTS?: string;
  VERIFY?: Fetcher;
  SOURCE?: Fetcher;
  SOURCE_ORIGIN?: string;
  SOURCE_NATHAN_TOKEN?: string;
  SOURCE_GATEKEEPER_TOKEN?: string;
  OPEN_APPROVAL?: Fetcher;
  /** Dedicated named private Runway bridge; the legacy generic receipt route is not used. */
  OPEN_APPROVAL_CLEARANCE?: Fetcher;
  OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN?: string;
  OPEN_APPROVAL_REVIEW_BASE_URL?: string;
  /** Exact workspace/plan revision/leg to pinned OpenApproval policy registrations. */
  RUNWAY_CLEARANCE_POLICIES?: string;
  EXECUTOR?: Fetcher;
  /** Private FlightdeckExecutor entrypoint, exclusively for registered bazel-build legs. */
  BAZEL_EXECUTOR?: Fetcher;
  EVENTS?: Fetcher;
  /** Trusted, workspace-scoped provider registrations. Credentials stay in separate secrets. */
  RUNWAY_BUILD_PROVIDERS?: string;
  /** Exact Atlas handoff and Forgejo inventory hashes, pinned outside requests. */
  RUNWAY_CATALOG_PIN?: string;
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
