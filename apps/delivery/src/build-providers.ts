/** Standalone candidate-build adapters. No route in this module activates a deployment. */
export type BuildProfile = "worker" | "bazel" | "native";
export type SourceAuthority = "source" | "github" | "gitlab" | "artifacts" | "origin";
export type BuildProviderKind = "cloudflare-builds" | "private-fleet";
export interface BuildSource {
  authority: SourceAuthority;
  repositoryId: string;
  revision: string;
  treeDigest: string;
}
export interface BuildRequest {
  providerId: string;
  workspaceId: string;
  projectId: string;
  buildId: string;
  attemptId: string;
  configurationDigest: string;
  source: BuildSource;
  profile: BuildProfile;
  platform: string;
  cpu: number;
  memoryMiB: number;
  diskMiB: number;
  timeoutSeconds: number;
  targets: string[];
}
export interface BuildCapabilities {
  profiles: BuildProfile[];
  platforms: string[];
  maxCpu: number;
  maxMemoryMiB: number;
  maxDiskMiB: number;
  maxTimeoutSeconds: number;
}
export interface BuildProviderBase {
  id: string;
  kind: BuildProviderKind;
  workspaceId: string;
  projectId: string;
  configurationDigest: string;
  source: Pick<BuildSource, "authority" | "repositoryId">;
  capabilities: BuildCapabilities;
  effects: "candidate-only";
}
export interface CloudflareBuildsRegistration extends BuildProviderBase {
  kind: "cloudflare-builds";
  /** Trusted account qualification; never inferred from a client build request. */
  accountPlan: "free" | "paid";
  accountId: string;
  workerTag: string;
  triggerId: string;
  reviewedTriggerDigest: string;
  candidateIsolation: "isolated-target";
  scm: {
    provider: Exclude<SourceAuthority, "source">;
    repositoryId: string;
    owner: string;
    repository: string;
  };
  mirrorAuthorization?: {
    id: string;
    sourceAuthority: SourceAuthority;
    sourceRepositoryId: string;
    /** Exact account:provider:repository identity approved as the mirror destination. */
    destination: string;
    expiresAt: string;
  };
}
export interface PrivateFleetRegistration extends BuildProviderBase {
  kind: "private-fleet";
  /** Trusted gateway/broker origin; only the injected service Fetcher may reach it. */
  gatewayOrigin: string;
  /** Required for new admission; optional only for historical read/reconciliation. */
  fleet?: FleetProfile;
}
export interface FleetProfile {
  hosting: "hetzner" | "other";
  nodeNetwork: "tailscale" | "private-network";
  controlTransport: "outbound-agent" | "cloudflare-vpc" | "tailnet-bridge";
  protocol: "runway-fleet-v1" | "forgejo-actions" | "forgegraph-native";
  scheduler: "forgegraph" | "runway";
  /** Draining retains the current scheduler owner until an acknowledged handoff. */
  admission: "closed" | "draining" | "open";
  lane: "general-container" | "database-serial" | "production-host";
  executionDriver: "legacy" | "container" | "bazel-driver" | "bazel-reapi";
  isolation: "unqualified" | "sandboxed";
  toolchainDigest: string | null;
  poolId: string;
  /** Reviewed identity, capacity partition, limits, toolchain and cache policy revision. */
  poolRevision: string;
  /** Scheduler ownership fence, independent of an individual build attempt epoch. */
  ownershipEpoch: number;
}
export type BuildProviderRegistration = CloudflareBuildsRegistration | PrivateFleetRegistration;
export interface BuildPlan extends BuildRequest {
  schemaVersion: 1;
  providerKind: BuildProviderKind;
  effects: "candidate-only";
  verification: "required";
  promotion: "separate";
  /** Actual routing/source/review/capability fingerprint, independent of the declared review digest. */
  registrationDigest: string;
  planDigest: string;
}
export type BuildState =
  | "queued"
  | "initializing"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "skipped"
  | "terminated"
  | "outcome_unknown";
export interface ProviderOperation {
  providerId: string;
  workspaceId: string;
  projectId: string;
  buildId: string;
  attemptId: string;
  planDigest: string;
  operationId: string;
  state: BuildState;
  terminal: boolean;
  verification: "required";
  promotion: "separate";
  lease?: FleetLease;
  idempotencyKey?: string;
}
export interface FleetLease {
  id: string;
  epoch: number;
  expiresAt: string;
  allocation?: {
    poolId: string;
    poolRevision: string;
    ownershipEpoch: number;
    nodeId: string;
    slotId: string;
  };
}
export interface BuildLogs {
  operation: ProviderOperation;
  cursor: string | null;
  lines: Array<{ timestamp: number; message: string }>;
  truncated: boolean;
}
export interface BuildFetcher {
  fetch(request: Request): Promise<Response>;
}
export interface BuildAdapter {
  start(plan: BuildPlan, lease?: FleetLease): Promise<ProviderOperation>;
  read(plan: BuildPlan, operation: ProviderOperation): Promise<ProviderOperation>;
  logs(plan: BuildPlan, operation: ProviderOperation, cursor?: string): Promise<BuildLogs>;
  cancel(plan: BuildPlan, operation: ProviderOperation): Promise<ProviderOperation>;
}
export class BuildProviderError extends Error {
  readonly code: string;
  readonly effect: "none" | "unknown";
  constructor(code: string, message: string, effect: "none" | "unknown" = "none") {
    super(message);
    this.name = "BuildProviderError";
    this.code = code;
    this.effect = effect;
  }
}

