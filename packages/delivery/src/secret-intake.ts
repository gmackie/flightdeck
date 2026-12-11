import { DeliveryError } from "./errors.ts";
import { type FlightEnvironment, parseFlightEnvironment } from "./flight-manifest.ts";
import { digest } from "./hash.ts";

/** Protected entry is a Runway capability available to independently authorized clients. */
export type SecretIntakeMethod = "cloudflare-mint" | "protected-entry";
export type SecretIntakeInput = {
  systemId: string;
  environmentId: string;
  requirementId: string;
  consumerId: string;
  method: SecretIntakeMethod;
  accessTtlSeconds: number;
};
export type SecretIntakePolicy = {
  schema: "runway.secret-intake-policy/v1";
  id: string;
  revision: string;
  workspaceId: string;
  systemId: string;
  environmentId: string;
  environmentRevision: string;
  ownershipEpoch: number;
  requirementId: string;
  consumers: { id: string; kind: "worker" | "deploy-executor" | "build-proxy" }[];
  methods: SecretIntakeMethod[];
  maxAccessTtlSeconds: number;
  intakeTtlSeconds: number;
  credentialKind: "cloudflare-account-token" | "external-token";
  permissionTemplate: {
    id: string;
    revision: string;
    permissionIds: string[];
    resourceIds: string[];
  } | null;
};

const id = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);
const boundedInt = (value: unknown, min: number, max: number): value is number =>
  Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
const methods = ["cloudflare-mint", "protected-entry"] as const;
function requireInput(condition: unknown): asserts condition {
  if (!condition)
    throw new DeliveryError(
      "secret_intake_invalid",
      "Use only the declared secret-intake metadata. Credentials belong in the protected channel.",
      400,
    );
}
function object(value: unknown, keys: string[]): Record<string, unknown> {
  requireInput(value !== null && typeof value === "object" && !Array.isArray(value));
  requireInput(Object.getPrototypeOf(value) === Object.prototype);
  const row = value as Record<string, unknown>;
  requireInput(Object.keys(row).length === keys.length);
  requireInput(keys.every((key) => Object.hasOwn(row, key)));
  requireInput(Object.keys(row).every((key) => keys.includes(key)));
  return row;
}
function unique<T>(items: T[], identity: (item: T) => string): void {
  requireInput(new Set(items.map(identity)).size === items.length);
}

export function parseSecretIntakeInput(value: unknown): SecretIntakeInput {
  const row = object(value, [
    "systemId",
    "environmentId",
    "requirementId",
    "consumerId",
    "method",
    "accessTtlSeconds",
  ]);
  requireInput([row.systemId, row.environmentId, row.requirementId, row.consumerId].every(id));
  requireInput(typeof row.method === "string" && methods.some((method) => method === row.method));
  requireInput(boundedInt(row.accessTtlSeconds, 60, 7_776_000));
  return structuredClone(row) as SecretIntakeInput;
}

/** Deployment-owned configuration. No values, handles, URLs or caller-provided provider policy. */
export function parseSecretIntakePolicy(value: unknown): SecretIntakePolicy {
  const row = object(value, [
    "schema",
    "id",
    "revision",
    "workspaceId",
    "systemId",
    "environmentId",
    "environmentRevision",
    "ownershipEpoch",
    "requirementId",
    "consumers",
    "methods",
    "maxAccessTtlSeconds",
    "intakeTtlSeconds",
    "credentialKind",
    "permissionTemplate",
  ]);
  requireInput(row.schema === "runway.secret-intake-policy/v1");
  requireInput(
    [
      row.id,
      row.revision,
      row.workspaceId,
      row.systemId,
      row.environmentId,
      row.environmentRevision,
      row.requirementId,
    ].every(id),
  );
  requireInput(
    typeof row.environmentRevision === "string" &&
      /^sha256:[a-f0-9]{64}$/.test(row.environmentRevision),
  );
  requireInput(boundedInt(row.ownershipEpoch, 0, Number.MAX_SAFE_INTEGER));
  requireInput(boundedInt(row.maxAccessTtlSeconds, 60, 7_776_000));
  requireInput(boundedInt(row.intakeTtlSeconds, 30, 600));
  requireInput(
    Array.isArray(row.consumers) && row.consumers.length > 0 && row.consumers.length <= 32,
  );
  const consumers = row.consumers.map((item) => {
    const consumer = object(item, ["id", "kind"]);
    requireInput(id(consumer.id));
    requireInput(
      ["worker", "deploy-executor", "build-proxy"].some((kind) => kind === consumer.kind),
    );
    return consumer as SecretIntakePolicy["consumers"][number];
  });
  unique(consumers, (consumer) => consumer.id);
  requireInput(Array.isArray(row.methods) && row.methods.length > 0 && row.methods.length <= 2);
  requireInput(row.methods.every((method) => methods.some((allowed) => allowed === method)));
  unique(row.methods, (method) => method);
  requireInput(
    ["cloudflare-account-token", "external-token"].some((kind) => kind === row.credentialKind),
  );
  if (row.credentialKind === "external-token") {
    requireInput(row.permissionTemplate === null && !row.methods.includes("cloudflare-mint"));
  } else {
    const template = object(row.permissionTemplate, [
      "id",
      "revision",
      "permissionIds",
      "resourceIds",
    ]);
    requireInput(id(template.id) && id(template.revision));
    for (const key of ["permissionIds", "resourceIds"] as const) {
      requireInput(
        Array.isArray(template[key]) && template[key].length > 0 && template[key].length <= 64,
      );
      requireInput(
        template[key].every(
          (item) => typeof item === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,255}$/.test(item),
        ),
      );
      unique(template[key], (item) => item);
    }
  }
  const policy = structuredClone(row) as SecretIntakePolicy;
  policy.consumers.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  policy.methods.sort();
  policy.permissionTemplate?.permissionIds.sort();
  policy.permissionTemplate?.resourceIds.sort();
  return policy;
}

