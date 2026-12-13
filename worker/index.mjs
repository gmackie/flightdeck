/**
 * Flightdeck Builds — Sites ingress and MCP 2026-07-28 adapter.
 *
 * The native BuildDO runtime owns durable records and execution. This module
 * validates bounded requests and forwards them to one operator-configured
 * runtime. It never starts a local process or advances a build during a read.
 */

export const MCP_VERSION = "2026-07-28";
export const SERVER_INFO = {
  name: "flightdeck-builds",
  title: "Flightdeck Builds",
  version: "0.1.0",
};
export const LIMITS = {
  requestBytes: 131072,
  responseBytes: 2097152,
  timeoutMs: 20000,
  targets: 64,
  events: 100,
};
const encoder = new TextEncoder();
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
function hasAsciiControl(value) {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code < 32 || code === 127) return true;
  }
  return false;
}
const canonical = (value) =>
  JSON.stringify(value, (_key, item) =>
    object(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );
export const sha256 = async (value) =>
  "sha256:" +
  [
    ...new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        encoder.encode(typeof value === "string" ? value : canonical(value)),
      ),
    ),
  ]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

const string = (maxLength = 128, extra = {}) => ({
  type: "string",
  minLength: 1,
  maxLength,
  ...extra,
});
const record = (properties = {}, required = Object.keys(properties)) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
const identifier = string(128, { pattern: "^[a-zA-Z0-9][a-zA-Z0-9._:-]*$" });
const digest = string(71, { pattern: "^sha256:[a-f0-9]{64}$" });
const gitOid = string(40, { pattern: "^[a-f0-9]{40}$" });
const keySchema = string(128, { pattern: "^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,127}$" });
const targetSchema = string(512, { pattern: "^(?:@[a-zA-Z0-9_.+-]+)?//[a-zA-Z0-9_./:+*=-]+$" });
const profileSchema = { type: "string", enum: ["balanced", "fast-feedback", "release"] };
const pluginInput = {
  type: "array",
  minItems: 0,
  maxItems: 4,
  uniqueItems: true,
  items: identifier,
};
export const PLAN_INPUT_SCHEMA = record(
  {
    repositoryId: string(160, { pattern: "^[a-zA-Z0-9][a-zA-Z0-9._:-]*$" }),
    revision: string(128),
    treeOid: gitOid,
    manifestDigest: digest,
    targets: {
      type: "array",
      minItems: 1,
      maxItems: LIMITS.targets,
      uniqueItems: true,
      items: targetSchema,
    },
    profileId: profileSchema,
    plugins: pluginInput,
  },
  ["repositoryId", "revision", "targets", "profileId"],
);

// These presets are inspected locally. A connected runtime supplies its own
// versioned defaults and Source resolves the actual build spec before execution.
export const PROFILES = [
  {
    id: "balanced",
    name: "Balanced",
    description: "Build and test selected targets with bounded execution and inspectable outputs.",
    command: "test",
    options: { compilationMode: "fastbuild", remoteDownloadOutputs: "toplevel", keepGoing: true },
    limits: { timeoutSeconds: 1800, maxAttempts: 2 },
  },
  {
    id: "fast-feedback",
    name: "Fast feedback",
    description: "A shorter feedback budget for the selected targets.",
    command: "test",
    options: { compilationMode: "fastbuild", remoteDownloadOutputs: "minimal", keepGoing: true },
    limits: { timeoutSeconds: 900, maxAttempts: 1 },
  },
  {
    id: "release",
    name: "Release",
    description: "Optimized outputs with separately required Verify admission.",
    command: "test",
    options: { compilationMode: "opt", remoteDownloadOutputs: "toplevel", keepGoing: false },
    limits: { timeoutSeconds: 3600, maxAttempts: 1 },
  },
];
export const PLUGINS = [
  {
    id: "bep",
    version: "1",
    name: "Build event evidence",
    description: "Collect Bazel Build Event Protocol evidence from the runner.",
    stage: "evidence",
    required: true,
  },
  {
    id: "profile",
    version: "1",
    name: "Build profile",
    description: "Retain the actual Bazel execution profile for diagnosis.",
    stage: "evidence",
    required: false,
  },
  {
    id: "junit",
    version: "1",
    name: "Test results",
    description: "Collect test reports without turning them into an admission receipt.",
    stage: "evidence",
    required: false,
  },
  {
    id: "artifact-manifest",
    version: "1",
    name: "Artifact manifest",
    description: "Register immutable output digests and their producing inputs.",
    stage: "artifacts",
    required: true,
  },
];