const MAX_RESPONSE_BYTES = 131072;
const REQUEST_TIMEOUT_MS = 10000;
const digestPattern = /^sha256:[a-f0-9]{64}$/;
const revisionPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const authorities = ["source", "github", "gitlab", "artifacts", "origin"];
const safeUploadCommands = new Set([
  "npx --no-install wrangler versions upload",
  "pnpm exec wrangler versions upload",
  "yarn exec wrangler versions upload",
]);
function ensure(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new BuildProviderError(code, message);
}
function object(value: unknown): Record<string, unknown> {
  ensure(
    value !== null && typeof value === "object" && !Array.isArray(value),
    "invalid_provider_response",
    "The provider returned an invalid object.",
  );
  return value as Record<string, unknown>;
}
function hasAsciiControl(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    if (value.charCodeAt(index) < 32) return true;
  }
  return false;
}
function text(value: unknown, max = 1024): string {
  ensure(
    typeof value === "string" && value.length > 0 && value.length <= max && !hasAsciiControl(value),
    "invalid_provider_response",
    "The provider returned an invalid string.",
  );
  return value;
}
function strings(value: unknown): string[] {
  ensure(
    Array.isArray(value) &&
      value.length <= 256 &&
      value.every((x) => typeof x === "string" && x.length <= 1024),
    "invalid_provider_response",
    "The provider returned an invalid list.",
  );
  return value as string[];
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => JSON.stringify(key) + ":" + canonical(item))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
async function digest(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(value)));
  return (
    "sha256:" + Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("")
  );
}
function positiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
function validOrigin(origin: unknown): string {
  ensure(
    typeof origin === "string",
    "unsafe_provider_configuration",
    "Configure the exact trusted fleet HTTPS origin.",
  );
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new BuildProviderError(
      "unsafe_provider_configuration",
      "Configure the exact trusted fleet HTTPS origin.",
    );
  }
  ensure(
    parsed.protocol === "https:" &&
      parsed.origin === origin &&
      !parsed.username &&
      !parsed.password,
    "unsafe_provider_configuration",
    "Configure the exact trusted fleet HTTPS origin.",
  );
  return origin;
}
function fleetProjection(fleet: FleetProfile): FleetProfile {
  return {
    hosting: fleet.hosting,
    nodeNetwork: fleet.nodeNetwork,
    controlTransport: fleet.controlTransport,
    protocol: fleet.protocol,
    scheduler: fleet.scheduler,
    admission: fleet.admission,
    lane: fleet.lane,
    executionDriver: fleet.executionDriver,
    isolation: fleet.isolation,
    toolchainDigest: fleet.toolchainDigest,
    poolId: fleet.poolId,
    poolRevision: fleet.poolRevision,
    ownershipEpoch: fleet.ownershipEpoch,
  };
}
function assertFleetProfile(fleet: FleetProfile, admission: boolean): void {
  const f = object(fleet);
  const enums = [
    [f.hosting, ["hetzner", "other"]],
    [f.nodeNetwork, ["tailscale", "private-network"]],
    [f.controlTransport, ["outbound-agent", "cloudflare-vpc", "tailnet-bridge"]],
    [f.protocol, ["runway-fleet-v1", "forgejo-actions", "forgegraph-native"]],
    [f.scheduler, ["forgegraph", "runway"]],
    [f.admission, ["closed", "draining", "open"]],
    [f.lane, ["general-container", "database-serial", "production-host"]],
    [f.executionDriver, ["legacy", "container", "bazel-driver", "bazel-reapi"]],
    [f.isolation, ["unqualified", "sandboxed"]],
  ] as const;
  ensure(
    enums.every(
      ([value, values]) =>
        typeof value === "string" && (values as readonly string[]).includes(value),
    ) &&
      typeof f.poolId === "string" &&
      idPattern.test(f.poolId) &&
      typeof f.poolRevision === "string" &&
      digestPattern.test(f.poolRevision) &&
      positiveInteger(f.ownershipEpoch) &&
      (f.toolchainDigest === null ||
        (typeof f.toolchainDigest === "string" && digestPattern.test(f.toolchainDigest))) &&
      Object.keys(f).every((key) => Object.hasOwn(fleetProjection(fleet), key)),
    "unsafe_provider_configuration",
    "The fleet profile requires explicit identity, transport, lane and ownership fields.",
  );
  if (!admission) return;
  ensure(
    fleet.protocol === "runway-fleet-v1",
    "fleet_protocol_unqualified",
    "Legacy CI observations require a qualified Runway execution contract before admission.",
  );
  ensure(
    fleet.scheduler === "runway" && fleet.admission === "open",
    "fleet_ownership_unavailable",
    "This capacity pool has not been transferred to the Runway scheduler.",
  );
  ensure(
    fleet.lane === "general-container",
    "fleet_lane_restricted",
    "Database and production-host lanes require separate admission and isolation contracts.",
  );
  ensure(
    fleet.executionDriver !== "legacy" &&
      fleet.isolation === "sandboxed" &&
      fleet.toolchainDigest !== null,
    "fleet_execution_unqualified",
    "New fleet work requires a reviewed execution driver, isolation policy and pinned toolchain.",
  );
}
function assertRegistration(
  registration: BuildProviderRegistration,
  now: number,
  admission = true,
): void {
  const r = object(registration);
  ensure(
    [r.id, r.workspaceId, r.projectId].every((x) => typeof x === "string" && idPattern.test(x)),
    "unsafe_provider_configuration",
    "The provider registry requires scoped identifiers.",
  );
  ensure(
    r.kind === "cloudflare-builds" || r.kind === "private-fleet",
    "unsafe_provider_configuration",
    "The provider kind is unsupported.",
  );
  ensure(
    r.effects === "candidate-only" &&
      typeof r.configurationDigest === "string" &&
      digestPattern.test(r.configurationDigest),
    "unsafe_provider_configuration",
    "Only reviewed candidate-only build providers are supported.",
  );
  const source = object(r.source),
    caps = object(r.capabilities);
  ensure(
    typeof source.authority === "string" &&
      authorities.includes(source.authority) &&
      typeof source.repositoryId === "string" &&
      source.repositoryId.length > 0 &&
      source.repositoryId.length <= 256,
    "unsafe_provider_configuration",
    "The provider requires an exact source identity.",
  );
  ensure(
    Array.isArray(caps.profiles) &&
      caps.profiles.length > 0 &&
      caps.profiles.every(
        (x) => typeof x === "string" && ["worker", "bazel", "native"].includes(x),
      ) &&
      Array.isArray(caps.platforms) &&
      caps.platforms.length > 0 &&
      caps.platforms.every((x) => typeof x === "string" && idPattern.test(x)),
    "unsafe_provider_configuration",
    "The provider requires explicit execution capabilities.",
  );
  ensure(
    [caps.maxCpu, caps.maxMemoryMiB, caps.maxDiskMiB, caps.maxTimeoutSeconds].every(
      positiveInteger,
    ),
    "unsafe_provider_configuration",
    "Provider capacity must be finite and explicit.",
  );
  if (registration.kind === "private-fleet") {
    validOrigin(registration.gatewayOrigin);
    ensure(
      !admission || registration.fleet !== undefined,
      "fleet_profile_required",
      "New private builds require a reviewed pool, ownership and execution profile.",
    );
    if (registration.fleet !== undefined) assertFleetProfile(registration.fleet, admission);
    return;
  }
  ensure(
    typeof registration.accountId === "string" &&
      /^[a-f0-9]{32}$/i.test(registration.accountId) &&
      typeof registration.workerTag === "string" &&
      /^[a-f0-9]{32}$/i.test(registration.workerTag) &&
      typeof registration.triggerId === "string" &&
      uuidPattern.test(registration.triggerId) &&
      typeof registration.reviewedTriggerDigest === "string" &&
      digestPattern.test(registration.reviewedTriggerDigest),
    "unsafe_provider_configuration",
    "The Cloudflare provider requires exact account, Worker tag, trigger, and review identities.",
  );
  ensure(
    registration.candidateIsolation === "isolated-target",
    "unsafe_provider_configuration",
    "Use a reviewed isolated candidate target before enabling managed builds.",
  );
  ensure(
    registration.accountPlan === "free" || registration.accountPlan === "paid",
    "unsafe_provider_configuration",
    "The managed provider requires a qualified account plan.",
  );
  // Published limits use GB; conservatively interpret them as decimal. Integer MiB caps stay below
  // 8,000,000,000 bytes RAM and 20,000,000,000 bytes disk.
  ensure(
    registration.capabilities.profiles.every((p) => p === "worker") &&
      registration.capabilities.platforms.every((p) => p === "linux-x64") &&
      registration.capabilities.maxCpu <= (registration.accountPlan === "free" ? 2 : 4) &&
      registration.capabilities.maxMemoryMiB <= 7629 &&
      registration.capabilities.maxDiskMiB <= 19073 &&
      registration.capabilities.maxTimeoutSeconds <= 1200,
    "unsafe_provider_configuration",
    "The managed profile exceeds qualified Workers Builds capabilities.",
  );
  const scm = object(registration.scm);
  ensure(
    typeof scm.provider === "string" &&
      ["github", "gitlab", "artifacts", "origin"].includes(scm.provider) &&
      [scm.owner, scm.repository, scm.repositoryId].every(
        (x) => typeof x === "string" && x.length > 0 && x.length <= 256,
      ),
    "unsafe_provider_configuration",
    "The managed provider requires a supported source connection.",
  );
  const requiresMirror =
    registration.source.authority !== registration.scm.provider ||
    registration.source.repositoryId !== registration.scm.repositoryId;
  if (requiresMirror || registration.mirrorAuthorization !== undefined) {
    const mirror = registration.mirrorAuthorization;
    ensure(
      mirror &&
        typeof mirror.id === "string" &&
        idPattern.test(mirror.id) &&
        mirror.sourceAuthority === registration.source.authority &&
        mirror.sourceRepositoryId === registration.source.repositoryId &&
        mirror.destination ===
          `${registration.accountId}:${registration.scm.provider}:${registration.scm.repositoryId}` &&
        typeof mirror.expiresAt === "string" &&
        Number.isFinite(Date.parse(mirror.expiresAt)),
      "source_mirror_not_authorized",
      "This exact source mirror requires a destination-specific authorization.",
    );
    ensure(
      !admission || !requiresMirror || Date.parse(mirror.expiresAt) > now,
      "source_mirror_not_authorized",
      "A current mirror authorization is required to admit another build.",
    );
  }
}

