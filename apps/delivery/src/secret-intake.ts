import {
  DeliveryError,
  parseSecretIntakeInput,
  parseSecretIntakePolicy,
  planSecretIntake,
} from "@flightdeckhq/delivery";
import { registeredFlightEnvironment } from "./manifests.ts";

type Configuration = { RUNWAY_ENVIRONMENTS?: string; RUNWAY_SECRET_POLICIES?: string };

/** Authorization must precede this function. All registry errors are deliberately opaque. */
export async function previewSecretIntake(env: Configuration, workspaceId: string, input: unknown) {
  const request = parseSecretIntakeInput(input);
  let policies: ReturnType<typeof parseSecretIntakePolicy>[];
  try {
    const raw = env.RUNWAY_SECRET_POLICIES;
    if (!raw || raw.length > 262144) throw new Error();
    const decoded: unknown = JSON.parse(raw);
    if (!Array.isArray(decoded) || decoded.length > 128) throw new Error();
    policies = decoded.map(parseSecretIntakePolicy);
    const identities = policies.map((policy) =>
      JSON.stringify([
        policy.workspaceId,
        policy.systemId,
        policy.environmentId,
        policy.requirementId,
      ]),
    );
    if (new Set(identities).size !== identities.length) throw new Error();
  } catch {
    throw new DeliveryError(
      "secret_intake_not_configured",
      "A valid secret-intake policy registry is required.",
      503,
    );
  }
  const policy = policies.find(
    (row) =>
      row.workspaceId === workspaceId &&
      row.systemId === request.systemId &&
      row.environmentId === request.environmentId &&
      row.requirementId === request.requirementId,
  );
  if (!policy)
    throw new DeliveryError(
      "secret_intake_unavailable",
      "No secret-intake policy is available for this request.",
      409,
    );
  const environment = registeredFlightEnvironment(
    env,
    workspaceId,
    request.systemId,
    request.environmentId,
  );
  return planSecretIntake(request, policy, environment);
}