export class ServiceError extends Error {
  constructor(code, message, status = 400, details = undefined) {
    super(message);
    this.name = "ServiceError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}
class RpcError extends Error {
  constructor(code, message, status = 400, data = undefined) {
    super(message);
    this.code = code;
    this.status = status;
    this.data = data;
  }
}
const invalid = (message) => {
  throw new ServiceError("validation_error", message, 400);
};
export function validate(schema, value, path = "input") {
  if (schema.type === "object") {
    if (!object(value)) invalid(`${path} must be an object.`);
    for (const name of schema.required || [])
      if (!own(value, name)) invalid(`${path}.${name} is required.`);
    for (const [name, item] of Object.entries(value)) {
      if (!own(schema.properties || {}, name)) {
        if (schema.additionalProperties === false) invalid(`Unknown field ${path}.${name}.`);
        else continue;
      }
      validate(schema.properties[name], item, `${path}.${name}`);
    }
  } else if (schema.type === "array") {
    if (
      !Array.isArray(value) ||
      value.length < (schema.minItems || 0) ||
      value.length > (schema.maxItems ?? 100)
    )
      invalid(`${path} has an invalid length.`);
    if (schema.uniqueItems && new Set(value.map(canonical)).size !== value.length)
      invalid(`${path} contains duplicates.`);
    value.forEach((item, index) => validate(schema.items, item, `${path}[${index}]`));
  } else if (schema.type === "string") {
    if (
      typeof value !== "string" ||
      value.length < (schema.minLength ?? 0) ||
      value.length > (schema.maxLength ?? 10000) ||
      hasAsciiControl(value) ||
      value !== value.trim()
    )
      invalid(
        `${path} must be a bounded string without surrounding whitespace or control characters.`,
      );
    if (schema.pattern && !new RegExp(schema.pattern).test(value))
      invalid(`${path} has an invalid format.`);
  } else if (schema.type === "integer") {
    if (
      !Number.isSafeInteger(value) ||
      value < (schema.minimum ?? 0) ||
      value > (schema.maximum ?? Number.MAX_SAFE_INTEGER)
    )
      invalid(`${path} must be a bounded integer.`);
  } else if (schema.type === "boolean") {
    if (typeof value !== "boolean") invalid(`${path} must be a boolean.`);
  }
  if (schema.enum && !schema.enum.includes(value)) invalid(`${path} has an unsupported value.`);
}

const idArgs = record({ buildId: identifier });
const eventsArgs = record(
  {
    buildId: identifier,
    after: { type: "integer", minimum: 0 },
    limit: { type: "integer", minimum: 1, maximum: LIMITS.events },
  },
  ["buildId"],
);
const planEnvelopeSchema = record({ plan: { type: "object" }, idempotencyKey: keySchema });
const tool = (name, description, inputSchema, readOnly = true, destructive = false) => ({
  name,
  description,
  inputSchema,
  annotations: {
    readOnlyHint: readOnly,
    destructiveHint: destructive,
    idempotentHint: true,
    openWorldHint: true,
  },
});
export const TOOLS = [
  tool(
    "build_defaults_get",
    "Inspect approved build profiles, plugins and observed native-runtime availability. Configuration alone does not mean execution is ready.",
    record(),
  ),
  tool(
    "build_plan_create",
    "Review a build from exact source inputs and an approved profile. Source verification is explicit; a disconnected draft cannot start a build.",
    PLAN_INPUT_SCHEMA,
  ),
  tool(
    "build_submit",
    "Admit a reviewed, fully resolved plan to the native BuildDO runtime. The result is an accepted build handle, not build completion. Reuse the idempotency key after an uncertain response.",
    planEnvelopeSchema,
    false,
  ),
  tool(
    "builds_list",
    "Read durable builds in the one workspace configured for this Site. No sample records are substituted.",
    record(),
  ),
  tool(
    "build_get",
    "Read one native build, its immutable inputs, current phase and separate verification state.",
    idArgs,
  ),
  tool(
    "build_events_read",
    "Read retained domain events after a numeric build sequence. This is a bounded history tool, not the optional MCP Events extension.",
    eventsArgs,
  ),
  tool(
    "build_cancel",
    "Request cancellation of a build. An acknowledgement does not establish that runner resources have stopped.",
    record({ buildId: identifier, idempotencyKey: keySchema, reason: string(256) }, [
      "buildId",
      "idempotencyKey",
    ]),
    false,
    true,
  ),
  tool(
    "build_retry",
    "Request another fenced attempt in the same BuildDO after a known terminal outcome and confirmed cleanup. The immutable spec and earlier evidence remain retained.",
    record({ buildId: identifier, idempotencyKey: keySchema }),
    false,
  ),
  tool(
    "build_prewarm",
    "Request a bounded prewarm lease for a resolved build spec. Prewarming does not publish artifacts or grant Verify admission.",
    record(
      {
        plan: { type: "object" },
        idempotencyKey: keySchema,
        ttlSeconds: { type: "integer", minimum: 60, maximum: 900 },
      },
      ["plan", "idempotencyKey"],
    ),
    false,
  ),
  tool(
    "build_prewarm_get",
    "Read a native prewarm lease and its observed readiness.",
    record({ prewarmId: identifier }),
  ),
];
const byTool = new Map(TOOLS.map((item) => [item.name, item]));
export const RESOURCES = [
  {
    uri: "flightdeck://builds/defaults",
    name: "Build defaults",
    description: "Profiles, plugins and current connection evidence.",
    mimeType: "application/json",
  },
  {
    uri: "flightdeck://builds/integration",
    name: "Build integration contract",
    description: "Ownership, configured-runtime boundaries and implemented protocol capabilities.",
    mimeType: "application/json",
  },
];
export const RESOURCE_TEMPLATES = [
  {
    uriTemplate: "flightdeck://builds/{buildId}",
    name: "Native build",
    description: "Authoritative build detail from the configured runtime.",
    mimeType: "application/json",
  },
];

const complete = (value) => ({
  resultType: "complete",
  _meta: { "io.modelcontextprotocol/serverInfo": SERVER_INFO },
  ...value,
});
const json = (value, status = 200, headers = {}) =>
  new Response(JSON.stringify(value), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
async function readBoundedJSON(request, maxBytes = LIMITS.requestBytes) {
  if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json"))
    throw new ServiceError("unsupported_media_type", "Use application/json.", 415);
  const stated = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(stated) && stated > maxBytes)
    throw new ServiceError("request_too_large", "Request exceeds the bounded payload size.", 413);
  if (!request.body) invalid("A JSON request body is required.");
  const reader = request.body.getReader(),
    chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ServiceError("request_too_large", "Request exceeds the bounded payload size.", 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new ServiceError("invalid_json", "Request body is not valid UTF-8 JSON.", 400);
  }
}

function runtimeConfig(env) {
  const absent = ["BUILD_RUNTIME_URL", "BUILD_RUNTIME_TOKEN", "BUILD_RUNTIME_WORKSPACE_ID"].filter(
    (name) => typeof env[name] !== "string" || !env[name].trim(),
  );
  if (absent.length) return { configured: false, missingConfiguration: absent };
  let url;
  try {
    url = new URL(env.BUILD_RUNTIME_URL);
  } catch {
    return { configured: false, invalidConfiguration: true };
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(env.BUILD_RUNTIME_WORKSPACE_ID)
  )
    return { configured: false, invalidConfiguration: true };
  return {
    configured: true,
    base: url.href.replace(/\/$/, ""),
    token: env.BUILD_RUNTIME_TOKEN,
    workspaceId: env.BUILD_RUNTIME_WORKSPACE_ID,
  };
}
const noCapabilities = () => ({
  plan: true,
  start: false,
  prewarm: false,
  cancel: false,
  retry: false,
  events: false,
});
const disconnected = (config) => ({
  configured: false,
  status: "not_connected",
  available: false,
  capabilities: noCapabilities(),
  missingConfiguration: config.missingConfiguration || [],
  ...(config.invalidConfiguration ? { invalidConfiguration: true } : {}),
  message: "Connect an authenticated native BuildDO runtime to execute and inspect remote builds.",
});
const secretKey =
  /(?:^|_)(?:token|secret|password|authorization|credential|privatekey|private_key)(?:$|_)/i;
function safeData(value, secrets, depth = 0) {
  if (depth > 24)
    throw new ServiceError(
      "runtime_response_invalid",
      "Native runtime returned a response deeper than the supported schema.",
      502,
    );
  if (typeof value === "string") {
    let result = value;
    for (const secret of secrets) if (secret) result = result.split(secret).join("[redacted]");
    return result;
  }
  if (Array.isArray(value)) return value.map((item) => safeData(item, secrets, depth + 1));
  if (object(value))
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([key]) =>
            !secretKey.test(key) && !/(?:Token|Secret|Password|Credential|PrivateKey)$/.test(key),
        )
        .map(([key, item]) => [key, safeData(item, secrets, depth + 1)]),
    );
  return value;
}
function actorFor(request, env) {
  const owner = request.headers.get("oai-authenticated-user-id");
  if (!owner || owner.length > 256 || hasAsciiControl(owner) || owner.includes(" "))
    throw new ServiceError(
      "authentication_required",
      "Sign in to Flightdeck to access remote builds.",
      401,
    );
  const configuredOwners =
    typeof env.BUILD_RUNTIME_ALLOWED_USER_IDS === "string"
      ? env.BUILD_RUNTIME_ALLOWED_USER_IDS.split(",")
          .map((id) => id.trim())
          .filter(Boolean)
      : [];
  if (configuredOwners.length && !configuredOwners.includes(owner))
    throw new ServiceError(
      "access_denied",
      "This identity is not authorized for the configured build workspace.",
      403,
    );
  return owner;
}
function requireSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin)
    throw new ServiceError(
      "origin_not_allowed",
      "Cross-origin browser access is not allowed.",
      403,
    );
}
const clampMessage = (value, fallback) =>
  typeof value === "string" ? value.slice(0, 1000) : fallback;

