import type { SecretIntakeInput, SecretIntakePolicy } from "../../src/secret-intake.ts";
import { environmentFixture } from "./flight-manifest.ts";

export function intakeInput(): SecretIntakeInput {
  return {
    systemId: "payments",
    environmentId: "staging",
    requirementId: "payments-token",
    consumerId: "api-unit",
    method: "cloudflare-mint",
    accessTtlSeconds: 3600,
  };
}
export function intakePolicy(): SecretIntakePolicy {
  const environment = environmentFixture();
  return {
    schema: "runway.secret-intake-policy/v1",
    id: "payments-staging-intake",
    revision: "r2",
    workspaceId: environment.workspaceId,
    systemId: environment.systemId,
    environmentId: environment.id,
    environmentRevision: environment.revision,
    ownershipEpoch: environment.ownershipEpoch,
    requirementId: "payments-token",
    consumers: [{ id: "api-unit", kind: "worker" }],
    methods: ["cloudflare-mint", "protected-entry"],
    maxAccessTtlSeconds: 86400,
    intakeTtlSeconds: 300,
    credentialKind: "cloudflare-account-token",
    permissionTemplate: {
      id: "synthetic-account-read",
      revision: "r1",
      permissionIds: ["synthetic-read"],
      resourceIds: [`com.cloudflare.api.account.${environment.accountId}`],
    },
  };
}
