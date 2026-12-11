import * as Cloudflare from "@alchemy.run/cloudflare";
import type { WorkerBindingResource } from "@alchemy.run/cloudflare/Workers/WorkerBinding";
import * as Alchemy from "alchemy";
import * as Alchemist from "alchemy/Alchemist";
import * as Secrets from "alchemy/Secrets";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  describeDeployment,
  type PreparedDeployment,
  verifyPreparedDeployment,
} from "./deployment.ts";
import { requireAdapter as check } from "./errors.ts";
import { executorEnvironmentBoundary } from "./executor-environment.ts";

/** Upstream published peers do not currently form a qualified single-Effect runtime. No overrides hide it. */
export const PROVIDER_QUALIFICATION = Object.freeze({
  qualified: false,
  alchemyVersion: "2.0.0-beta.88",
  effectVersion: "4.2.1",
  blockers: Object.freeze([
    "distilled-rc23-requires-effect-4.1.7-but-alchemy-beta88-requires-effect-4.2",
    "cloudflare-upload-and-lifecycle-conformance-not-run",
    "workflow-inflight-version-semantics-unqualified",
  ]),
});

/** Pure construction: creates declarations, never evaluates the stack or contacts an account. */
export function createAlchemyStack(handle: PreparedDeployment) {
  const { spec } = describeDeployment(handle);
  const boundary = executorEnvironmentBoundary(spec.accountId, () =>
    verifyPreparedDeployment(handle),
  );
  return Alchemy.Stack(
    spec.stack,
    {
      providers: Cloudflare.providers().pipe(Layer.provide(boundary)),
      state: Cloudflare.state({ accountId: spec.accountId }).pipe(Layer.provide(boundary)),
      // Only the trusted executor's shell can supply deploy-plane credentials.
      // In CI, pinned Alchemy auth has no stored-profile fallback. A customer
      // artifact/.env file cannot redirect the account or provide credentials.
      secrets: [Secrets.ProcessEnv()],
    },
    Effect.gen(function* () {
      const workers = new Map<string, Cloudflare.Workers.Worker>();
      for (const unit of spec.workers) {
        const worker = yield* Alchemy.push(
          unit.unitId,
          Effect.gen(function* () {
            const images = new Map(
              unit.images.map((image) => [
                image.alias,
                Cloudflare.Container(image.alias, {
                  schedulingPolicy: "durable_object",
                  image: image.image,
                }),
              ]),
            );
            const env: Record<string, WorkerBindingResource> = {};
            for (const binding of unit.bindings) {
              switch (binding.kind) {
                case "durable-object":
                  env[binding.name] = Cloudflare.DurableObject(binding.logicalId, {
                    className: binding.className,
                    storage: "sqlite",
                    containers: binding.imageAliases.map((alias) => images.get(alias)!),
                  });
                  break;
                case "workflow":
                  env[binding.name] = Cloudflare.Workflow(binding.logicalId, {
                    className: binding.className,
                    workflowName: binding.workflowName,
                  });
                  break;
                case "secret":
                  env[binding.name] = Cloudflare.SecretsStore.Secret.lookup({
                    storeId: binding.storeId,
                    name: binding.secretName,
                  });
                  break;
                case "r2":
                  env[binding.name] = Cloudflare.R2.Bucket.lookup({ name: binding.resourceId });
                  break;
                case "d1":
                  env[binding.name] = Cloudflare.D1.Database.lookup({
                    databaseId: binding.resourceId,
                  });
                  break;
                case "kv":
                  env[binding.name] = Cloudflare.KV.Namespace.lookup({
                    namespaceId: binding.resourceId,
                  });
                  break;
                case "queue":
                  env[binding.name] = Cloudflare.Queues.Queue.lookup({
                    queueId: binding.resourceId,
                  });
                  break;
                case "service":
                  env[binding.name] =
                    binding.managedUnitId === null
                      ? Cloudflare.Worker.lookup({ name: binding.resourceId })
                      : workers.get(binding.managedUnitId)!;
                  break;
              }
            }
            return yield* Cloudflare.Worker(unit.logicalId, {
              name: unit.workerName,
              main: unit.main,
              bundle: false,
              rules: unit.rules,
              compatibility: { date: unit.compatibilityDate, flags: unit.compatibilityFlags },
              env,
              workersDev: false,
              version: {
                tag: spec.manifestDigest.slice("sha256:".length),
                message: `Runway ${spec.planDigest}`,
              },
            });
          }),
        );
        workers.set(unit.unitId, worker);
      }
      return { manifestDigest: spec.manifestDigest, legPlanDigest: spec.planDigest };
    }),
  );
}

export type ProviderPlanPreview = {
  manifestDigest: string;
  legPlanDigest: string;
  resources: { fqn: string; action: string }[];
  dispatchEnabled: false;
};

/**
 * Future credentialed qualification seam. Currently fails before Alchemy/account I/O.
 * It returns only a summary, never a live plan/context that a caller could apply.
 * A provider plan is not clearance. This package has no apply/export/deploy operation.
 */
export async function planWithAlchemy(
  handle: PreparedDeployment,
  profile: string,
): Promise<ProviderPlanPreview> {
  await verifyPreparedDeployment(handle);
  check(
    PROVIDER_QUALIFICATION.qualified,
    "provider_unqualified",
    "Provider planning is disabled until published dependency and live Cloudflare conformance blockers are resolved.",
  );
  check(
    process.env.CI === "true",
    "ci_mode_required",
    "Credentialed planning requires CI=true so a missing remote state store fails rather than bootstrapping.",
  );
  check(
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(profile),
    "invalid_profile",
    "Use an explicit trusted executor profile.",
  );
  const { spec } = describeDeployment(handle);
  const stack = createAlchemyStack(handle);
  return Effect.runPromise(
    Effect.gen(function* () {
      const plan = yield* Alchemist.plan({
        stack,
        operation: "deploy",
        stage: spec.stage,
        profile,
        adopt: false,
        updateStateStore: false,
      });
      return {
        manifestDigest: spec.manifestDigest,
        legPlanDigest: spec.planDigest,
        resources: plan.resources.map((resource) => ({
          fqn: resource.fqn,
          action: resource.action,
        })),
        dispatchEnabled: false as const,
      };
    }).pipe(Effect.provide(Alchemist.layer()), Effect.scoped),
  );
}