/** Shared domain service used by REST, MCP tools and MCP resources. */
export function createOrchestrationService({ env = {}, owner, fetchImpl = globalThis.fetch }) {
  const config = runtimeConfig(env);
  if (!owner)
    throw new ServiceError(
      "authentication_required",
      "An authenticated Sites identity is required.",
      401,
    );
  async function runtime(path, { method = "GET", body, query = {}, mutation = false } = {}) {
    if (!config.configured)
      throw new ServiceError("not_connected", disconnected(config).message, 503, {
        connection: disconnected(config),
      });
    const url = new URL(config.base + path);
    for (const [key, value] of Object.entries(query))
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    const headers = { Accept: "application/json", Authorization: `Bearer ${config.token}` };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let response;
    try {
      response = await fetchImpl(url.href, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: "manual",
        signal: AbortSignal.timeout(LIMITS.timeoutMs),
      });
    } catch {
      throw new ServiceError(
        mutation ? "outcome_unknown" : "runtime_unavailable",
        mutation
          ? "The runtime did not return an acknowledgement. The command may have been accepted; retry only with the same idempotency key or inspect retained builds."
          : "The native build runtime could not be reached.",
        503,
      );
    }
    if (response.status >= 300 && response.status < 400)
      throw new ServiceError(
        "runtime_redirect_rejected",
        "The configured runtime returned an unexpected redirect.",
        502,
      );
    let result;
    try {
      result = await readBoundedJSON(response, LIMITS.responseBytes);
    } catch {
      throw new ServiceError(
        "runtime_response_invalid",
        "The native runtime returned an invalid or oversized response.",
        502,
      );
    }
    if (!object(result))
      throw new ServiceError(
        "runtime_response_invalid",
        "The native runtime returned an unexpected response shape.",
        502,
      );
    result = safeData(result, [config.token]);
    if (!response.ok) {
      const error = object(result.error) ? result.error : {};
      const code =
        typeof error.code === "string" && /^[a-zA-Z0-9_]+$/.test(error.code)
          ? error.code.toLowerCase()
          : "runtime_error";
      const details = object(error.details) ? error.details : undefined;
      throw new ServiceError(
        code,
        clampMessage(error.message, "The native runtime rejected the request."),
        response.status >= 400 && response.status <= 599 ? response.status : 502,
        details,
      );
    }
    return result;
  }
  async function connection() {
    if (!config.configured) return disconnected(config);
    try {
      const result = await runtime("/v1/capabilities");
      const qualificationMode = result.qualificationMode === true;
      if (
        result.schemaVersion !== 1 ||
        result.workspaceId !== config.workspaceId ||
        !object(result.capabilities) ||
        typeof result.available !== "boolean" ||
        typeof result.adaptersConfigured !== "boolean" ||
        typeof result.executionQualified !== "boolean" ||
        (result.available &&
          (!result.adaptersConfigured ||
            (!result.executionQualified &&
              !(qualificationMode && result.executionEnabled === true))))
      )
        throw new ServiceError(
          "runtime_response_invalid",
          "The runtime capabilities do not match the configured workspace or execution qualification contract.",
          502,
        );
      const capabilities = noCapabilities();
      const available =
        result.available &&
        (!qualificationMode || env.BUILD_RUNTIME_ALLOW_QUALIFICATION === "true");
      for (const key of Object.keys(capabilities))
        capabilities[key] = result.capabilities[key] === true;
      if (!available) {
        capabilities.start = false;
        capabilities.prewarm = false;
        capabilities.retry = false;
      }
      const missingAdapters = Array.isArray(result.missingAdapters)
        ? result.missingAdapters.filter((item) => typeof item === "string").slice(0, 20)
        : [];
      return {
        configured: true,
        status: qualificationMode
          ? available
            ? "qualification"
            : "qualification_disabled"
          : result.available
            ? "connected"
            : missingAdapters.length
              ? "adapters_missing"
              : result.executionQualified === false
                ? "execution_disabled"
                : "runtime_unavailable",
        available,
        adaptersConfigured: result.adaptersConfigured === true,
        executionQualified: result.executionQualified === true,
        qualificationMode,
        workspaceId: config.workspaceId,
        capabilities,
        missingAdapters,
      };
    } catch (error) {
      return {
        configured: true,
        status: "runtime_unavailable",
        available: false,
        capabilities: noCapabilities(),
        message: error instanceof ServiceError ? error.message : "Native runtime unavailable.",
      };
    }
  }
  async function requireCapability(name) {
    const state = await connection();
    if (!config.configured)
      throw new ServiceError("not_connected", state.message, 503, { connection: state });
    if (!state.capabilities[name])
      throw new ServiceError(
        state.status === "adapters_missing"
          ? "adapter_unavailable"
          : state.status === "execution_disabled"
            ? "execution_not_enabled"
            : "runtime_unavailable",
        `The native runtime has not confirmed ${name} availability.`,
        503,
        { connection: state },
      );
    return state;
  }
  async function defaults() {
    const state = await connection();
    let profiles = PROFILES,
      plugins = PLUGINS,
      defaultsSource = "bundled-presets";
    let sourceLimits = {
      files: 512,
      totalBytes: 4 * 1024 * 1024,
      fileBytes: 256 * 1024,
      utf8Only: true,
      requireComplete: true,
    };
    if (config.configured && state.status !== "runtime_unavailable") {
      try {
        const remote = await runtime("/v1/defaults");
        if (Array.isArray(remote.profiles) && Array.isArray(remote.plugins)) {
          profiles = remote.profiles.map((profile) => ({
            ...PROFILES.find((item) => item.id === profile.id),
            ...profile,
            name: profile.name || profile.label || profile.id,
          }));
          plugins = remote.plugins.map((plugin) => ({
            ...PLUGINS.find((item) => item.id === plugin.id),
            ...plugin,
            name: plugin.name || PLUGINS.find((item) => item.id === plugin.id)?.name || plugin.id,
          }));
          if (object(remote.sourceLimits)) sourceLimits = remote.sourceLimits;
          defaultsSource = "native-runtime";
        }
      } catch {
        /* Local preset inspection remains useful; execution stays gated. */
      }
    }
    return {
      ok: true,
      schemaVersion: 1,
      profiles,
      plugins,
      defaultProfileId: "balanced",
      defaultTargets: ["//..."],
      defaultPlugins: PLUGINS.map((item) => item.id),
      sourceLimits,
      defaultsSource,
      defaultsVerified: defaultsSource === "native-runtime",
      defaultsNote:
        defaultsSource === "native-runtime"
          ? "Presets observed from the configured runtime; Source still resolves each exact build spec."
          : "Bundled provisional presets. Native runtime defaults and immutable build inputs have not been observed.",
      connection: state,
      ownership: { source: "Source", execution: "Flightdeck BuildDO", verification: "Verify" },
      mcp: { protocolVersion: MCP_VERSION, extensions: [], endpoint: "/mcp" },
    };
  }
  async function plan(input) {
    validate(PLAN_INPUT_SCHEMA, input);
    if (
      input.targets.some((target) =>
        target.split("/").some((part) => part === "." || part === ".."),
      )
    )
      invalid("Targets cannot contain path traversal.");
    if ((input.plugins || []).some((id) => !PLUGINS.some((plugin) => plugin.id === id)))
      invalid("Choose only the listed builtin evidence plugins.");
    const normalized = {
      repositoryId: input.repositoryId,
      revision: /^[a-fA-F0-9]{40}$/.test(input.revision)
        ? input.revision.toLowerCase()
        : input.revision,
      ...(input.treeOid ? { treeOid: input.treeOid } : {}),
      ...(input.manifestDigest ? { manifestDigest: input.manifestDigest } : {}),
      targets: [...input.targets].sort(),
      profileId: input.profileId,
      plugins: [...(input.plugins || PLUGINS.map((item) => item.id))].sort(),
    };
    const requestedSpec = {
      source: {
        repositoryId: normalized.repositoryId,
        revision: normalized.revision,
        ...(normalized.treeOid ? { treeOid: normalized.treeOid } : {}),
        ...(normalized.manifestDigest ? { manifestDigest: normalized.manifestDigest } : {}),
      },
      targets: normalized.targets,
      profileId: normalized.profileId,
      plugins: normalized.plugins,
    };
    const requestDigest = await sha256(requestedSpec),
      state = await connection();
    let resolved = { ready: false, spec: null, specDigest: null, blockers: [], warnings: [] };
    if (!/^[a-f0-9]{40}$/.test(normalized.revision))
      resolved.blockers.push({
        code: "immutable_revision_required",
        message:
          "Use the full 40-character source commit. This planner does not resolve a branch name locally.",
      });
    if (config.configured && !resolved.blockers.length) {
      try {
        resolved = await runtime("/v1/plans", {
          method: "POST",
          body: { workspaceId: config.workspaceId, spec: requestedSpec },
        });
      } catch (error) {
        resolved = {
          ready: false,
          spec: null,
          specDigest: null,
          blockers: [{ code: error.code || "runtime_unavailable", message: error.message }],
          warnings: [],
        };
      }
    } else if (!config.configured)
      resolved.blockers.push({
        code: "not_connected",
        message:
          "Connect the native runtime so Source can verify the snapshot and resolve the immutable recipe and toolchain.",
      });
    if (typeof resolved.ready !== "boolean")
      throw new ServiceError(
        "runtime_response_invalid",
        "The native planner omitted a boolean readiness result.",
        502,
      );
    let ready = resolved.ready === true && object(resolved.spec);
    if (resolved.spec) {
      validateResolvedSpec(resolved.spec);
      if ((await sha256(resolved.spec)) !== resolved.specDigest)
        throw new ServiceError(
          "runtime_response_invalid",
          "The resolved build spec does not match its native digest.",
          502,
        );
      if (
        resolved.spec.source.repositoryId !== normalized.repositoryId ||
        resolved.spec.source.revision !== normalized.revision ||
        canonical([...resolved.spec.targets].sort()) !== canonical(normalized.targets) ||
        resolved.spec.profileId !== normalized.profileId
      )
        throw new ServiceError(
          "runtime_response_invalid",
          "The resolved build spec does not match the reviewed inputs.",
          502,
        );
      if (
        (normalized.treeOid && resolved.spec.source.treeOid !== normalized.treeOid) ||
        (normalized.manifestDigest &&
          resolved.spec.source.manifestDigest !== normalized.manifestDigest)
      )
        throw new ServiceError(
          "runtime_response_invalid",
          "The resolved source snapshot differs from the supplied tree or manifest digest.",
          502,
        );
      if (
        canonical(resolved.spec.plugins.map((plugin) => plugin.id).sort()) !==
        canonical(normalized.plugins)
      )
        throw new ServiceError(
          "runtime_response_invalid",
          "The resolved plugin set differs from the requested selection.",
          502,
        );
    } else ready = false;
    const profile = PROFILES.find((item) => item.id === normalized.profileId);
    const value = {
      id: "plan_" + (resolved.specDigest || requestDigest).slice(7, 31),
      digest: resolved.specDigest || requestDigest,
      digestKind: resolved.specDigest ? "resolved-build-spec" : "requested-inputs",
      requestDigest,
      specDigest: resolved.specDigest || null,
      input: normalized,
      repositoryId: normalized.repositoryId,
      revision: normalized.revision,
      treeOid: resolved.spec?.source?.treeOid || normalized.treeOid || null,
      manifestDigest: resolved.spec?.source?.manifestDigest || normalized.manifestDigest || null,
      targets: normalized.targets,
      profileId: normalized.profileId,
      plugins: resolved.spec?.plugins || normalized.plugins,
      spec: resolved.spec || null,
      effective: resolved.spec
        ? {
            command: resolved.spec.command,
            options: resolved.spec.options,
            limits: resolved.spec.limits,
            bazelVersion: resolved.spec.bazelVersion,
            toolchainImageDigest: resolved.spec.toolchainImageDigest,
            recipeDigest: resolved.spec.recipeDigest,
            configurationDigest: resolved.spec.configurationDigest,
          }
        : {
            command: profile.command,
            options: profile.options,
            limits: profile.limits,
            bazelVersion: null,
            toolchainImageDigest: null,
          },
      source: {
        status: resolved.spec && resolved.ready === true ? "verified" : "unverified",
        authority: "Source",
        ...resolved.spec?.source,
      },
      ready,
      blockers: Array.isArray(resolved.blockers) ? resolved.blockers : [],
      warnings: Array.isArray(resolved.warnings) ? resolved.warnings : [],
      provenance: {
        kind: resolved.spec ? "source-resolved-plan" : "local-request-review",
        executionStarted: false,
        verifyAdmission: "not_requested",
      },
    };
    if (!ready && !value.blockers.length)
      value.blockers.push({
        code: "execution_unavailable",
        message: "Execution adapters have not reported readiness.",
      });
    return { ok: true, plan: value, connection: state };
  }
  async function checkedPlan(value) {
    if (!object(value) || !object(value.spec) || typeof value.specDigest !== "string")
      invalid("A fully resolved plan with spec and specDigest is required.");
    validateResolvedSpec(value.spec);
    validate(digest, value.specDigest, "plan.specDigest");
    if ((await sha256(value.spec)) !== value.specDigest)
      throw new ServiceError(
        "plan_changed",
        "The submitted spec differs from its reviewed digest. Review a new plan.",
        409,
      );
    return value.spec;
  }
  function checkBuild(build, expectedId) {
    if (
      !object(build) ||
      build.workspaceId !== config.workspaceId ||
      typeof build.id !== "string" ||
      (expectedId && build.id !== expectedId) ||
      !Number.isSafeInteger(build.revision) ||
      build.revision < 0 ||
      !["queued", "preparing", "running", "collecting", "finished"].includes(build.phase) ||
      ![null, "succeeded", "failed", "cancelled", "timed_out", "infra_error"].includes(
        build.outcome,
      ) ||
      !Array.isArray(build.attempts)
    )
      throw new ServiceError(
        "runtime_response_invalid",
        "The native build response does not match the requested workspace, identity or lifecycle.",
        502,
      );
    validate(identifier, build.id, "runtime.buildId");
    if (build.status !== (build.outcome || build.phase))
      throw new ServiceError(
        "runtime_response_invalid",
        "The native build response contains inconsistent status fields.",
        502,
      );
    return build;
  }
  function checkResult(name, result, args) {
    if (["build_submit", "build_get", "build_cancel", "build_retry"].includes(name))
      checkBuild(result.build, name === "build_submit" ? undefined : args.buildId);
    if (name === "builds_list") {
      if (!Array.isArray(result.builds) || result.builds.length > 100)
        throw new ServiceError(
          "runtime_response_invalid",
          "The native build list exceeded its supported shape or page size.",
          502,
        );
      result.builds.forEach((build) => checkBuild(build));
    }
    if (name === "build_events_read") {
      const after = args.after ?? 0;
      if (
        !Array.isArray(result.events) ||
        result.events.length > (args.limit ?? 100) ||
        !Number.isSafeInteger(result.earliestSequence) ||
        !Number.isSafeInteger(result.latestSequence) ||
        !Number.isSafeInteger(result.nextSequence) ||
        result.earliestSequence < 0 ||
        result.latestSequence < 0 ||
        result.nextSequence < after
      )
        throw new ServiceError(
          "runtime_response_invalid",
          "The native event history returned an invalid page.",
          502,
        );
      let last = after;
      for (const event of result.events) {
        if (
          !object(event) ||
          event.buildId !== args.buildId ||
          event.workspaceId !== config.workspaceId ||
          !Number.isSafeInteger(event.sequence) ||
          event.sequence <= last ||
          event.sequence > result.latestSequence
        )
          throw new ServiceError(
            "runtime_response_invalid",
            "The native event history changed scope or sequence order.",
            502,
          );
        last = event.sequence;
      }
      if (last !== result.nextSequence)
        throw new ServiceError(
          "runtime_response_invalid",
          "The native event cursor does not match the returned history page.",
          502,
        );
    }
    if (name === "build_prewarm" || name === "build_prewarm_get") {
      if (
        !object(result.prewarm) ||
        result.prewarm.workspaceId !== config.workspaceId ||
        typeof result.prewarm.id !== "string" ||
        (name === "build_prewarm_get" && result.prewarm.id !== args.prewarmId) ||
        !["preparing", "ready", "failed", "expired"].includes(result.prewarm.status)
      )
        throw new ServiceError(
          "runtime_response_invalid",
          "The native prewarm response does not match the requested workspace or lease.",
          502,
        );
    }
    return result;
  }
  const withWorkspace = (body) => ({ ...body, workspaceId: config.workspaceId });
  async function execute(name, args = {}) {
    const definition = byTool.get(name);
    if (!definition) throw new ServiceError("tool_not_found", "Unknown build tool.", 404);
    validate(definition.inputSchema, args, "arguments");
    if (name === "build_defaults_get") return defaults();
    if (name === "build_plan_create") return plan(args);
    if (name === "build_submit" || name === "build_prewarm") {
      const state = await requireCapability(name === "build_submit" ? "start" : "prewarm");
      const spec = await checkedPlan(args.plan);
      const result = await runtime(name === "build_submit" ? "/v1/builds" : "/v1/prewarm", {
        method: "POST",
        mutation: true,
        body: withWorkspace({
          idempotencyKey: args.idempotencyKey,
          spec,
          ...(args.ttlSeconds ? { ttlSeconds: args.ttlSeconds } : {}),
        }),
      });
      checkResult(name, result, args);
      return { ok: true, ...result, connection: state };
    }
    if (name === "build_cancel" || name === "build_retry") {
      const action = name === "build_cancel" ? "cancel" : "retry",
        state = await requireCapability(action);
      const result = await runtime(`/v1/builds/${encodeURIComponent(args.buildId)}/${action}`, {
        method: "POST",
        mutation: true,
        body: withWorkspace({
          idempotencyKey: args.idempotencyKey,
          ...(action === "cancel" ? { reason: args.reason || "Requested from Flightdeck" } : {}),
        }),
      });
      checkResult(name, result, args);
      return { ok: true, ...result, connection: state };
    }
    let path;
    const query = { workspaceId: config.workspaceId };
    if (name === "builds_list") path = "/v1/builds";
    if (name === "build_get") path = `/v1/builds/${encodeURIComponent(args.buildId)}`;
    if (name === "build_events_read") {
      path = `/v1/builds/${encodeURIComponent(args.buildId)}/events`;
      query.after = args.after ?? 0;
      query.limit = args.limit ?? 100;
    }
    if (name === "build_prewarm_get") path = `/v1/prewarm/${encodeURIComponent(args.prewarmId)}`;
    const result = await runtime(path, { query });
    checkResult(name, result, args);
    if (name === "build_events_read" && Number.isSafeInteger(result.earliestSequence)) {
      result.truncated = (args.after ?? 0) < result.earliestSequence - 1;
      result.resyncRequired = result.truncated;
    }
    return { ok: true, ...result, connection: await connection() };
  }
  async function resource(uri) {
    if (uri === "flightdeck://builds/defaults") return defaults();
    if (uri === "flightdeck://builds/integration")
      return {
        ok: true,
        schemaVersion: 1,
        protocolVersion: MCP_VERSION,
        implemented: [
          "server/discover",
          "tools/list",
          "tools/call",
          "resources/list",
          "resources/templates/list",
          "resources/read",
          "ping",
        ],
        extensions: [],
        identity:
          "Sites authenticated identity; optional operator allowlist; one fixed native workspace",
        ownership: {
          Source:
            "Immutable source snapshots; build compatibility adapter must be connected separately",
          Flightdeck:
            "Immutable recipe/toolchain registry, BuildDO lifecycle, execution and artifact provenance",
          Verify: "Exact-subject evidence and admission receipts",
        },
        runtime: await connection(),
        semantics: {
          submit: "Durable admission, not completion",
          retry: "Another fenced attempt in the same BuildDO after confirmed cleanup",
          cancel: "Requested until runner termination is observed",
          eventHistory: "Domain sequence replay via build_events_read; reads do not drive builds",
          prewarm: "A bounded lease, not build success or verification",
        },
        nextCapabilities: [
          "Negotiated Tasks V2 when durable protocol-task storage is implemented",
          "Optional Beta Events extension after conformance verification",
          "MCP Apps HTML resource after a host bridge is implemented",
        ],
      };
    const match = /^flightdeck:\/\/builds\/([a-zA-Z0-9][a-zA-Z0-9._:-]{0,127})$/.exec(uri);
    if (match) return execute("build_get", { buildId: match[1] });
    throw new ServiceError("resource_not_found", "Unknown or inaccessible build resource.", 404);
  }
  return { execute, resource, connection, defaults, plan };
}