/** Whitelisted, credential-free projection of the actual immutable registration. */
function registrationProjection(registration: BuildProviderRegistration) {
  const common = {
    id: registration.id,
    kind: registration.kind,
    workspaceId: registration.workspaceId,
    projectId: registration.projectId,
    configurationDigest: registration.configurationDigest,
    effects: registration.effects,
    source: {
      authority: registration.source.authority,
      repositoryId: registration.source.repositoryId,
    },
    capabilities: {
      profiles: [...registration.capabilities.profiles],
      platforms: [...registration.capabilities.platforms],
      maxCpu: registration.capabilities.maxCpu,
      maxMemoryMiB: registration.capabilities.maxMemoryMiB,
      maxDiskMiB: registration.capabilities.maxDiskMiB,
      maxTimeoutSeconds: registration.capabilities.maxTimeoutSeconds,
    },
  };
  if (registration.kind === "private-fleet")
    return {
      ...common,
      gatewayOrigin: registration.gatewayOrigin,
      ...(registration.fleet ? { fleet: fleetProjection(registration.fleet) } : {}),
    };
  const mirror = registration.mirrorAuthorization;
  return {
    ...common,
    accountPlan: registration.accountPlan,
    accountId: registration.accountId,
    workerTag: registration.workerTag,
    triggerId: registration.triggerId,
    reviewedTriggerDigest: registration.reviewedTriggerDigest,
    candidateIsolation: registration.candidateIsolation,
    scm: {
      provider: registration.scm.provider,
      repositoryId: registration.scm.repositoryId,
      owner: registration.scm.owner,
      repository: registration.scm.repository,
    },
    mirrorAuthorization: mirror
      ? {
          id: mirror.id,
          sourceAuthority: mirror.sourceAuthority,
          sourceRepositoryId: mirror.sourceRepositoryId,
          destination: mirror.destination,
          expiresAt: mirror.expiresAt,
        }
      : null,
  };
}

