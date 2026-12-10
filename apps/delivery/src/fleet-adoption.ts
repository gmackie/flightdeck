import { digest } from "@flightdeckhq/delivery";
import {
  buildProviderFingerprint,
  describeBuildProvider,
  type PrivateFleetRegistration,
} from "./build-providers.ts";

/** A deterministic proposal from server-owned configuration, never an enrollment command. */
export async function planFleetAdoption(configuration: PrivateFleetRegistration) {
  const registration = structuredClone(configuration);
  const description = describeBuildProvider(registration);
  const fleet = description.fleet ?? null;
  const requirements = [
    { id: "profile", configured: fleet !== null },
    { id: "control-contract", configured: fleet?.protocol === "runway-fleet-v1" },
    { id: "scheduler-owner", configured: fleet?.scheduler === "runway" },
    { id: "admission-open", configured: fleet?.admission === "open" },
    { id: "general-lane", configured: fleet?.lane === "general-container" },
    { id: "execution-driver", configured: !!fleet && fleet.executionDriver !== "legacy" },
    { id: "sandbox-policy", configured: fleet?.isolation === "sandboxed" },
    { id: "toolchain", configured: !!fleet?.toolchainDigest },
  ];
  const plan = {
    kind: "runway.fleet-adoption-plan/v1" as const,
    workspaceId: registration.workspaceId,
    projectId: registration.projectId,
    providerId: registration.id,
    configurationDigest: registration.configurationDigest,
    registrationDigest: await buildProviderFingerprint(registration),
    fleet,
    evidence: {
      source: "trusted-registration" as const,
      inventory: "not-connected" as const,
      nodeCount: null,
      freeSlots: null,
      currentWork: "unknown" as const,
      deployedAgentProtocol: "unverified" as const,
    },
    requirements,
    blockers: [
      ...requirements.filter((item) => !item.configured).map((item) => item.id),
      "live-inventory-and-identity",
      "capacity-authority-and-node-fencing",
      "transport-and-runtime-qualification",
      "build-and-recovery-evidence",
      "acknowledged-owner-handoff",
    ],
    stages: [
      {
        id: "inventory",
        requirement:
          "Import separate Forgejo Actions and native ForgeGraph CI identities, source timestamps, completeness and current work without re-enqueueing jobs.",
      },
      {
        id: "identity",
        requirement:
          "Verify stable node and physical slot identities, explicit capacity partitions, per-job limits, scratch space, driver, toolchain and cache trust policy.",
      },
      {
        id: "shadow",
        requirement:
          "Observe current work and compare results. Retain existing Tailscale routes and the current scheduler owner.",
      },
      {
        id: "qualify",
        requirement:
          "Prove the narrow outbound agent or scoped HTTPS gateway contract, durable acceptance, cancellation, terminal outbox, restart recovery and artifact evidence.",
      },
      {
        id: "reserve",
        requirement:
          "Reserve isolated canary capacity through its current owner. Do not let different pools or transports double-count a physical slot or host budget.",
      },
      {
        id: "drain",
        requirement:
          "Close old admissions and resolve all active or unknown work. A stale snapshot, cancel request or lease expiry does not prove cleanup.",
      },
      {
        id: "handoff",
        requirement:
          "Revoke old admission authority, obtain executor cleanup and fencing acknowledgements, then advance the ownership epoch for the explicit partition.",
      },
      {
        id: "canary",
        requirement:
          "Run pinned, capped canaries and recovery drills; expand by pool only after Verify and operator evidence. Deployment target ownership transfers separately.",
      },
    ].map((stage) => ({ ...stage, status: "pending" as const })),
    dispatchEnabled: false as const,
    operationCreated: false as const,
    authorityTransferred: false as const,
    networkChanged: false as const,
    transferReady: false as const,
  };
  return { ...plan, planDigest: await digest(plan) };
}