const resolvedSpecSchema = record({
  schemaVersion: { type: "integer", enum: [1] },
  source: record({
    repositoryId: string(160, { pattern: "^[a-zA-Z0-9][a-zA-Z0-9._:-]*$" }),
    revision: gitOid,
    treeOid: gitOid,
    manifestDigest: digest,
    complete: { type: "boolean", enum: [true] },
    fileCount: { type: "integer", minimum: 1, maximum: 512 },
    totalBytes: { type: "integer", minimum: 1, maximum: 4 * 1024 * 1024 },
  }),
  command: { type: "string", enum: ["build", "test"] },
  targets: {
    type: "array",
    minItems: 1,
    maxItems: LIMITS.targets,
    uniqueItems: true,
    items: targetSchema,
  },
  profileId: profileSchema,
  bazelVersion: string(64, { pattern: "^[0-9]+[.][0-9]+[.][0-9]+$" }),
  toolchainImageDigest: digest,
  recipeDigest: digest,
  configurationDigest: digest,
  plugins: {
    type: "array",
    minItems: 0,
    maxItems: 4,
    items: record({ id: identifier, version: string(64) }),
  },
  options: record({
    compilationMode: { type: "string", enum: ["fastbuild", "dbg", "opt"] },
    remoteDownloadOutputs: { type: "string", enum: ["minimal", "toplevel", "all"] },
    keepGoing: { type: "boolean" },
  }),
  limits: record({
    timeoutSeconds: { type: "integer", minimum: 30, maximum: 7200 },
    maxAttempts: { type: "integer", minimum: 1, maximum: 5 },
  }),
});
export function validateResolvedSpec(spec) {
  validate(resolvedSpecSchema, spec, "spec");
  if (
    spec.targets.some((target) => target.split("/").some((part) => part === "." || part === ".."))
  )
    invalid("Targets cannot contain path traversal.");
  if (
    new Set(spec.plugins.map((plugin) => plugin.id)).size !== spec.plugins.length ||
    spec.plugins.some(
      (plugin) =>
        !PLUGINS.some(
          (approved) => approved.id === plugin.id && approved.version === plugin.version,
        ),
    )
  )
    invalid("The resolved spec contains duplicate or unregistered plugin revisions.");
}

