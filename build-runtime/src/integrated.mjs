import { createArtifactRegistry } from "../adapters/artifact/registry.mjs";
import {
  createNativeSourceClient,
  createR2SnapshotStore,
  createRecipeCatalog,
  createRetainedSourceProvider,
  createSourceAdapter,
} from "../adapters/source/index.mjs";
import { RunnerInstanceDO as ContainerRunner, createRunnerAdapter } from "../runner/container.mjs";
import { RunnerCapacityDO, withCapacityBudget } from "./admission.mjs";
import { DomainError } from "./core.mjs";
import runtime, {
  BuildIndexDO,
  FlightdeckExecutor as Executor,
  BuildDO as Orchestrator,
  RunnerDO,
} from "./index.js";

export { BuildIndexDO, RunnerCapacityDO, RunnerDO };

const environments = new WeakMap();
function configuredJson(value, fallback, name, max = 128 * 1024) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || value.length > max)
    throw new DomainError("NOT_CONFIGURED", `${name} is invalid`, 503);
  try {
    return JSON.parse(value);
  } catch {
    throw new DomainError("NOT_CONFIGURED", `${name} is invalid JSON`, 503);
  }
}

// These adapters are constructed inside the authenticated coordinator and DOs.
// There is no public route to staging, Source export administration, or runner
// submit/cancel. The build guest receives neither these bindings nor credentials.
export function composeEnvironment(raw) {
  if (environments.has(raw)) return environments.get(raw);
  const env = { ...raw };
  const snapshots = createR2SnapshotStore({ bucket: env.BUILD_OBJECTS });
  const recipes = createRecipeCatalog({
    recipes: configuredJson(env.BUILD_RECIPES, [], "BUILD_RECIPES"),
    operationBindings: configuredJson(env.BUILD_OPERATION_BINDINGS, [], "BUILD_OPERATION_BINDINGS"),
    executorAdapters: configuredJson(env.EXECUTOR_ADAPTERS, [], "EXECUTOR_ADAPTERS"),
  });
  // Attach a rejection handler now; the adapter still observes and reports it.
  recipes.catch(() => {});
  let source, sourceAuthority;
  if (env.SOURCE_ACCESS_MODE === "native-machine") {
    sourceAuthority = env.SOURCE_AUTHORITY || "source";
    source = createNativeSourceClient({
      origin: env.SOURCE_ORIGIN,
      accessToken: env.SOURCE_MACHINE_TOKEN,
      ...(env.NATIVE_SOURCE?.fetch ? { fetch: (request) => env.NATIVE_SOURCE.fetch(request) } : {}),
    });
  } else if (env.SOURCE_ACCESS_MODE === "retained-export") {
    sourceAuthority = "deployment-retained-source";
    source = createRetainedSourceProvider({
      workspaceId: env.WORKSPACE_ID,
      authority: sourceAuthority,
      snapshots,
      grants: configuredJson(env.SOURCE_EXPORT_GRANTS, [], "SOURCE_EXPORT_GRANTS"),
    });
  } else
    throw new DomainError(
      "SOURCE_ACCESS_UNCONFIGURED",
      "Explicit Source access mode is required",
      503,
    );
  env.SOURCE_ADAPTER = createSourceAdapter({
    workspaceId: env.WORKSPACE_ID,
    sourceAuthority,
    source,
    recipes,
    snapshots,
    authorizeRequest: async () => true,
  });
  env.ARTIFACT_ADAPTER = createArtifactRegistry({
    workspaceId: env.WORKSPACE_ID,
    bucket: env.BUILD_OBJECTS,
  });
  env.RUNNER_ADAPTER = withCapacityBudget(createRunnerAdapter(env), env);
  environments.set(raw, env);
  return env;
}

export class BuildDO extends Orchestrator {
  constructor(ctx, env) {
    super(ctx, composeEnvironment(env));
  }
}
export class RunnerInstanceDO extends ContainerRunner {
  constructor(ctx, env) {
    super(ctx, composeEnvironment(env));
  }
}
export class FlightdeckExecutor extends Executor {
  constructor(ctx, env) {
    super(ctx, composeEnvironment(env));
  }
}
export default {
  async fetch(request, raw) {
    try {
      return await runtime.fetch(request, composeEnvironment(raw));
    } catch (error) {
      return Response.json(
        {
          error: {
            code: error.code || "RUNTIME_UNCONFIGURED",
            message: "Build execution configuration is unavailable.",
          },
        },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }
  },
};
