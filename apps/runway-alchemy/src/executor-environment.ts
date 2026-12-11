import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { requireAdapter as check } from "./errors.ts";

/** Runs before BOTH resource-provider and state layers, using the same configuration they receive. */
export const executorEnvironmentBoundary = (
  accountId: string,
  verifyArtifacts: () => Promise<void>,
) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      yield* Effect.promise(verifyArtifacts);
      const ci = yield* Config.String("CI").pipe(Config.withDefault(""));
      const configuredAccount = yield* Config.String("CLOUDFLARE_ACCOUNT_ID").pipe(
        Config.withDefault(""),
      );
      check(
        ci === "true",
        "ci_mode_required",
        "Credentialed planning requires CI=true; profile fallback and implicit state bootstrap are not accepted.",
      );
      check(
        configuredAccount === accountId,
        "executor_account_mismatch",
        "The executor Cloudflare account must exactly match the approved environment before provider or state access.",
      );
    }),
  ).pipe(Layer.orDie);
