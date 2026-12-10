import { DeliveryError } from "@flightdeckhq/delivery";
import { BuildProviderError, describeBuildProvider, planBuild } from "./build-providers.ts";
import { planFleetAdoption } from "./fleet-adoption.ts";
import { MigrationError, planForgeGraphImport } from "./migration.ts";

type Registration = Parameters<typeof planBuild>[0];
export type ExecutionRequest = Omit<Parameters<typeof planBuild>[1], "workspaceId">;
type Configuration = { RUNWAY_BUILD_PROVIDERS?: string };

/** Registration is deployment-controlled configuration, never a request parameter. */
function registrations(env: Configuration, workspaceId: string): Registration[] {
  if (!env.RUNWAY_BUILD_PROVIDERS) return [];
  try {
    if (env.RUNWAY_BUILD_PROVIDERS.length > 131072) throw new Error();
    const value: unknown = JSON.parse(env.RUNWAY_BUILD_PROVIDERS);
    if (!Array.isArray(value) || value.length > 32) throw new Error();
    const ids = new Set<string>();
    for (const entry of value) {
      if (
        !entry ||
        typeof entry !== "object" ||
        typeof entry.id !== "string" ||
        typeof entry.workspaceId !== "string"
      )
        throw new Error();
      const key = `${entry.workspaceId}:${entry.id}`;
      if (ids.has(key)) throw new Error();
      ids.add(key);
    }
    return value.filter((entry) => entry.workspaceId === workspaceId) as Registration[];
  } catch {
    throw new DeliveryError(
      "build_providers_invalid",
      "The trusted build provider registry is invalid.",
      503,
    );
  }
}

export function executionCatalog(env: Configuration, workspaceId: string) {
  try {
    const providers = registrations(env, workspaceId).map((provider) =>
      describeBuildProvider(provider),
    );
    return {
      workspaceId,
      providers,
      configuration: providers.length ? "configured" : "unconfigured",
      dispatchEnabled: false,
      reason:
        "Provider planning is available. Durable provider dispatch must be qualified and connected through the trusted executor before admission.",
    };
  } catch (error) {
    if (error instanceof DeliveryError) throw error;
    throw new DeliveryError(
      "build_providers_invalid",
      "The trusted build provider registry is invalid.",
      503,
    );
  }
}

export async function executionPlan(
  env: Configuration,
  workspaceId: string,
  request: ExecutionRequest,
) {
  const registration = registrations(env, workspaceId).find(
    (provider) => provider.id === request.providerId,
  );
  if (!registration)
    throw new DeliveryError(
      "build_provider_unavailable",
      "Select a provider registered for this workspace.",
      409,
    );
  try {
    const plan = await planBuild(registration, { ...request, workspaceId });
    return { workspaceId, plan, dispatchEnabled: false, operationCreated: false };
  } catch (error) {
    if (error instanceof BuildProviderError)
      throw new DeliveryError(error.code, error.message, 409);
    throw new DeliveryError(
      "build_plan_invalid",
      "The build request could not be bound to the registered provider.",
      400,
    );
  }
}

export async function forgeGraphImportPreview(workspaceId: string, configuration: unknown) {
  try {
    return await planForgeGraphImport({ workspaceId, configuration });
  } catch (error) {
    // This pure planner performs no network I/O. Its own errors contain no raw
    // source configuration or credentials; unexpected errors stay opaque.
    if (error instanceof MigrationError) {
      throw new DeliveryError(error.code, error.message, 400);
    }
    throw new DeliveryError(
      "migration_input_invalid",
      "Provide a valid parsed ForgeGraph deployment configuration without credentials.",
      400,
    );
  }
}

export async function fleetAdoptionPreview(
  env: Configuration,
  workspaceId: string,
  providerId: string,
) {
  const registration = registrations(env, workspaceId).find(
    (provider) => provider.id === providerId,
  );
  if (!registration || registration.kind !== "private-fleet")
    throw new DeliveryError(
      "build_provider_unavailable",
      "Select a private fleet registered for this workspace.",
      409,
    );
  try {
    return await planFleetAdoption(registration);
  } catch {
    throw new DeliveryError(
      "build_providers_invalid",
      "The trusted fleet provider registration is invalid.",
      503,
    );
  }
}
