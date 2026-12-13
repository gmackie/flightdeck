// Inputs come from the independent installation review. No caller or secret values.
import { digest } from "@flightdeckhq/delivery";
import { registeredTargets } from "../src/executor-admission.ts";

function check(condition) {
  if (!condition) throw new Error("Invalid production delivery registration");
}
function exact(obj, keys) {
  check(
    obj &&
      typeof obj === "object" &&
      Object.keys(obj).length === keys.length &&
      keys.every((key) => Object.hasOwn(obj, key)),
  );
}

export function servicePins(raw, reserved) {
  try {
    const pins = JSON.parse(raw);
    exact(pins, ["verify", "approval", "executor", "releaseProfile"]);
    check(typeof pins.releaseProfile === "string" && /^[a-f0-9]{64}$/.test(pins.releaseProfile));
    const names = new Set(reserved);
    for (const key of ["verify", "approval", "executor"]) {
      const pin = pins[key];
      exact(pin, ["service", "versionId", "bindingsDigest"]);
      check(
        typeof pin.service === "string" &&
          /^[a-z][a-z0-9-]{1,61}[a-z0-9]$/.test(pin.service) &&
          !/(^|-)(staging|stg|stage|dev|development|preview|beta|test|unconfigured|legacy|console)(-|$)/.test(
            pin.service,
          ) &&
          !names.has(pin.service) &&
          typeof pin.versionId === "string" &&
          /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(pin.versionId) &&
          typeof pin.bindingsDigest === "string" &&
          /^sha256:[0-9a-f]{64}$/.test(pin.bindingsDigest),
      );
      names.add(pin.service);
    }
    return pins;
  } catch {
    throw new Error("Missing or invalid protected service pins");
  }
}

function bindings(rows) {
  check(
    Array.isArray(rows) &&
      rows.length > 0 &&
      rows.every((b) => typeof b.name === "string") &&
      new Set(rows.map((b) => b.name)).size === rows.length,
  );
  return (name, type = "plain_text") => {
    const found = rows.find((b) => b.name === name);
    check(found?.type === type);
    if (type !== "plain_text") return found;
    check(typeof found.text === "string" && found.text.trim().length);
    return found.text;
  };
}

export async function connectServices(prod, pins, pdp, workspaceId, read) {
  try {
    const policy = bindings(pdp);
    check(
      policy("PRODUCTION_WORKSPACE_ID") === workspaceId &&
        policy("PRODUCTION_APP_CLIENT_ID") === prod.vars.NATHAN_CLIENT_ID &&
        policy("PRODUCTION_RELEASE_ROLE") !== policy("PRODUCTION_READER_ROLE") &&
        policy("PRODUCTION_RELEASE_PROFILE_SHA256") === pins.releaseProfile,
    );
    const inspect = async (key) => {
      const rows = await read(pins[key]);
      check((await digest(rows)) === pins[key].bindingsDigest);
      return bindings(rows);
    };
    const verify = await inspect("verify");
    const workspaces = JSON.parse(verify("VERIFY_WORKSPACES"));
    check(verify("VERIFY_STAGE") === "production" && Array.isArray(workspaces));
    const matches = workspaces.filter((w) => w.workspaceId === workspaceId);
    check(matches.length === 1 && Array.isArray(matches[0].targets));
    const targets = matches[0].targets;
    verify("VERIFY_DB", "d1");
    for (const key of ["NATHAN", "NATHAN_PDP"]) {
      const verifier = verify(key, "service");
      check(
        verifier.service === "nathan-prod-auth" &&
          verifier.entrypoint === "NathanVerifier" &&
          verifier.environment === "production",
      );
    }
    check(verify("GATEKEEPER", "service").environment === "production");
    const approval = await inspect("approval");
    check(
      approval("RUNWAY_NATHAN_ISSUER") === prod.vars.NATHAN_ISSUER &&
        JSON.parse(approval("RUNWAY_WORKSPACE_IDS")).some((id) => id === workspaceId),
    );
    check(approval("RUNWAY_AUTHORITY", "service").environment === "production");
    approval("RUNWAY_CLEARANCES", "durable_object_namespace");
    for (const key of ["RUNWAY_AUTHORITY_SECRET", "RUNWAY_BRIDGE_SECRET"])
      approval(key, "secret_text");
    const executor = await inspect("executor");
    executor("JOURNAL", "durable_object_namespace");
    executor("OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN", "secret_text");
    const bridge = executor("OPEN_APPROVAL_CLEARANCE", "service");
    check(
      bridge.service === pins.approval.service &&
        bridge.entrypoint === "RunwayClearanceBridge" &&
        bridge.environment === "production",
    );
    const registry = await registeredTargets(executor("DEPLOY_TARGETS"));
    check(registry.size === 4);
    const rows = [...registry.values()];
    const policies = [];
    const adapters = new Map();
    const providers = new Set();
    for (const product of ["atlas", "runway"]) {
      const legs = [];
      for (const stage of ["staging", "production"]) {
        const target = rows.find((r) => r.targetId === "worker:" + product + ":" + stage);
        check(
          target?.plan.workspaceId === workspaceId &&
            target.plan.id === product + "-launch" &&
            target.reader.issuer === prod.vars.NATHAN_ISSUER,
        );
        const binding = executor((product + "_" + stage + "_PROVIDER").toUpperCase(), "service");
        check(
          binding.service &&
            !providers.has(binding.service) &&
            binding.environment === "production" &&
            !binding.entrypoint,
        );
        providers.add(binding.service);
        const leg = target.plan.legs.find((l) => l.id === target.legId);
        check(
          targets.filter(
            (t) =>
              t.planId === target.plan.id &&
              t.repositoryId === target.repositoryId &&
              t.environmentId === leg.environmentId &&
              t.policyRevision === leg.clearance.policyRevision,
          ).length === 1,
        );
        legs.push({ leg, target });
        const { id, revision } = leg.adapter;
        adapters.set(JSON.stringify([id, revision]), { id, revision, kinds: ["deploy"] });
        policies.push({
          workspaceId,
          planId: target.plan.id,
          planRevision: target.plan.revision,
          legId: leg.id,
          policy: target.policy,
        });
      }
      const [a, b] = legs;
      check(
        a.target.plan.revision === b.target.plan.revision &&
          a.target.systemId === b.target.systemId &&
          a.target.repositoryId === b.target.repositoryId &&
          a.target.configurationDigest === b.target.configurationDigest &&
          a.target.buildRecipeDigest === b.target.buildRecipeDigest &&
          b.leg.dependsOn.includes(a.leg.id) &&
          b.leg.clearance.mode === "manual" &&
          b.leg.clearance.requiredApprovals >= 1,
      );
    }
    prod.services.push(
      { binding: "VERIFY", service: pins.verify.service, entrypoint: "RunwayVerdicts" },
      {
        binding: "OPEN_APPROVAL_CLEARANCE",
        service: pins.approval.service,
        entrypoint: "RunwayClearanceBridge",
      },
      { binding: "EXECUTOR", service: pins.executor.service },
    );
    Object.assign(prod.vars, {
      VERIFY_ORIGIN: "https://verify.gmac.io",
      RUNWAY_CLEARANCE_POLICIES: JSON.stringify(policies),
      EXECUTOR_ADAPTERS: JSON.stringify([...adapters.values()]),
    });
  } catch {
    throw new Error("Private delivery service verification failed");
  }
}