/** Read-only planning never accepts credentials, commands, callback URLs, or provider registrations from a client. */
export async function planBuild(
  registration: BuildProviderRegistration,
  request: BuildRequest,
  now = Date.now(),
): Promise<BuildPlan> {
  return makeBuildPlan(registration, request, now, true);
}
async function makeBuildPlan(
  registration: BuildProviderRegistration,
  request: BuildRequest,
  now: number,
  admission: boolean,
): Promise<BuildPlan> {
  assertRegistration(registration, now, admission);
  const raw = object(request);
  const allowed = new Set([
    "providerId",
    "workspaceId",
    "projectId",
    "buildId",
    "attemptId",
    "configurationDigest",
    "source",
    "profile",
    "platform",
    "cpu",
    "memoryMiB",
    "diskMiB",
    "timeoutSeconds",
    "targets",
  ]);
  ensure(
    Object.keys(raw).every((key) => allowed.has(key)),
    "invalid_build_request",
    "The build request contains unsupported fields.",
  );
  ensure(
    [
      request.providerId,
      request.workspaceId,
      request.projectId,
      request.buildId,
      request.attemptId,
    ].every((x) => typeof x === "string" && idPattern.test(x)),
    "invalid_build_request",
    "Build identifiers are invalid.",
  );
  ensure(
    request.providerId === registration.id &&
      request.workspaceId === registration.workspaceId &&
      request.projectId === registration.projectId,
    "scope_mismatch",
    "The build request is outside the registered provider scope.",
  );
  ensure(
    request.configurationDigest === registration.configurationDigest,
    "configuration_mismatch",
    "The reviewed provider configuration has changed.",
  );
  const source = object(request.source);
  ensure(
    Object.keys(source).every((key) =>
      ["authority", "repositoryId", "revision", "treeDigest"].includes(key),
    ) &&
      request.source.authority === registration.source.authority &&
      request.source.repositoryId === registration.source.repositoryId &&
      typeof request.source.revision === "string" &&
      revisionPattern.test(request.source.revision) &&
      typeof request.source.treeDigest === "string" &&
      digestPattern.test(request.source.treeDigest),
    "source_mismatch",
    "An exact registered repository, pinned revision, and source digest are required.",
  );
  ensure(
    registration.capabilities.profiles.includes(request.profile) &&
      registration.capabilities.platforms.includes(request.platform),
    "capability_mismatch",
    "The selected provider does not support this build profile or platform.",
  );
  if (registration.kind === "private-fleet" && registration.fleet) {
    const driver = registration.fleet.executionDriver;
    ensure(
      !admission ||
        (request.profile === "bazel"
          ? driver === "bazel-driver" || driver === "bazel-reapi"
          : driver === "container"),
      "capability_mismatch",
      "The requested profile needs a qualified execution driver, independently of its control protocol.",
    );
  }
  ensure(
    [request.cpu, request.memoryMiB, request.diskMiB, request.timeoutSeconds].every(
      positiveInteger,
    ) &&
      request.cpu <= registration.capabilities.maxCpu &&
      request.memoryMiB <= registration.capabilities.maxMemoryMiB &&
      request.diskMiB <= registration.capabilities.maxDiskMiB &&
      request.timeoutSeconds <= registration.capabilities.maxTimeoutSeconds,
    "resource_limit",
    "The build request exceeds the provider's registered capacity.",
  );
  ensure(
    Array.isArray(request.targets) &&
      request.targets.length <= 128 &&
      request.targets.every(
        (t) =>
          typeof t === "string" &&
          t.length > 0 &&
          t.length <= 512 &&
          !/\s/.test(t) &&
          !hasAsciiControl(t),
      ),
    "invalid_build_request",
    "Build targets must be bounded argument values.",
  );
  ensure(
    registration.kind !== "cloudflare-builds" || request.targets.length === 0,
    "capability_mismatch",
    "Managed Worker targets are fixed by the reviewed trigger.",
  );
  ensure(
    request.profile !== "bazel" || request.targets.length > 0,
    "invalid_build_request",
    "A Bazel build requires explicit targets.",
  );
  const plan = {
    schemaVersion: 1 as const,
    providerKind: registration.kind,
    providerId: registration.id,
    workspaceId: request.workspaceId,
    projectId: request.projectId,
    buildId: request.buildId,
    attemptId: request.attemptId,
    configurationDigest: request.configurationDigest,
    source: {
      authority: request.source.authority,
      repositoryId: request.source.repositoryId,
      revision: request.source.revision,
      treeDigest: request.source.treeDigest,
    },
    profile: request.profile,
    platform: request.platform,
    cpu: request.cpu,
    memoryMiB: request.memoryMiB,
    diskMiB: request.diskMiB,
    timeoutSeconds: request.timeoutSeconds,
    targets: [...request.targets],
    effects: "candidate-only" as const,
    verification: "required" as const,
    promotion: "separate" as const,
  };
  const boundPlan = {
    ...plan,
    registrationDigest: await digest(registrationProjection(registration)),
  };
  return { ...boundPlan, planDigest: await digest(boundPlan) };
}