function headerValue(request, name) {
  const value = request.headers.get(name);
  if (value?.startsWith("=?base64?") && value.endsWith("?=")) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(
        Uint8Array.from(atob(value.slice(9, -2)), (character) => character.charCodeAt(0)),
      );
    } catch {
      throw new RpcError(-32020, `Malformed ${name} header.`);
    }
  }
  return value;
}
function validateRpc(request, rpc) {
  if (
    !object(rpc) ||
    rpc.jsonrpc !== "2.0" ||
    typeof rpc.method !== "string" ||
    rpc.method.length > 100 ||
    !object(rpc.params)
  )
    throw new RpcError(-32600, "Expected one JSON-RPC 2.0 request with params.");
  if (!((typeof rpc.id === "string" && rpc.id.length <= 256) || Number.isSafeInteger(rpc.id)))
    throw new RpcError(-32600, "A string or integer request ID is required.");
  if (rpc.method === "initialize")
    throw new RpcError(
      -32022,
      "Use MCP 2026-07-28 per-request metadata and server/discover. Legacy initialization is unsupported.",
      400,
      { supported: [MCP_VERSION] },
    );
  const meta = rpc.params._meta;
  if (!object(meta)) throw new RpcError(-32602, "Per-request _meta is required.");
  const version = meta["io.modelcontextprotocol/protocolVersion"];
  if (typeof version !== "string")
    throw new RpcError(-32602, "Per-request protocolVersion is required.");
  if (version !== MCP_VERSION)
    throw new RpcError(-32022, "Unsupported protocol version.", 400, {
      requested: version ?? null,
      supported: [MCP_VERSION],
    });
  const client = meta["io.modelcontextprotocol/clientInfo"];
  if (!object(meta["io.modelcontextprotocol/clientCapabilities"]))
    throw new RpcError(-32602, "Per-request clientCapabilities is required.");
  if (
    client !== undefined &&
    (!object(client) ||
      typeof client.name !== "string" ||
      !client.name ||
      client.name.length > 256 ||
      typeof client.version !== "string" ||
      !client.version ||
      client.version.length > 128 ||
      hasAsciiControl(client.name + client.version))
  )
    throw new RpcError(-32602, "Optional clientInfo must contain a bounded name and version.");
  const mirrors = [
    ["MCP-Protocol-Version", version],
    ["Mcp-Method", rpc.method],
  ];
  if (rpc.method === "tools/call") mirrors.push(["Mcp-Name", rpc.params.name]);
  if (rpc.method === "resources/read") mirrors.push(["Mcp-Name", rpc.params.uri]);
  for (const [name, value] of mirrors)
    if (typeof value !== "string" || headerValue(request, name) !== value)
      throw new RpcError(-32020, `${name} must match its request body field.`);
}
function paramsOnly(params, keys) {
  for (const key of Object.keys(params))
    if (key !== "_meta" && !keys.includes(key))
      throw new RpcError(-32602, `Unknown parameter ${key}.`);
}
function errorBody(error) {
  return {
    ok: false,
    error: {
      code: error instanceof ServiceError ? error.code : "internal_error",
      message:
        error instanceof ServiceError ? error.message : "The request could not be completed.",
      ...(error instanceof ServiceError && error.details ? { details: error.details } : {}),
    },
    ...(error.details?.connection ? { connection: error.details.connection } : {}),
  };
}
async function mcp(request, env, ctx, dependencies) {
  if (request.method !== "POST")
    return json({ error: "Use POST for the stateless MCP endpoint." }, 405, { Allow: "POST" });
  let rpc;
  try {
    requireSameOrigin(request);
    rpc = await readBoundedJSON(request);
    validateRpc(request, rpc);
    const params = rpc.params,
      metadata = { ttlMs: 0, cacheScope: "private" };
    let result;
    if (rpc.method === "server/discover") {
      paramsOnly(params, []);
      result = complete({
        ...metadata,
        supportedVersions: [MCP_VERSION],
        capabilities: { tools: {}, resources: {} },
        instructions:
          "Flightdeck orchestrates remote Bazel builds through its native BuildDO runtime. Source owns immutable inputs; Verify owns acceptance. Inspect build_defaults_get availability, review build_plan_create, and submit only a ready resolved plan with an idempotency key. A build handle acknowledges admission, not completion. Read status and retained events. Tasks, Events, Apps and subscriptions are not advertised in this increment.",
      });
    } else if (rpc.method === "tools/list") {
      paramsOnly(params, ["cursor"]);
      if (params.cursor) throw new RpcError(-32602, "The bounded catalog has no additional page.");
      result = complete({ ...metadata, tools: TOOLS });
    } else if (rpc.method === "resources/list") {
      paramsOnly(params, ["cursor"]);
      if (params.cursor) throw new RpcError(-32602, "The bounded catalog has no additional page.");
      result = complete({ ...metadata, resources: RESOURCES });
    } else if (rpc.method === "resources/templates/list") {
      paramsOnly(params, ["cursor"]);
      if (params.cursor) throw new RpcError(-32602, "The bounded catalog has no additional page.");
      result = complete({ ...metadata, resourceTemplates: RESOURCE_TEMPLATES });
    } else if (rpc.method === "ping") {
      paramsOnly(params, []);
      result = complete({});
    } else if (rpc.method === "tools/call" || rpc.method === "resources/read") {
      const owner = actorFor(request, env),
        service = createOrchestrationService({
          env,
          owner,
          ...dependencies,
        });
      if (rpc.method === "tools/call") {
        paramsOnly(params, ["name", "arguments"]);
        if (!byTool.has(params.name)) throw new RpcError(-32602, "Unknown tool name.");
        validate(byTool.get(params.name).inputSchema, params.arguments ?? {}, "arguments");
        try {
          const data = await service.execute(params.name, params.arguments ?? {});
          result = complete({
            content: [{ type: "text", text: JSON.stringify(data) }],
            structuredContent: data,
            isError: false,
          });
        } catch (error) {
          if (!(error instanceof ServiceError)) throw error;
          const data = errorBody(error);
          result = complete({
            content: [{ type: "text", text: error.message }],
            structuredContent: data,
            isError: true,
          });
        }
      } else {
        paramsOnly(params, ["uri"]);
        if (typeof params.uri !== "string" || params.uri.length > 400)
          throw new RpcError(-32602, "A bounded resource URI is required.");
        let data;
        try {
          data = await service.resource(params.uri);
        } catch (error) {
          if (error instanceof ServiceError && error.status === 404)
            throw new RpcError(-32602, "Unknown or inaccessible build resource.");
          throw error;
        }
        result = complete({
          ...metadata,
          contents: [{ uri: params.uri, mimeType: "application/json", text: JSON.stringify(data) }],
        });
      }
    } else
      throw new RpcError(
        -32601,
        "Method not found. This server implements MCP 2026-07-28 core tools and resources; optional extensions are unavailable.",
        404,
      );
    return json({ jsonrpc: "2.0", id: rpc.id, result }, 200, {
      "MCP-Protocol-Version": MCP_VERSION,
    });
  } catch (error) {
    const known = error instanceof RpcError || error instanceof ServiceError;
    const code =
      error instanceof RpcError
        ? error.code
        : error.code === "invalid_json"
          ? -32700
          : error.code === "validation_error"
            ? -32602
            : -32603;
    return json(
      {
        jsonrpc: "2.0",
        ...(typeof rpc?.id === "string" || Number.isSafeInteger(rpc?.id) ? { id: rpc.id } : {}),
        error: {
          code,
          message: known ? error.message : "Internal server error.",
          ...(error instanceof RpcError && error.data
            ? { data: error.data }
            : error instanceof ServiceError
              ? { data: { serviceCode: error.code, ...error.details } }
              : {}),
        },
      },
      known ? error.status : 500,
      { "MCP-Protocol-Version": MCP_VERSION },
    );
  }
}

