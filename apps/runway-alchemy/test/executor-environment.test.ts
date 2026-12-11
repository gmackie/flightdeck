import assert from "node:assert/strict";
import test from "node:test";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { executorEnvironmentBoundary } from "../src/executor-environment.ts";

test("executor account guard rejects profile fallback and wrong accounts before resource/state initialization", async () => {
  const environments: Record<string, string>[] = [
    {},
    { CI: "true" },
    { CI: "true", CLOUDFLARE_ACCOUNT_ID: "b".repeat(32) },
  ];
  for (const environment of environments) {
    let providerStarted = false;
    const layer = Layer.effectDiscard(
      Effect.sync(() => {
        providerStarted = true;
      }),
    ).pipe(Layer.provide(executorEnvironmentBoundary("a".repeat(32), async () => {})));
    await assert.rejects(
      Effect.runPromise(
        Layer.build(layer).pipe(
          Effect.scoped,
          Effect.provideService(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromEnv({ env: environment }),
          ),
        ),
      ),
    );
    assert.equal(providerStarted, false);
  }
});

test("executor account guard verifies artifact snapshot before accepting the exact account", async () => {
  const order: string[] = [];
  const layer = Layer.effectDiscard(
    Effect.sync(() => {
      order.push("provider");
    }),
  ).pipe(
    Layer.provide(
      executorEnvironmentBoundary("a".repeat(32), async () => {
        order.push("artifacts");
      }),
    ),
  );
  await Effect.runPromise(
    Layer.build(layer).pipe(
      Effect.scoped,
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromEnv({ env: { CI: "true", CLOUDFLARE_ACCOUNT_ID: "a".repeat(32) } }),
      ),
    ),
  );
  assert.deepEqual(order, ["artifacts", "provider"]);
});