export function describeBuildProvider(registration: BuildProviderRegistration, now = Date.now()) {
  // Legacy fleet registrations can be inspected without granting build admission.
  assertRegistration(registration, now, registration.kind !== "private-fleet");
  return {
    id: registration.id,
    kind: registration.kind,
    workspaceId: registration.workspaceId,
    projectId: registration.projectId,
    configurationDigest: registration.configurationDigest,
    source: {
      authority: registration.source.authority,
      repositoryId: registration.source.repositoryId,
    },
    capabilities: {
      profiles: [...registration.capabilities.profiles],
      platforms: [...registration.capabilities.platforms],
      maxCpu: registration.capabilities.maxCpu,
      maxMemoryMiB: registration.capabilities.maxMemoryMiB,
      maxDiskMiB: registration.capabilities.maxDiskMiB,
      maxTimeoutSeconds: registration.capabilities.maxTimeoutSeconds,
    },
    effects: "candidate-only" as const,
    connection: "unqualified" as const,
    ...(registration.kind === "private-fleet" && registration.fleet
      ? { fleet: fleetProjection(registration.fleet) }
      : {}),
  };
}
/** Configuration fingerprint only: this does not establish connection or ownership evidence. */
export async function buildProviderFingerprint(registration: BuildProviderRegistration) {
  assertRegistration(registration, Date.now(), false);
  return digest(registrationProjection(registration));
}
async function assertPlan(
  registration: BuildProviderRegistration,
  plan: BuildPlan,
  now: number,
  admission = false,
): Promise<void> {
  const {
    schemaVersion,
    providerKind,
    effects,
    verification,
    promotion,
    registrationDigest,
    planDigest,
    ...request
  } = plan;
  const expected = await makeBuildPlan(registration, request, now, admission);
  ensure(
    schemaVersion === 1 &&
      providerKind === registration.kind &&
      effects === "candidate-only" &&
      verification === "required" &&
      promotion === "separate" &&
      registrationDigest === expected.registrationDigest &&
      planDigest === expected.planDigest,
    "plan_mismatch",
    "The immutable build plan is invalid or stale.",
  );
}
function assertOperation(plan: BuildPlan, operation: ProviderOperation): void {
  ensure(
    operation &&
      ["providerId", "workspaceId", "projectId", "buildId", "attemptId", "planDigest"].every(
        (key) => operation[key as keyof ProviderOperation] === plan[key as keyof BuildPlan],
      ) &&
      typeof operation.operationId === "string" &&
      idPattern.test(operation.operationId),
    "operation_scope_mismatch",
    "The provider operation does not belong to this build attempt.",
  );
}
function receipt(plan: BuildPlan, operationId: string, state: BuildState): ProviderOperation {
  return {
    providerId: plan.providerId,
    workspaceId: plan.workspaceId,
    projectId: plan.projectId,
    buildId: plan.buildId,
    attemptId: plan.attemptId,
    planDigest: plan.planDigest,
    operationId,
    state,
    terminal: ["succeeded", "failed", "cancelled", "skipped", "terminated"].includes(state),
    verification: "required",
    promotion: "separate",
  };
}
async function boundedJson(response: Response): Promise<Record<string, unknown>> {
  ensure(
    response.body &&
      !response.redirected &&
      (response.headers.get("content-type") || "").toLowerCase().includes("application/json"),
    "invalid_provider_response",
    "The provider response is not bounded JSON.",
  );
  const length = response.headers.get("content-length");
  ensure(
    length === null || (/^\d+$/.test(length) && Number(length) <= MAX_RESPONSE_BYTES),
    "response_limit",
    "The provider response exceeds the allowed size.",
  );
  const reader = response.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      (async () => {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          ensure(
            size <= MAX_RESPONSE_BYTES,
            "response_limit",
            "The provider response exceeds the allowed size.",
          );
          chunks.push(part.value);
        }
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new BuildProviderError("provider_unavailable", "The provider response timed out."),
            ),
          REQUEST_TIMEOUT_MS,
        );
      }),
    ]);
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    try {
      return object(
        JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes)),
      );
    } catch {
      throw new BuildProviderError(
        "invalid_provider_response",
        "The provider returned invalid JSON.",
      );
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    await reader.cancel().catch(() => undefined);
  }
}
async function requestJson(
  fetcher: BuildFetcher,
  url: string,
  token: string,
  method = "GET",
  payload?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<Record<string, unknown>> {
  ensure(
    typeof token === "string" && token.length > 0 && token.length <= 16384 && !/[\r\n]/.test(token),
    "provider_not_configured",
    "The provider machine credential is missing.",
  );
  try {
    const response = await fetcher.fetch(
      new Request(url, {
        method,
        redirect: "manual",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json",
          ...(payload === undefined ? {} : { "content-type": "application/json" }),
          ...extraHeaders,
        },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }),
    );
    ensure(response.ok, "provider_rejected", "The provider did not accept the request.");
    return await boundedJson(response);
  } catch (error) {
    if (method !== "GET")
      throw new BuildProviderError(
        "outcome_unknown",
        "The provider command outcome is unknown. Reconcile the existing operation before retrying.",
        "unknown",
      );
    if (error instanceof BuildProviderError) throw error;
    throw new BuildProviderError("provider_unavailable", "The provider is unavailable.");
  }
}
async function mutation<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch {
    throw new BuildProviderError(
      "outcome_unknown",
      "The provider command outcome is unknown. Reconcile before issuing another command.",
      "unknown",
    );
  }
}
function redactor(secrets: string[]): (message: string) => string {
  const values = [
    ...new Set(secrets.filter(Boolean).flatMap((value) => [value, encodeURIComponent(value)])),
  ].sort((a, b) => b.length - a.length);
  return (message) => {
    let clean = message;
    for (const value of values) clean = clean.split(value).join("[REDACTED]");
    return clean
      .replace(/(authorization\s*[:=]\s*(?:bearer\s+)?)[^\s"',;]+/gi, "$1[REDACTED]")
      .replace(
        /((?:[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD)|CF-Access-Client-Secret)\s*[:=]\s*)[^\s"',;]+/gi,
        "$1[REDACTED]",
      );
  };
}
function parseLogs(
  value: unknown,
  redact: (value: string) => string,
): Omit<BuildLogs, "operation"> {
  const raw = object(value);
  ensure(
    (raw.cursor === null ||
      raw.cursor === undefined ||
      (typeof raw.cursor === "string" && raw.cursor.length <= 2048)) &&
      typeof raw.truncated === "boolean" &&
      Array.isArray(raw.lines) &&
      raw.lines.length <= 2048,
    "invalid_provider_response",
    "The provider returned invalid log pagination.",
  );
  ensure(
    typeof raw.cursor !== "string" || redact(raw.cursor) === raw.cursor,
    "invalid_provider_response",
    "The provider returned an unsafe log cursor.",
  );
  const lines = raw.lines.map((line) => {
    ensure(
      Array.isArray(line) &&
        line.length === 2 &&
        typeof line[0] === "number" &&
        Number.isFinite(line[0]) &&
        typeof line[1] === "string" &&
        line[1].length <= 65536,
      "invalid_provider_response",
      "The provider returned an invalid log line.",
    );
    return { timestamp: line[0], message: redact(line[1]) };
  });
  return {
    cursor: typeof raw.cursor === "string" ? raw.cursor : null,
    lines,
    truncated: raw.truncated,
  };
}
function cursorQuery(cursor?: string): string {
  ensure(
    cursor === undefined ||
      (typeof cursor === "string" && cursor.length <= 2048 && !hasAsciiControl(cursor)),
    "invalid_build_request",
    "The log cursor is invalid.",
  );
  return cursor ? "?cursor=" + encodeURIComponent(cursor) : "";
}

/** Hash the reviewed API trigger projection; token IDs are references, never credential values. */
export async function digestCloudflareTrigger(value: unknown): Promise<string> {
  return digest(triggerProjection(value));
}
function triggerProjection(value: unknown) {
  const r = object(value),
    repo = object(r.repo_connection);
  ensure(
    typeof r.build_caching_enabled === "boolean",
    "invalid_provider_response",
    "The provider trigger cache policy is invalid.",
  );
  return {
    triggerId: text(r.trigger_uuid),
    workerTag: text(r.external_script_id),
    modifiedOn: text(r.modified_on),
    buildCommand: typeof r.build_command === "string" ? r.build_command : "",
    deployCommand: text(r.deploy_command),
    rootDirectory: text(r.root_directory),
    buildTokenId: r.build_token_uuid === undefined ? null : text(r.build_token_uuid),
    cacheEnabled: r.build_caching_enabled,
    branches: { include: strings(r.branch_includes), exclude: strings(r.branch_excludes) },
    paths: { include: strings(r.path_includes), exclude: strings(r.path_excludes) },
    repository: {
      provider: text(repo.provider_type),
      owner: text(repo.provider_account_name),
      id: text(repo.repo_id),
      name: text(repo.repo_name),
      connectionId: text(repo.repo_connection_uuid),
    },
  };
}
function cfResult(raw: Record<string, unknown>): unknown {
  ensure(
    raw.success === true && Array.isArray(raw.errors) && raw.errors.length === 0,
    "provider_rejected",
    "The provider did not return a successful result.",
  );
  return raw.result;
}
function cfState(value: unknown, outcome: unknown): BuildState {
  if (typeof value !== "string") return "outcome_unknown";
  if (
    ["queued", "initializing", "running"].includes(value) &&
    (outcome === null || outcome === undefined)
  )
    return value as BuildState;
  if (value === "stopped" && typeof outcome === "string") {
    switch (outcome) {
      case "success":
        return "succeeded";
      case "fail":
        return "failed";
      case "cancelled":
        return "cancelled";
      case "skipped":
        return "skipped";
      case "terminated":
        return "terminated";
    }
  }
  return "outcome_unknown";
}

export function createCloudflareBuildsAdapter(
  configuration: CloudflareBuildsRegistration,
  options: { token: string; fetcher: BuildFetcher; now?: () => number; redactSecrets?: string[] },
): BuildAdapter {
  const registration = structuredClone(configuration);
  const now = options.now ?? Date.now;
  const base = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(registration.accountId)}/builds`;
  const redact = redactor([options.token, ...(options.redactSecrets ?? [])]);
  const request = async (path: string, method = "GET", payload?: unknown) =>
    cfResult(await requestJson(options.fetcher, base + path, options.token, method, payload));
  const decode = (plan: BuildPlan, value: unknown, expectedId?: string): ProviderOperation => {
    const raw = object(value),
      meta = object(raw.build_trigger_metadata),
      trigger = object(raw.trigger);
    ensure(
      typeof raw.build_uuid === "string" &&
        uuidPattern.test(raw.build_uuid) &&
        (expectedId === undefined || raw.build_uuid === expectedId) &&
        trigger.trigger_uuid === registration.triggerId &&
        trigger.external_script_id === registration.workerTag &&
        meta.commit_hash === plan.source.revision &&
        meta.provider_type === registration.scm.provider &&
        meta.provider_account_name === registration.scm.owner &&
        meta.repo_name === registration.scm.repository,
      "provider_identity_mismatch",
      "The provider result does not match the pinned source and registered build target.",
    );
    return receipt(plan, raw.build_uuid, cfState(raw.status, raw.build_outcome));
  };
  const validate = (plan: BuildPlan, admission = false) =>
    assertPlan(registration, plan, now(), admission);
  const read = async (plan: BuildPlan, operation: ProviderOperation) => {
    await validate(plan);
    assertOperation(plan, operation);
    ensure(
      uuidPattern.test(operation.operationId),
      "operation_scope_mismatch",
      "The Cloudflare build operation ID is invalid.",
    );
    return decode(
      plan,
      await request(`/builds/${encodeURIComponent(operation.operationId)}`),
      operation.operationId,
    );
  };
  return {
    async start(plan) {
      await validate(plan, true);
      const triggers = await request(
        `/workers/${encodeURIComponent(registration.workerTag)}/triggers`,
      );
      ensure(
        Array.isArray(triggers) && triggers.length <= 256,
        "invalid_provider_response",
        "The provider returned an invalid trigger list.",
      );
      const matches = triggers.filter(
        (value) => object(value).trigger_uuid === registration.triggerId,
      );
      ensure(
        matches.length === 1,
        "configuration_mismatch",
        "The reviewed build trigger is unavailable or ambiguous.",
      );
      const reviewed = triggerProjection(matches[0]);
      ensure(
        (await digestCloudflareTrigger(matches[0])) === registration.reviewedTriggerDigest &&
          reviewed.workerTag === registration.workerTag &&
          reviewed.repository.provider === registration.scm.provider &&
          reviewed.repository.owner === registration.scm.owner &&
          reviewed.repository.id === registration.scm.repositoryId &&
          reviewed.repository.name === registration.scm.repository,
        "configuration_mismatch",
        "The current build trigger differs from the trusted reviewed configuration.",
      );
      ensure(
        safeUploadCommands.has(reviewed.deployCommand) &&
          !/\b(?:deploy|rollback)\b/i.test(reviewed.buildCommand),
        "unsafe_provider_configuration",
        "Managed builds may only upload to the isolated candidate target; production deployment commands are refused.",
      );
      return mutation(async () =>
        decode(
          plan,
          await request(`/triggers/${encodeURIComponent(registration.triggerId)}/builds`, "POST", {
            commit_hash: plan.source.revision,
          }),
        ),
      );
    },
    read,
    async logs(plan, operation, cursor) {
      const current = await read(plan, operation);
      const logs = parseLogs(
        await request(
          `/builds/${encodeURIComponent(operation.operationId)}/logs${cursorQuery(cursor)}`,
        ),
        redact,
      );
      return { operation: current, ...logs };
    },
    async cancel(plan, operation) {
      await read(plan, operation);
      return mutation(async () => {
        const result = object(
          await request(`/builds/${encodeURIComponent(operation.operationId)}/cancel`, "PUT"),
        );
        ensure(
          result.build_uuid === operation.operationId,
          "provider_identity_mismatch",
          "The cancellation acknowledgement identifies a different build.",
        );
        return read(plan, operation);
      });
    },
  };
}

export function createPrivateFleetAdapter(
  configuration: PrivateFleetRegistration,
  options: { grant: string; binding: BuildFetcher; now?: () => number; redactSecrets?: string[] },
): BuildAdapter {
  const registration = structuredClone(configuration);
  const now = options.now ?? Date.now;
  const redact = redactor([options.grant, ...(options.redactSecrets ?? [])]);
  const validAllocation = (lease: FleetLease): boolean => {
    const fleet = registration.fleet;
    const allocation = lease.allocation;
    if (!fleet) return allocation === undefined;
    return (
      !!allocation &&
      allocation.poolId === fleet.poolId &&
      allocation.poolRevision === fleet.poolRevision &&
      allocation.ownershipEpoch === fleet.ownershipEpoch &&
      typeof allocation.nodeId === "string" &&
      idPattern.test(allocation.nodeId) &&
      typeof allocation.slotId === "string" &&
      idPattern.test(allocation.slotId) &&
      Object.keys(allocation).every((field) =>
        ["poolId", "poolRevision", "ownershipEpoch", "nodeId", "slotId"].includes(field),
      )
    );
  };
  const leaseKey = (plan: BuildPlan, lease: FleetLease) =>
    digest({
      planDigest: plan.planDigest,
      leaseId: lease.id,
      epoch: lease.epoch,
      ...(lease.allocation
        ? { allocation: lease.allocation, leaseExpiresAt: lease.expiresAt }
        : {}),
    });
  const matchingAllocation = (value: unknown, lease: FleetLease): boolean => {
    if (!lease.allocation) return value === undefined;
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    return Object.entries(lease.allocation).every(([key, expected]) => record[key] === expected);
  };
  const request = (path: string, method = "GET", payload?: unknown, key?: string) =>
    requestJson(
      options.binding,
      validOrigin(registration.gatewayOrigin) + path,
      options.grant,
      method,
      payload,
      key ? { "idempotency-key": key } : undefined,
    );
  const decode = (
    plan: BuildPlan,
    raw: unknown,
    lease: FleetLease,
    key: string,
    expectedId?: string,
  ): ProviderOperation => {
    const value = object(raw);
    ensure(
      [
        "providerId",
        "workspaceId",
        "projectId",
        "buildId",
        "attemptId",
        "planDigest",
        "configurationDigest",
      ].every((field) => value[field] === plan[field as keyof BuildPlan]) &&
        value.sourceRevision === plan.source.revision &&
        value.effects === "candidate-only" &&
        value.leaseId === lease.id &&
        value.epoch === lease.epoch &&
        matchingAllocation(value.allocation, lease) &&
        (!lease.allocation || value.leaseExpiresAt === lease.expiresAt) &&
        value.idempotencyKey === key &&
        typeof value.operationId === "string" &&
        idPattern.test(value.operationId) &&
        (expectedId === undefined || value.operationId === expectedId),
      "provider_identity_mismatch",
      "The fleet receipt does not belong to the authorized build attempt and lease.",
    );
    const state =
      typeof value.state === "string" &&
      [
        "queued",
        "initializing",
        "running",
        "succeeded",
        "failed",
        "cancelled",
        "skipped",
        "terminated",
      ].includes(value.state)
        ? (value.state as BuildState)
        : "outcome_unknown";
    return {
      ...receipt(plan, value.operationId, state),
      lease: structuredClone(lease),
      idempotencyKey: key,
    };
  };
  const validateOperation = async (plan: BuildPlan, operation: ProviderOperation) => {
    await assertPlan(registration, plan, now());
    assertOperation(plan, operation);
    const lease = structuredClone(operation.lease);
    ensure(
      lease &&
        typeof lease.id === "string" &&
        idPattern.test(lease.id) &&
        positiveInteger(lease.epoch) &&
        Number.isFinite(Date.parse(lease.expiresAt)) &&
        validAllocation(lease) &&
        typeof operation.idempotencyKey === "string" &&
        operation.idempotencyKey === (await leaseKey(plan, lease)),
      "operation_scope_mismatch",
      "The fleet operation lacks its original scoped lease and command identity.",
    );
    return { lease, key: operation.idempotencyKey };
  };
  const read = async (plan: BuildPlan, operation: ProviderOperation) => {
    const { lease, key } = await validateOperation(plan, operation);
    const response = await request(`/v1/jobs/${encodeURIComponent(operation.operationId)}`);
    return decode(plan, response.receipt, lease, key, operation.operationId);
  };
  return {
    async start(plan, lease) {
      await assertPlan(registration, plan, now(), true);
      ensure(
        lease &&
          typeof lease.id === "string" &&
          idPattern.test(lease.id) &&
          positiveInteger(lease.epoch) &&
          validAllocation(lease) &&
          Number.isFinite(Date.parse(lease.expiresAt)) &&
          Date.parse(lease.expiresAt) > now() &&
          Date.parse(lease.expiresAt) <= now() + plan.timeoutSeconds * 1000,
        "invalid_lease",
        "The fleet admission lease must be current, scoped, and bounded by the build timeout.",
      );
      const admittedLease = structuredClone(lease);
      const key = await leaseKey(plan, admittedLease);
      return mutation(async () => {
        const result = await request(
          "/v1/jobs",
          "POST",
          { schemaVersion: 1, plan, lease: admittedLease, idempotencyKey: key },
          key,
        );
        return decode(plan, result.receipt, admittedLease, key);
      });
    },
    read,
    async logs(plan, operation, cursor) {
      const { lease, key } = await validateOperation(plan, operation);
      const response = await request(
        `/v1/jobs/${encodeURIComponent(operation.operationId)}/events${cursorQuery(cursor)}`,
      );
      return {
        operation: decode(plan, response.receipt, lease, key, operation.operationId),
        ...parseLogs(response.logs, redact),
      };
    },
    async cancel(plan, operation) {
      const { lease, key } = await validateOperation(plan, operation);
      return mutation(async () => {
        const response = await request(
          `/v1/jobs/${encodeURIComponent(operation.operationId)}/cancel`,
          "POST",
          {
            planDigest: plan.planDigest,
            leaseId: lease.id,
            epoch: lease.epoch,
            ...(lease.allocation
              ? { allocation: lease.allocation, leaseExpiresAt: lease.expiresAt }
              : {}),
          },
          key + ":cancel",
        );
        return decode(plan, response.receipt, lease, key, operation.operationId);
      });
    },
  };
}
