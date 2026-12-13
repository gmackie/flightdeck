import {
  canonical,
  digest,
  executorId,
  identifier,
  objectRef,
  sha256,
  validateDraft,
  validateSpec,
} from "../../src/core.mjs";
import { assertSource, exactSource, plain, sourceText } from "./snapshot.mjs";

const RECIPE_FIELDS = [
  "schemaVersion",
  "id",
  "workspaceId",
  "repositoryId",
  "profileId",
  "command",
  "bazelVersion",
  "bazelBinaryDigest",
  "toolchainImageDigest",
  "allowedTargets",
  "plugins",
  "options",
  "limits",
  "configuration",
];

// These records are supplied by deployment composition, never accepted in a
// planning request. Hashes are calculated here, not trusted from the browser.
export async function createRecipeCatalog({
  recipes = [],
  operationBindings = [],
  executorAdapters = [],
} = {}) {
  assertSource(
    Array.isArray(recipes) &&
      recipes.length <= 64 &&
      Array.isArray(operationBindings) &&
      operationBindings.length <= 256,
    "RECIPE_CONFIGURATION",
    "Recipe registry exceeds its bounded deployment configuration.",
    503,
  );
  const rows = [];
  const ids = new Set();
  for (const input of recipes) {
    const recipe = JSON.parse(canonical(input));
    exactSource(recipe, RECIPE_FIELDS, "immutable recipe");
    assertSource(
      recipe.schemaVersion === 1,
      "RECIPE_CONFIGURATION",
      "Unsupported recipe version.",
      503,
    );
    for (const field of ["id", "workspaceId", "repositoryId"])
      identifier(recipe[field], `recipe.${field}`);
    digest(recipe.bazelBinaryDigest, "recipe.bazelBinaryDigest");
    plain(recipe.configuration, "recipe configuration");
    sourceText(canonical(recipe.configuration), "recipe configuration", 16384);
    assertSource(
      !ids.has(recipe.id),
      "RECIPE_CONFIGURATION",
      "Duplicate immutable recipe ID.",
      503,
    );
    ids.add(recipe.id);
    const configurationDigest = await sha256(recipe.configuration),
      recipeDigest = await sha256(recipe);
    const template = {
      schemaVersion: 1,
      source: {
        repositoryId: recipe.repositoryId,
        revision: "0".repeat(40),
        treeOid: "0".repeat(40),
        manifestDigest: `sha256:${"0".repeat(64)}`,
        complete: true,
        fileCount: 1,
        totalBytes: 1,
      },
      command: recipe.command,
      targets: recipe.allowedTargets,
      profileId: recipe.profileId,
      bazelVersion: recipe.bazelVersion,
      toolchainImageDigest: recipe.toolchainImageDigest,
      recipeDigest,
      configurationDigest,
      plugins: recipe.plugins,
      options: recipe.options,
      limits: recipe.limits,
    };
    validateSpec(template);
    assertSource(
      ["bep", "artifact-manifest"].every((id) => recipe.plugins.some((plugin) => plugin.id === id)),
      "RECIPE_CONFIGURATION",
      "Recipes require BEP and artifact-manifest collectors.",
      503,
    );
    rows.push({ recipe, recipeDigest, configurationDigest, template });
  }
  const bindings = operationBindings.map((input) => {
    const binding = JSON.parse(canonical(input));
    exactSource(
      binding,
      ["specification", "repositoryId", "recipeDigest", "targets"],
      "operation recipe binding",
    );
    identifier(binding.repositoryId, "binding.repositoryId");
    digest(binding.recipeDigest, "binding.recipeDigest");
    const row = rows.find((item) => item.recipeDigest === binding.recipeDigest);
    assertSource(
      row && row.recipe.repositoryId === binding.repositoryId,
      "RECIPE_CONFIGURATION",
      "An operation binding must name a configured exact recipe and repository.",
      503,
    );
    objectRef(binding.specification, row.recipe.workspaceId, "binding.specification");
    assertSource(
      !["main", "master", "latest", "HEAD"].includes(binding.specification.revision),
      "RECIPE_CONFIGURATION",
      "Operation specification revisions must be immutable.",
      503,
    );
    validateDraft({
      source: { repositoryId: binding.repositoryId, revision: "0".repeat(40) },
      profileId: row.recipe.profileId,
      targets: binding.targets,
      plugins: row.recipe.plugins,
    });
    assertSource(
      binding.targets.every((target) => row.recipe.allowedTargets.includes(target)),
      "RECIPE_CONFIGURATION",
      "Operation targets are not authorized by their recipe.",
      503,
    );
    return binding;
  });
  assertSource(
    new Set(bindings.map((binding) => canonical(binding.specification))).size === bindings.length,
    "RECIPE_CONFIGURATION",
    "An immutable specification must select exactly one recipe binding.",
    503,
  );
  const adapters = JSON.parse(canonical(executorAdapters));
  assertSource(
    Array.isArray(adapters) && adapters.length <= 32,
    "RECIPE_CONFIGURATION",
    "Invalid executor registry.",
    503,
  );
  for (const adapter of adapters) {
    exactSource(adapter, ["id", "revision", "kinds"], "executor adapter registry entry");
    executorId(adapter.id, "executor adapter ID");
    sourceText(adapter.revision, "executor deployment revision", 256);
    assertSource(
      !["main", "master", "latest", "HEAD"].includes(adapter.revision) &&
        canonical(adapter.kinds) === '["build"]',
      "RECIPE_CONFIGURATION",
      "Executor registry entries must pin immutable build-only deployments.",
      503,
    );
  }
  assertSource(
    new Set(adapters.map((adapter) => `${adapter.id}\0${adapter.revision}`)).size ===
      adapters.length,
    "RECIPE_CONFIGURATION",
    "Duplicate executor deployment identity.",
    503,
  );

  function select(workspaceId, draft) {
    validateDraft(draft);
    const plugins = draft.plugins.map((plugin) =>
      typeof plugin === "string" ? { id: plugin, version: "1" } : plugin,
    );
    const matches = rows.filter(
      (row) =>
        row.recipe.workspaceId === workspaceId &&
        row.recipe.repositoryId === draft.source.repositoryId &&
        row.recipe.profileId === draft.profileId &&
        canonical(row.recipe.plugins) === canonical(plugins) &&
        draft.targets.every((target) => row.recipe.allowedTargets.includes(target)),
    );
    assertSource(
      matches.length === 1,
      matches.length ? "RECIPE_AMBIGUOUS" : "RECIPE_UNAVAILABLE",
      matches.length
        ? "Multiple recipes match; pin one deployment catalog entry."
        : "No deployment-owned immutable recipe authorizes this request.",
      503,
    );
    return matches[0];
  }
  return Object.freeze({
    assertRepository({ workspaceId, repositoryId }) {
      assertSource(
        rows.some(
          (row) =>
            row.recipe.workspaceId === workspaceId && row.recipe.repositoryId === repositoryId,
        ),
        "SOURCE_REPOSITORY_NOT_AUTHORIZED",
        "This deployment has no recipe authorizing the requested repository.",
        403,
      );
    },
    resolve({ workspaceId, requestedSpec, source }) {
      const row = select(workspaceId, requestedSpec);
      const spec = JSON.parse(
        canonical({ ...row.template, source, targets: requestedSpec.targets }),
      );
      validateSpec(spec);
      return spec;
    },
    assertAllowed({ workspaceId, requestedSpec }) {
      select(workspaceId, requestedSpec);
    },
    read({ workspaceId, recipeDigest }) {
      const row = rows.find(
        (item) => item.recipeDigest === recipeDigest && item.recipe.workspaceId === workspaceId,
      );
      assertSource(
        row,
        "RECIPE_UNAVAILABLE",
        "Immutable recipe is unavailable in this workspace.",
        404,
      );
      return JSON.parse(
        canonical({
          recipe: row.recipe,
          recipeDigest: row.recipeDigest,
          configurationDigest: row.configurationDigest,
        }),
      );
    },
    operation({ workspaceId, specification, repositoryId }) {
      objectRef(specification, workspaceId);
      const binding = bindings.find(
        (item) =>
          canonical(item.specification) === canonical(specification) &&
          item.repositoryId === repositoryId,
      );
      assertSource(
        binding,
        "OPERATION_RECIPE_UNCONFIGURED",
        "No exact immutable specification-to-recipe binding is configured.",
        503,
      );
      const row = rows.find(
        (item) =>
          item.recipeDigest === binding.recipeDigest && item.recipe.workspaceId === workspaceId,
      );
      assertSource(row, "OPERATION_RECIPE_UNCONFIGURED", "Operation recipe is unavailable.", 503);
      return JSON.parse(
        canonical({
          targets: binding.targets,
          profileId: row.recipe.profileId,
          plugins: row.recipe.plugins,
          configurationDigest: row.configurationDigest,
        }),
      );
    },
    executorAdapters() {
      return JSON.parse(canonical(adapters));
    },
  });
}
