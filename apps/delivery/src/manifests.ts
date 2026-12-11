import {
  DeliveryError,
  type FlightEnvironment,
  manifestArtifact,
  parseFlightEnvironment,
  planManifestLeg,
  sealFlightManifest,
  verifyFlightManifest,
} from "@flightdeckhq/delivery";

type Configuration = { RUNWAY_ENVIRONMENTS?: string };
export type ManifestLegRequest = { sealed: unknown; environmentId: string; legId: string };

/** Read only after workspace authorization. This registry is never request-controlled. */
function environments(env: Configuration): FlightEnvironment[] {
  if (!env.RUNWAY_ENVIRONMENTS) return [];
  try {
    if (env.RUNWAY_ENVIRONMENTS.length > 262144) throw new Error();
    const parsed: unknown = JSON.parse(env.RUNWAY_ENVIRONMENTS);
    if (!Array.isArray(parsed) || parsed.length > 64) throw new Error();
    const values = parsed.map(parseFlightEnvironment);
    const ids = new Set<string>();
    const stacks = new Set<string>();
    const workers = new Set<string>();
    const resources = new Set<string>();
    const secrets = new Set<string>();
    for (const value of values) {
      const id = `${value.workspaceId}:${value.id}`;
      const stack = `${value.accountId}:${value.alchemy.stack}:${value.alchemy.stage}`;
      if (ids.has(id) || stacks.has(stack)) throw new Error();
      ids.add(id);
      stacks.add(stack);
      for (const unit of value.unitNames) {
        const key = `${value.accountId}:${unit.workerName}`;
        if (workers.has(key)) throw new Error();
        workers.add(key);
      }
      for (const resource of value.resources.filter((item) => item.kind !== "container")) {
        const key = `${value.accountId}:${resource.kind}:${resource.resourceId}`;
        if (resources.has(key)) throw new Error();
        resources.add(key);
      }
      for (const secret of value.secrets) {
        const key = `${value.accountId}:${secret.storeId}:${secret.secretName}`;
        if (secrets.has(key)) throw new Error();
        secrets.add(key);
      }
    }
    return values;
  } catch {
    throw new DeliveryError(
      "flight_environments_invalid",
      "The trusted environment registry is invalid.",
      503,
    );
  }
}

export async function inspectManifest(workspaceId: string, input: unknown) {
  const sealed = await sealFlightManifest(input);
  if (sealed.manifest.workspaceId !== workspaceId)
    throw new DeliveryError(
      "manifest_workspace_mismatch",
      "Use a manifest scoped to the authorized workspace.",
      400,
    );
  return {
    workspaceId,
    sealed,
    artifact: await manifestArtifact(sealed),
    artifactBytesVerified: false,
    verificationGranted: false,
    operationCreated: false,
  };
}

/** Call only after the relevant workspace policy has authorized metadata access. */
export function registeredFlightEnvironment(
  env: Configuration,
  workspaceId: string,
  systemId: string,
  environmentId: string,
): FlightEnvironment {
  const environment = environments(env).find(
    (item) =>
      item.workspaceId === workspaceId && item.systemId === systemId && item.id === environmentId,
  );
  if (!environment)
    throw new DeliveryError(
      "flight_environment_unavailable",
      "Select an environment registered for this workspace and system.",
      409,
    );
  return environment;
}

export async function previewManifestLeg(
  env: Configuration,
  workspaceId: string,
  request: ManifestLegRequest,
) {
  const sealed = await verifyFlightManifest(request.sealed);
  if (sealed.manifest.workspaceId !== workspaceId)
    throw new DeliveryError(
      "manifest_workspace_mismatch",
      "Use a manifest scoped to the authorized workspace.",
      400,
    );
  const environment = registeredFlightEnvironment(
    env,
    workspaceId,
    sealed.manifest.systemId,
    request.environmentId,
  );
  return planManifestLeg(sealed, environment, request.legId);
}
