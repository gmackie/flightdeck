/** Read-only import and ownership-transfer planning. Never executes imported commands. */
export class MigrationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "MigrationError";
    this.code = code;
  }
}

type JsonObject = Record<string, unknown>;
type Writer = "forgegraph" | "runway";
type Runtime = "cloudflare-workers" | "private-fleet" | "unsupported";
export type SecretReference = { name: string; reference: string };
export type ImportedTarget = {
  id: string;
  workspaceId: string;
  app: string;
  stage: string;
  name: string;
  platform: string;
  runtime: Runtime;
  physicalTarget: string | null;
  configurationDigest: string;
  currentWriter: "forgegraph";
  executionEnabled: false;
  blockers: string[];
  sourceDirectory: string;
  deployTool: "cf" | "wrangler" | null;
  secretRefs: SecretReference[];
};

const fail = (code: string, message: string): never => {
  throw new MigrationError(code, message);
};
const object = (value: unknown, path: string): JsonObject => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail("invalid_object", `${path} must be a JSON object.`);
  if (![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    return fail("invalid_object", `${path} must be a plain JSON object.`);
  return value as JsonObject;
};
const text = (value: unknown, path: string): string => {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 4096 ||
    Array.from(value).some((character) => character.charCodeAt(0) < 32)
  )
    return fail("invalid_text", `${path} must be a nonempty bounded string.`);
  return value;
};
const id = (value: unknown, path: string): string => {
  const result = text(value, path);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/u.test(result))
    return fail("invalid_identifier", `${path} must be a simple identifier.`);
  return result;
};
function fields(value: JsonObject, allowed: string[], path: string): void {
  for (const key of Object.keys(value)) {
    if (
      /^(?:secrets?|tokens?|password|credentials|apiKey|apiToken|clientSecret|privateKey|env|vars)$/iu.test(
        key,
      )
    )
      fail("raw_secret_forbidden", `${path}.${key} is not importable; use secretRefs.`);
    if (!allowed.includes(key))
      fail("unsupported_field", `${path}.${key} needs an explicit mapping.`);
  }
}
function url(value: unknown, path: string, originOnly = false): string {
  const raw = text(value, path);
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return fail("invalid_url", `${path} must be an HTTPS URL.`);
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (originOnly && parsed.pathname !== "/")
  )
    return fail("invalid_url", `${path} must use HTTPS without credentials, query or fragment.`);
  return originOnly ? parsed.origin : parsed.href;
}
function relativePath(value: unknown, path: string): string {
  const raw = text(value, path);
  if (raw === ".") return raw;
  if (
    raw.startsWith("/") ||
    /[\\:%~]/u.test(raw) ||
    raw.split("/").some((x) => !x || x === "." || x === "..")
  )
    return fail("invalid_path", `${path} must stay within the repository root.`);
  return raw;
}
function canonical(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const record = object(value, "configuration");
  const keys = Object.keys(record).sort();
  if (keys.some((key) => ["__proto__", "constructor", "prototype"].includes(key)))
    return fail("invalid_key", "Prototype-control keys are not supported.");
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
}
async function digest(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(value)));
  return `sha256:${Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, "0")).join("")}`;
}
function secretRefs(value: unknown, path: string): SecretReference[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 64)
    return fail("invalid_secret_refs", `${path} must be an array of references.`);
  const names = new Set<string>();
  return value
    .map((entry, index) => {
      const item = object(entry, `${path}[${index}]`);
      fields(item, ["name", "reference"], `${path}[${index}]`);
      const name = id(item.name, `${path}[${index}].name`);
      const reference = text(item.reference, `${path}[${index}].reference`);
      if (
        !/^secret:\/\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_./@-]+$/u.test(reference) ||
        reference.includes("..")
      )
        fail(
          "invalid_secret_refs",
          `${path}[${index}] must reference an existing secret authority.`,
        );
      if (names.has(name)) fail("duplicate_secret_ref", `${path} repeats ${name}.`);
      names.add(name);
      return { name, reference };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

/** Accepts an already-parsed configuration. YAML parsing and external reads belong to callers. */
export async function planForgeGraphImport(input: { workspaceId: string; configuration: unknown }) {
  const workspaceId = id(input.workspaceId, "workspaceId");
  const config = object(input.configuration, "configuration");
  fields(config, ["app", "server", "stages", "health"], "configuration");
  const app = id(config.app, "app");
  const sourceOrigin = config.server === undefined ? null : url(config.server, "server", true);
  if (config.health !== undefined) {
    const health = object(config.health, "health");
    fields(health, ["url", "interval", "timeout"], "health");
    if (health.url !== undefined) {
      const healthUrl = text(health.url, "health.url");
      if (healthUrl.startsWith("/")) {
        if (
          healthUrl.startsWith("//") ||
          /[\\?#%]/u.test(healthUrl) ||
          healthUrl.split("/").includes("..")
        )
          fail("invalid_url", "health.url must be an origin-relative health path.");
      } else url(healthUrl, "health.url");
    }
    for (const key of ["interval", "timeout"]) {
      const value = health[key];
      if (
        value !== undefined &&
        (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0 || value > 86_400)
      )
        fail(
          "invalid_health_interval",
          `health.${key} must be a bounded positive number of seconds.`,
        );
    }
  }
  if (!Array.isArray(config.stages) || !config.stages.length || config.stages.length > 32)
    return fail("invalid_stages", "Provide between one and 32 explicit stages.");
  const names = new Set<string>();
  const physical = new Set<string>();
  const targets: ImportedTarget[] = [];
  for (const [stageIndex, rawStage] of config.stages.entries()) {
    const stage = object(rawStage, `stages[${stageIndex}]`);
    fields(stage, ["name", "url", "node", "sortOrder", "targets"], "stage");
    const stageName = id(stage.name, "stage.name");
    if (names.has(stageName)) fail("duplicate_stage", `Stage ${stageName} occurs more than once.`);
    names.add(stageName);
    if (stage.url !== undefined) url(stage.url, "stage.url");
    if (stage.node !== undefined) id(stage.node, "stage.node");
    if (
      stage.sortOrder !== undefined &&
      (typeof stage.sortOrder !== "number" || !Number.isSafeInteger(stage.sortOrder))
    )
      fail("invalid_stage_order", "Stage sortOrder must be an integer.");
    if (!Array.isArray(stage.targets) || !stage.targets.length || stage.targets.length > 64)
      fail(
        "explicit_targets_required",
        `Stage ${stageName} requires explicit targets; app hints are not authority.`,
      );
    const targetNames = new Set<string>();
    for (const rawTarget of stage.targets as unknown[]) {
      const target = object(rawTarget, "target");
      fields(target, ["name", "platform", "nodeId", "config"], "target");
      const name = id(target.name, "target.name");
      if (targetNames.has(name))
        fail("duplicate_target", `Stage ${stageName} repeats target ${name}.`);
      targetNames.add(name);
      const platform = id(target.platform, "target.platform");
      const settings = object(target.config ?? {}, "target.config");
      fields(
        settings,
        [
          "workerName",
          "accountId",
          "routes",
          "appDir",
          "workingDir",
          "serviceName",
          "environment",
          "deployTool",
          "buildCommand",
          "deployCommand",
          "healthCheckUrl",
          "syncSecrets",
          "secretRefs",
        ],
        "target.config",
      );
      if (settings.environment !== undefined) id(settings.environment, "target.config.environment");
      if (target.nodeId !== undefined) id(target.nodeId, "target.nodeId");
      if (settings.routes !== undefined) {
        if (!Array.isArray(settings.routes) || settings.routes.length > 64)
          fail("invalid_routes", "Routes must be a bounded list of hostname/path patterns.");
        for (const route of settings.routes as unknown[]) {
          const pattern = text(route, "target.config.routes");
          if (
            !/^(?:\*\.)?[A-Za-z0-9.-]+(?::[0-9]+)?(?:\/[A-Za-z0-9_./*-]*)?$/u.test(pattern) ||
            pattern.includes("..")
          )
            fail(
              "invalid_routes",
              "Routes must be hostname/path patterns without credentials, queries or fragments.",
            );
        }
      }
      const sourceDirectory = relativePath(
        settings.appDir ?? settings.workingDir ?? ".",
        "target.config.appDir",
      );
      if (
        settings.appDir !== undefined &&
        settings.workingDir !== undefined &&
        settings.appDir !== settings.workingDir
      )
        fail(
          "ambiguous_directory",
          "Map appDir and workingDir to one repository-relative directory.",
        );
      for (const command of ["buildCommand", "deployCommand"])
        if (settings[command] !== undefined) text(settings[command], `target.config.${command}`);
      if (settings.healthCheckUrl !== undefined)
        url(settings.healthCheckUrl, "target.config.healthCheckUrl");
      if (settings.syncSecrets !== undefined && settings.syncSecrets !== false)
        fail(
          "secret_sync_requires_mapping",
          "Bulk secret sync cannot be imported; provide scoped secretRefs.",
        );
      const references = secretRefs(settings.secretRefs, "target.config.secretRefs");
      let runtime: Runtime = "unsupported";
      let physicalTarget: string | null = null;
      const blockers: string[] = [];
      let deployTool: "cf" | "wrangler" | null = null;
      if (platform === "cloudflare-workers") {
        runtime = "cloudflare-workers";
        if (
          settings.deployTool !== undefined &&
          settings.deployTool !== "cf" &&
          settings.deployTool !== "wrangler"
        )
          fail(
            "unsupported_deploy_tool",
            "Workers targets require an explicitly supported cf or wrangler tool.",
          );
        deployTool = (settings.deployTool as "cf" | "wrangler" | undefined) ?? null;
        const workerName =
          settings.workerName === undefined ? null : id(settings.workerName, "workerName");
        const accountId =
          settings.accountId === undefined ? null : text(settings.accountId, "accountId");
        if (accountId && !/^[a-f0-9]{32}$/u.test(accountId))
          fail("invalid_account", "accountId must be the exact Cloudflare account ID.");
        if (accountId && workerName)
          physicalTarget = `cloudflare:${accountId}:worker:${workerName}`;
        else blockers.push("Resolve the exact account and deployed Worker name.");
      } else if (["private-fleet", "forgegraph-node", "hetzner-systemd"].includes(platform)) {
        runtime = "private-fleet";
        const nodeId = target.nodeId === undefined ? null : id(target.nodeId, "nodeId");
        const serviceName =
          settings.serviceName === undefined ? null : id(settings.serviceName, "serviceName");
        if (nodeId && serviceName) physicalTarget = `fleet:${nodeId}:service:${serviceName}`;
        else blockers.push("Resolve the stable fleet node and service identity.");
      } else
        blockers.push(`Platform ${platform} requires a qualified adapter and explicit mapping.`);
      if (physicalTarget && physical.has(physicalTarget))
        fail("duplicate_physical_target", `${physicalTarget} is assigned to multiple targets.`);
      if (physicalTarget) physical.add(physicalTarget);
      targets.push({
        id: `${workspaceId}/${app}/${stageName}/${name}`,
        workspaceId,
        app,
        stage: stageName,
        name,
        platform,
        runtime,
        physicalTarget,
        configurationDigest: await digest({
          app,
          sourceOrigin,
          stage: {
            name: stageName,
            url: stage.url ?? null,
            node: stage.node ?? null,
            sortOrder: stage.sortOrder ?? null,
          },
          health: config.health ?? null,
          target,
        }),
        currentWriter: "forgegraph",
        executionEnabled: false,
        blockers,
        sourceDirectory,
        deployTool,
        secretRefs: references,
      });
    }
  }
  targets.sort((a, b) => a.id.localeCompare(b.id, "en"));
  return {
    schemaVersion: 1 as const,
    mode: "import-only" as const,
    readOnly: true as const,
    canExecute: false as const,
    app,
    workspaceId,
    sourceOrigin,
    configurationDigest: await digest(config),
    targets,
  };
}

export type TransferObservation = {
  targetId: string;
  physicalTarget: string;
  writer: Writer;
  liveRevision: string;
  configurationDigest: string;
  epoch: number;
  observedAt: number;
  activeOperations: number;
  unknownOutcomes: number;
};
export type TransferProofKind =
  | "shadow"
  | "preview"
  | "build"
  | "evidence"
  | "health"
  | "freeze"
  | "drain"
  | "revoke"
  | "accept"
  | "rollback-compatibility";
export type TransferProof = {
  kind: TransferProofKind;
  reference: string;
  subjectDigest: string;
  observedAt: number;
};
export type OwnershipTransferInput = {
  target: ImportedTarget;
  direction: "to-runway" | "restore-forgegraph";
  observation: TransferObservation;
  nextEpoch: number;
  proofs: TransferProof[];
};

/** Inputs are observations/proof references to resolve, not self-issued authorization. */
export async function planOwnershipTransfer(input: OwnershipTransferInput, now: number) {
  const { target, observation, direction, nextEpoch } = input;
  if (direction !== "to-runway" && direction !== "restore-forgegraph")
    fail("invalid_direction", "Choose an explicit ownership-transfer direction.");
  const from: Writer = direction === "to-runway" ? "forgegraph" : "runway";
  const to: Writer = direction === "to-runway" ? "runway" : "forgegraph";
  const blockers: string[] = [];
  const integers = [
    now,
    observation.observedAt,
    observation.epoch,
    observation.activeOperations,
    observation.unknownOutcomes,
    nextEpoch,
  ];
  if (integers.some((value) => !Number.isSafeInteger(value) || value < 0))
    fail(
      "invalid_observation",
      "Observation times, epochs and operation counts must be nonnegative safe integers.",
    );
  if (
    !/^sha256:[a-f0-9]{64}$/u.test(observation.configurationDigest) ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64}|sha256:[a-f0-9]{64})$/u.test(observation.liveRevision)
  )
    fail("invalid_observation", "Bind an exact live revision and configuration digest.");
  if (target.runtime === "unsupported" || target.blockers.length || !target.physicalTarget)
    blockers.push("Complete the target capability and physical-identity mapping.");
  if (observation.targetId !== target.id || observation.physicalTarget !== target.physicalTarget)
    blockers.push("The observation belongs to a different physical target.");
  if (observation.configurationDigest !== target.configurationDigest)
    blockers.push("Configuration changed; import and review the current configuration.");
  if (observation.writer !== from)
    blockers.push("The current writer does not match this transfer direction.");
  if (now < observation.observedAt || now - observation.observedAt > 60_000)
    blockers.push("Refresh the live observation; it is stale or from the future.");
  if (observation.activeOperations !== 0)
    blockers.push("Drain all active operations before transferring ownership.");
  if (observation.unknownOutcomes !== 0)
    blockers.push("Reconcile every unknown outcome before transferring ownership.");
  if (nextEpoch !== observation.epoch + 1)
    blockers.push("The new fencing epoch must advance the observed epoch by exactly one.");
  const subject = {
    schemaVersion: 1,
    operation: "ownership-transfer",
    targetId: target.id,
    physicalTarget: target.physicalTarget,
    from,
    to,
    liveRevision: observation.liveRevision,
    configurationDigest: observation.configurationDigest,
    previousEpoch: observation.epoch,
    nextEpoch,
  };
  const subjectDigest = await digest(subject);
  const required: TransferProofKind[] =
    direction === "to-runway"
      ? [
          "shadow",
          "preview",
          "build",
          "evidence",
          "health",
          "rollback-compatibility",
          "freeze",
          "drain",
          "revoke",
          "accept",
        ]
      : ["rollback-compatibility", "freeze", "drain", "revoke", "accept"];
  const seen = new Set<string>();
  for (const proof of input.proofs) {
    if (seen.has(proof.kind))
      fail("duplicate_proof", `Only one current ${proof.kind} proof may be supplied.`);
    seen.add(proof.kind);
    if (!required.includes(proof.kind))
      fail("unsupported_proof", `Proof ${proof.kind} does not apply to this transfer.`);
    const reference = text(proof.reference, "proof.reference");
    if (!/^(?:urn:[A-Za-z0-9][A-Za-z0-9:._/-]*|[A-Za-z0-9][A-Za-z0-9_.-]{0,127})$/u.test(reference))
      fail(
        "invalid_proof_reference",
        "Use an opaque receipt ID or URN; never an arbitrary proof URL.",
      );
    if (!Number.isSafeInteger(proof.observedAt) || proof.observedAt < 0)
      fail("invalid_proof", "Proof observation time must be a nonnegative safe integer.");
    if (
      proof.subjectDigest !== subjectDigest ||
      proof.observedAt > now ||
      now - proof.observedAt > 300_000
    )
      blockers.push(`Resolve a fresh ${proof.kind} proof bound to these exact transfer inputs.`);
  }
  for (const kind of required)
    if (!seen.has(kind)) blockers.push(`Resolve the ${kind} proof for this transfer.`);
  const recovery = input.proofs.find((proof) => proof.kind === "rollback-compatibility");
  const freeze = input.proofs.find((proof) => proof.kind === "freeze");
  if (recovery && freeze && recovery.observedAt >= freeze.observedAt)
    blockers.push(
      "The rollback-compatibility rehearsal must be observed before freezing the current writer.",
    );
  const handshake = ["freeze", "drain", "revoke", "accept"];
  for (let index = 1; index < handshake.length; index++) {
    const before = input.proofs.find((proof) => proof.kind === handshake[index - 1]);
    const after = input.proofs.find((proof) => proof.kind === handshake[index]);
    if (before && after && before.observedAt > after.observedAt)
      blockers.push("Ownership proofs must follow freeze, drain, revoke, then acceptance order.");
  }
  return {
    schemaVersion: 1 as const,
    readOnly: true as const,
    canExecute: false as const,
    reviewReady: blockers.length === 0,
    currentWriter: observation.writer,
    proposedWriter: to,
    subject,
    subjectDigest,
    blockers,
    requiredProofs: required,
    steps: [
      "Resolve and verify all proof references with their authoritative producers.",
      "Verify rollback compatibility and the recovery rehearsal for these exact transfer inputs.",
      `Freeze ${from} automation for this physical target.`,
      "Drain active operations and reconcile unknown outcomes; read back the live revision and epoch.",
      `Revoke ${from} write authority and retain a durable handoff receipt.`,
      `Compare-and-set the target from epoch ${observation.epoch} to ${nextEpoch} under sole ${to} ownership.`,
      `Enable ${to} only after the old writer is fenced and the new owner acknowledges the exact handoff.`,
      "Observe the transferred target and retain read-only history; application rollback is a separate operation.",
    ],
  };
}