function queryInteger(url, name, defaultValue, maximum = Number.MAX_SAFE_INTEGER) {
  const raw = url.searchParams.get(name);
  if (raw === null) return defaultValue;
  if (!/^(0|[1-9][0-9]*)$/.test(raw)) invalid(`${name} must be a non-negative integer.`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value > maximum)
    invalid(`${name} exceeds its supported range.`);
  return value;
}
/** Returns null for all non-build routes, preserving the existing cockpit. */
export async function handleRequest(request, env = {}, ctx = {}, dependencies = {}) {
  const url = new URL(request.url),
    path = url.pathname.replace(/\/$/, "") || "/";
  if (path === "/mcp") return mcp(request, env, ctx, dependencies);
  if (
    !(
      path === "/api/builds" ||
      path.startsWith("/api/builds/") ||
      path === "/api/prewarm" ||
      path.startsWith("/api/prewarm/")
    )
  )
    return null;
  try {
    requireSameOrigin(request);
    const owner = actorFor(request, env),
      service = createOrchestrationService({ env, owner, ...dependencies });
    let name,
      args = {},
      allowedMethod = "GET";
    if (path === "/api/builds/defaults") name = "build_defaults_get";
    else if (path === "/api/builds/plan") {
      name = "build_plan_create";
      allowedMethod = "POST";
    } else if (path === "/api/builds") {
      name = request.method === "POST" ? "build_submit" : "builds_list";
      allowedMethod = request.method === "POST" ? "POST" : "GET";
    } else if (path === "/api/prewarm") {
      name = "build_prewarm";
      allowedMethod = "POST";
    } else {
      const build =
        /^\/api\/builds\/([a-zA-Z0-9][a-zA-Z0-9._:-]{0,127})(?:\/(events|cancel|retry))?$/.exec(
          path,
        );
      const prewarm = /^\/api\/prewarm\/([a-zA-Z0-9][a-zA-Z0-9._:-]{0,127})$/.exec(path);
      if (build) {
        args.buildId = build[1];
        const action = build[2];
        if (action === "events") {
          name = "build_events_read";
          args.after = queryInteger(url, "after", 0);
          args.limit = queryInteger(url, "limit", 100, LIMITS.events);
        } else if (action === "cancel" || action === "retry") {
          name = "build_" + action;
          allowedMethod = "POST";
        } else name = "build_get";
      } else if (prewarm) {
        name = "build_prewarm_get";
        args.prewarmId = prewarm[1];
      } else throw new ServiceError("route_not_found", "Unknown build API route.", 404);
    }
    if (request.method !== allowedMethod)
      return json(
        { ok: false, error: { code: "method_not_allowed", message: `Use ${allowedMethod}.` } },
        405,
        { Allow: allowedMethod },
      );
    const allowedQuery = name === "build_events_read" ? ["after", "limit"] : [];
    for (const key of url.searchParams.keys())
      if (!allowedQuery.includes(key)) invalid(`Unknown query parameter ${key}.`);
    if (allowedMethod === "POST") {
      const body = await readBoundedJSON(request);
      if (!object(body)) invalid("The JSON body must be an object.");
      if (own(body, "buildId")) invalid("buildId belongs in the route.");
      args = { ...body, ...args };
    }
    const result = await service.execute(name, args);
    return json(
      result,
      name === "build_submit" || name === "build_retry" || name === "build_prewarm" ? 202 : 200,
    );
  } catch (error) {
    return json(errorBody(error), error instanceof ServiceError ? error.status : 500);
  }
}

export function createSiteWorker(serveAsset, dependencies = {}) {
  return {
    async fetch(request, env = {}, ctx = {}) {
      const response = await handleRequest(request, env, ctx, dependencies);
      if (response) return response;
      if (typeof serveAsset === "function") return serveAsset(request, env, ctx);
      return new Response("Not found", { status: 404 });
    },
  };
}

export default createSiteWorker();