/** A review is metadata, not a collection session, grant, or provider observation. */
export async function planSecretIntake(
  input: unknown,
  registration: unknown,
  destination: FlightEnvironment,
) {
  const request = parseSecretIntakeInput(input);
  const policy = parseSecretIntakePolicy(registration);
  const environment = parseFlightEnvironment(destination);
  const sameScope =
    policy.workspaceId === environment.workspaceId &&
    policy.systemId === request.systemId &&
    request.systemId === environment.systemId &&
    policy.environmentId === request.environmentId &&
    request.environmentId === environment.id &&
    policy.environmentRevision === environment.revision &&
    policy.ownershipEpoch === environment.ownershipEpoch &&
    policy.requirementId === request.requirementId;
  const mapping = environment.secrets.find(
    (secret) => secret.requirementId === request.requirementId,
  );
  const consumer = policy.consumers.find((item) => item.id === request.consumerId);
  if (
    !sameScope ||
    !mapping ||
    !consumer ||
    !policy.methods.includes(request.method) ||
    request.accessTtlSeconds > policy.maxAccessTtlSeconds
  )
    throw new DeliveryError(
      "secret_intake_not_permitted",
      "This intake does not match the registered destination and policy.",
      403,
    );
  if (
    consumer.kind === "worker" &&
    !environment.unitNames.some((unit) => unit.unitId === consumer.id)
  )
    throw new DeliveryError(
      "secret_intake_not_permitted",
      "This intake does not match the registered destination and policy.",
      403,
    );
  const subject = {
    schema: "runway.secret-intake-preview/v1" as const,
    workspaceId: environment.workspaceId,
    request,
    policyDigest: await digest(policy),
    environmentDigest: await digest(environment),
    policy: { id: policy.id, revision: policy.revision },
    ownershipEpoch: environment.ownershipEpoch,
    storage: {
      provider: "cloudflare-secrets-store" as const,
      accountId: environment.accountId,
      storeId: mapping.storeId,
      mode: "new-generation-name" as const,
      existingBindingName: mapping.secretName,
      existingMappingRevision: mapping.rotationRevision,
      scopes: ["workers"],
    },
    consumer,
    credentialKind: policy.credentialKind,
    permissionTemplate: policy.permissionTemplate,
    lifetime: {
      accessTtlSeconds: request.accessTtlSeconds,
      intakeTtlSeconds: policy.intakeTtlSeconds,
      providerExpiry:
        request.method === "cloudflare-mint" ? "required-at-mint" : "requires-provider-observation",
    },
  };
  return {
    ...subject,
    digest: await digest(subject),
    collection: {
      mode:
        request.method === "cloudflare-mint"
          ? "trusted-mint-and-store"
          : "destination-bound-private-handoff",
      agentValueAccess: false,
      ordinaryToolResultAllowed: false,
      privateFileFallbackAllowed: false,
      referenceGrantsAccess: false,
    },
    credentialMinted: false,
    secretStored: false,
    runtimeValidated: false,
    bindingChanged: false,
    collectionEnabled: false,
    operationCreated: false,
    blockers: [
      "authenticated-custody-service-required",
      "durable-journal-and-provider-adapter-required",
      request.method === "cloudflare-mint"
        ? "mint-and-store-adapter-unqualified"
        : "protected-entry-handoff-unqualified",
      "provider-scope-and-expiry-observation-required",
      "runtime-consumer-validation-required",
      "separate-binding-clearance-required",
    ],
  };
}

/** Navigation is non-authorizing. The destination must separately authenticate the opener. */
export function secretIntakeNavigation(origin: string, requestId: string): string {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new DeliveryError(
      "secret_intake_origin_invalid",
      "Configure the exact secure intake origin.",
      503,
    );
  }
  if (
    url.protocol !== "https:" ||
    url.origin !== origin ||
    url.username ||
    url.password ||
    !/^sreq_[a-f0-9]{32}$/.test(requestId)
  )
    throw new DeliveryError(
      "secret_intake_origin_invalid",
      "Configure the exact secure intake origin and a non-authorizing request identifier.",
      503,
    );
  return `${origin}/intake/${requestId}`;
}
