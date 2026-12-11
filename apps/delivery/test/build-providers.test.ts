import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  type BuildFetcher,
  type BuildPlan,
  BuildProviderError,
  type BuildRequest,
  type CloudflareBuildsRegistration,
  createCloudflareBuildsAdapter,
  createPrivateFleetAdapter,
  describeBuildProvider,
  digestCloudflareTrigger,
  type FleetLease,
  type FleetProfile,
  type PrivateFleetRegistration,
  planBuild,
} from "../src/build-providers.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const h = (letter: string) => "sha256:" + letter.repeat(64);
const CF_TOKEN = "cf-secret-that-must-not-appear-in-results";
const FLEET_GRANT = "fleet-grant-that-must-not-appear-in-results";
const UUID = "12345678-1234-1234-1234-123456789abc";
const TRIGGER = "22345678-1234-1234-1234-123456789abc";
const ACCOUNT = "a".repeat(32);
const TAG = "b".repeat(32);
function response(result: unknown) {
  return Response.json({ success: true, errors: [], messages: [], result });
}
type Reply = Response | Error | ((request: Request) => Promise<Response> | Response);
function recording(...replies: Reply[]) {
  const requests: Request[] = [];
  const fetcher: BuildFetcher = {
    async fetch(request) {
      requests.push(request.clone());
      const next = replies.shift();
      assert.ok(next, "No unplanned provider request is allowed");
      if (next instanceof Error) throw next;
      return typeof next === "function" ? next(request) : next;
    },
  };
  return { requests, fetcher };
}
function trigger(deployCommand = "npx --no-install wrangler versions upload") {
  return {
    trigger_uuid: TRIGGER,
    external_script_id: TAG,
    modified_on: "2026-12-10T10:00:00Z",
    build_command: "npm ci && npm run build",
    deploy_command: deployCommand,
    root_directory: "/",
    build_token_uuid: "candidate-token-reference",
    build_caching_enabled: true,
    branch_includes: ["main"],
    branch_excludes: [],
    path_includes: ["*"],
    path_excludes: [],
    repo_connection: {
      provider_type: "github",
      provider_account_name: "gmackie",
      repo_id: "42",
      repo_name: "runway",
      repo_connection_uuid: "repository-connection-reference",
    },
  };
}
async function cloudflare(deployCommand?: string) {
  const review = trigger(deployCommand);
  const registration: CloudflareBuildsRegistration = {
    id: "cf-candidate",
    kind: "cloudflare-builds",
    accountPlan: "paid",
    workspaceId: "acme",
    projectId: "runway",
    configurationDigest: h("c"),
    source: { authority: "github", repositoryId: "42" },
    capabilities: {
      profiles: ["worker"],
      platforms: ["linux-x64"],
      maxCpu: 4,
      maxMemoryMiB: 7629,
      maxDiskMiB: 19073,
      maxTimeoutSeconds: 1200,
    },
    effects: "candidate-only",
    accountId: ACCOUNT,
    workerTag: TAG,
    triggerId: TRIGGER,
    reviewedTriggerDigest: await digestCloudflareTrigger(review),
    candidateIsolation: "isolated-target",
    scm: { provider: "github", repositoryId: "42", owner: "gmackie", repository: "runway" },
  };
  const request: BuildRequest = {
    providerId: registration.id,
    workspaceId: "acme",
    projectId: "runway",
    buildId: "build-1",
    attemptId: "attempt-1",
    configurationDigest: registration.configurationDigest,
    source: {
      authority: "github",
      repositoryId: "42",
      revision: "d".repeat(40),
      treeDigest: h("e"),
    },
    profile: "worker",
    platform: "linux-x64",
    cpu: 2,
    memoryMiB: 4096,
    diskMiB: 10240,
    timeoutSeconds: 600,
    targets: [],
  };
  const plan = await planBuild(registration, request, NOW);
  const build = (status = "running", outcome: unknown = null) => ({
    build_uuid: UUID,
    status,
    build_outcome: outcome,
    trigger: { trigger_uuid: TRIGGER, external_script_id: TAG },
    build_trigger_metadata: {
      commit_hash: plan.source.revision,
      provider_type: "github",
      provider_account_name: "gmackie",
      repo_name: "runway",
      environment_variables: { SECRET_TOKEN: CF_TOKEN },
    },
  });
  return { registration, request, plan, review, build };
}
async function fleet() {
  const registration: PrivateFleetRegistration = {
    id: "linux-private",
    kind: "private-fleet",
    workspaceId: "acme",
    projectId: "runway",
    configurationDigest: h("f"),
    source: { authority: "source", repositoryId: "source-repo-1" },
    capabilities: {
      profiles: ["bazel", "native"],
      platforms: ["linux-x64", "darwin-arm64"],
      maxCpu: 32,
      maxMemoryMiB: 131072,
      maxDiskMiB: 1024000,
      maxTimeoutSeconds: 7200,
    },
    effects: "candidate-only",
    gatewayOrigin: "https://fleet.internal",
    fleet: {
      hosting: "hetzner",
      nodeNetwork: "tailscale",
      controlTransport: "outbound-agent",
      protocol: "runway-fleet-v1",
      scheduler: "runway",
      admission: "open",
      lane: "general-container",
      executionDriver: "bazel-driver",
      isolation: "sandboxed",
      toolchainDigest: h("a"),
      poolId: "hetzner-ci",
      poolRevision: h("b"),
      ownershipEpoch: 2,
    },
  };
  const request: BuildRequest = {
    providerId: registration.id,
    workspaceId: "acme",
    projectId: "runway",
    buildId: "build-2",
    attemptId: "attempt-1",
    configurationDigest: registration.configurationDigest,
    source: {
      authority: "source",
      repositoryId: "source-repo-1",
      revision: "d".repeat(40),
      treeDigest: h("e"),
    },
    profile: "bazel",
    platform: "linux-x64",
    cpu: 16,
    memoryMiB: 32768,
    diskMiB: 102400,
    timeoutSeconds: 3600,
    targets: ["//apps:all"],
  };
  const plan = await planBuild(registration, request, NOW);
  const lease: FleetLease = {
    id: "lease-2",
    epoch: 4,
    expiresAt: new Date(NOW + 60000).toISOString(),
    allocation: {
      poolId: "hetzner-ci",
      poolRevision: h("b"),
      ownershipEpoch: 2,
      nodeId: "node-1",
      slotId: "slot-1",
    },
  };
  return { registration, request, plan, lease };
}
function fleetReceipt(plan: BuildPlan, lease: FleetLease, key: string, state = "running") {
  return {
    providerId: plan.providerId,
    workspaceId: plan.workspaceId,
    projectId: plan.projectId,
    buildId: plan.buildId,
    attemptId: plan.attemptId,
    planDigest: plan.planDigest,
    configurationDigest: plan.configurationDigest,
    sourceRevision: plan.source.revision,
    effects: "candidate-only",
    leaseId: lease.id,
    epoch: lease.epoch,
    ...(lease.allocation ? { allocation: lease.allocation, leaseExpiresAt: lease.expiresAt } : {}),
    idempotencyKey: key,
    operationId: "job-123",
    state,
  };
}
function errorCode(code: string, effect = "none") {
  return (error: unknown) =>
    error instanceof BuildProviderError &&
    error.code === code &&
    error.effect === effect &&
    !error.message.includes(CF_TOKEN) &&
    !error.message.includes(FLEET_GRANT);
}

test("legacy and restricted Hetzner pools remain inspectable but cannot admit new builds", async () => {
  const { registration, request, plan, lease } = await fleet();
  const cases: Array<[Partial<FleetProfile> | undefined, string]> = [
    [undefined, "fleet_profile_required"],
    [{ protocol: "forgejo-actions", scheduler: "forgegraph" }, "fleet_protocol_unqualified"],
    [{ protocol: "forgegraph-native", scheduler: "forgegraph" }, "fleet_protocol_unqualified"],
    [{ scheduler: "forgegraph" }, "fleet_ownership_unavailable"],
    [{ admission: "draining" }, "fleet_ownership_unavailable"],
    [{ admission: "closed" }, "fleet_ownership_unavailable"],
    [{ lane: "database-serial" }, "fleet_lane_restricted"],
    [{ lane: "production-host" }, "fleet_lane_restricted"],
    [{ isolation: "unqualified" }, "fleet_execution_unqualified"],
    [{ toolchainDigest: null }, "fleet_execution_unqualified"],
    [{ executionDriver: "legacy" }, "fleet_execution_unqualified"],
    [{ executionDriver: "container" }, "capability_mismatch"],
  ];
  for (const [patch, code] of cases) {
    const changed = {
      ...registration,
      fleet: patch ? { ...registration.fleet!, ...patch } : undefined,
    };
    assert.equal(describeBuildProvider(changed, NOW).connection, "unqualified");
    await assert.rejects(planBuild(changed, request, NOW), errorCode(code));
    const recorded = recording();
    await assert.rejects(
      createPrivateFleetAdapter(changed, {
        binding: recorded.fetcher,
        grant: FLEET_GRANT,
        now: () => NOW,
      }).start(plan, lease),
      errorCode(code),
    );
    assert.equal(recorded.requests.length, 0);
  }
});

test("fleet pool, transport, driver and ownership drift are bound even when the review digest is reused", async () => {
  const { registration, request, plan } = await fleet();
  const patches: Partial<FleetProfile>[] = [
    { hosting: "other" },
    { nodeNetwork: "private-network" },
    { controlTransport: "cloudflare-vpc" },
    { executionDriver: "bazel-reapi" },
    { toolchainDigest: h("c") },
    { poolId: "different-pool" },
    { poolRevision: h("c") },
    { ownershipEpoch: 3 },
  ];
  for (const patch of patches) {
    const changed = { ...registration, fleet: { ...registration.fleet!, ...patch } };
    const revised = await planBuild(changed, request, NOW);
    assert.equal(revised.configurationDigest, plan.configurationDigest);
    assert.notEqual(revised.registrationDigest, plan.registrationDigest);
    assert.notEqual(revised.planDigest, plan.planDigest);
  }
  for (const value of [["hetzner"], { value: "hetzner" }]) {
    const malformed = { ...registration, fleet: { ...registration.fleet!, hosting: value } };
    assert.throws(
      () => describeBuildProvider(malformed as unknown as PrivateFleetRegistration),
      errorCode("unsafe_provider_configuration"),
    );
  }
});

test("a profiled lease binds physical allocation and accepted expiry; stale ownership cannot dispatch", async () => {
  const { registration, plan, lease } = await fleet();
  const recorded = recording();
  const adapter = createPrivateFleetAdapter(registration, {
    binding: recorded.fetcher,
    grant: FLEET_GRANT,
    now: () => NOW,
  });
  for (const allocation of [
    undefined,
    { ...lease.allocation!, ownershipEpoch: 1 },
    { ...lease.allocation!, poolId: "another-pool" },
    { ...lease.allocation!, poolRevision: h("c") },
    { ...lease.allocation!, nodeId: "" },
    { ...lease.allocation!, slotId: "" },
  ])
    await assert.rejects(adapter.start(plan, { ...lease, allocation }), errorCode("invalid_lease"));
  assert.equal(recorded.requests.length, 0);
  for (const patch of [
    { allocation: { ...lease.allocation!, nodeId: "different-node" } },
    { allocation: { ...lease.allocation!, slotId: "different-slot" } },
    { allocation: { ...lease.allocation!, ownershipEpoch: 1 } },
    { leaseExpiresAt: new Date(NOW + 90000).toISOString() },
  ]) {
    const wrong = recording(async (request) => {
      const body = (await request.json()) as { idempotencyKey: string };
      return Response.json({
        receipt: { ...fleetReceipt(plan, lease, body.idempotencyKey), ...patch },
      });
    });
    await assert.rejects(
      createPrivateFleetAdapter(registration, {
        binding: wrong.fetcher,
        grant: FLEET_GRANT,
        now: () => NOW,
      }).start(plan, lease),
      errorCode("outcome_unknown", "unknown"),
    );
    assert.equal(wrong.requests.length, 1);
  }
});

test("an accepted fleet attempt can be cancelled from its saved profile after lease expiry and pool changes", async () => {
  const { registration, request, plan, lease } = await fleet();
  const saved = structuredClone(registration);
  let key = "";
  let now = NOW;
  const recorded = recording(
    async (request) => {
      key = ((await request.json()) as { idempotencyKey: string }).idempotencyKey;
      return Response.json({ receipt: fleetReceipt(plan, lease, key) });
    },
    async (request) => {
      const body = (await request.json()) as { allocation: unknown; leaseExpiresAt: string };
      assert.deepEqual(body.allocation, lease.allocation);
      assert.equal(body.leaseExpiresAt, lease.expiresAt);
      return Response.json({ receipt: fleetReceipt(plan, lease, key, "cancelled") });
    },
  );
  const adapter = createPrivateFleetAdapter(saved, {
    binding: recorded.fetcher,
    grant: FLEET_GRANT,
    now: () => now,
  });
  const operation = await adapter.start(plan, lease);
  now += 60001;
  registration.fleet = {
    ...registration.fleet!,
    admission: "draining",
    ownershipEpoch: 3,
    poolRevision: h("c"),
  };
  await assert.rejects(
    planBuild(registration, request, now),
    errorCode("fleet_ownership_unavailable"),
  );
  await assert.rejects(
    adapter.cancel(plan, {
      ...operation,
      lease: { ...lease, expiresAt: new Date(now + 1000).toISOString() },
    }),
    errorCode("operation_scope_mismatch"),
  );
  const cancelled = await adapter.cancel(plan, operation);
  assert.equal(cancelled.state, "cancelled");
  assert.deepEqual(cancelled.lease, lease);
  assert.equal(recorded.requests.length, 2);
});

test("planning binds source, tenant, configuration and capabilities without credentials or dispatch", async () => {
  const { registration, request, plan } = await cloudflare();
  assert.equal(plan.effects, "candidate-only");
  assert.equal(plan.verification, "required");
  assert.equal(plan.promotion, "separate");
  assert.match(plan.planDigest, /^sha256:[a-f0-9]{64}$/);
  assert.match(plan.registrationDigest, /^sha256:[a-f0-9]{64}$/);
  assert.deepEqual(await planBuild(registration, structuredClone(request), NOW), plan);
  const decorated = {
    ...registration,
    token: CF_TOKEN,
    source: { ...registration.source, secret: CF_TOKEN },
  };
  assert.ok(!JSON.stringify(describeBuildProvider(decorated, NOW)).includes(CF_TOKEN));
  assert.deepEqual(
    await planBuild(decorated, request, NOW),
    plan,
    "Credential values are excluded from registration and plan identities",
  );
  assert.equal(describeBuildProvider(registration, NOW).connection, "unqualified");
  await assert.rejects(
    planBuild(registration, { ...request, workspaceId: "different" }, NOW),
    errorCode("scope_mismatch"),
  );
  await assert.rejects(
    planBuild(registration, { ...request, configurationDigest: h("a") }, NOW),
    errorCode("configuration_mismatch"),
  );
  await assert.rejects(
    planBuild(registration, { ...request, source: { ...request.source, revision: "main" } }, NOW),
    errorCode("source_mismatch"),
  );
  await assert.rejects(
    planBuild(
      registration,
      {
        ...request,
        source: { ...request.source, revision: [request.source.revision] },
      } as unknown as BuildRequest,
      NOW,
    ),
    errorCode("source_mismatch"),
  );
  await assert.rejects(
    planBuild(
      registration,
      { ...request, source: { ...request.source, repositoryId: "other-repo" } },
      NOW,
    ),
    errorCode("source_mismatch"),
  );
  for (const patch of [
    { cpu: 5 },
    { memoryMiB: 7630 },
    { diskMiB: 19074 },
    { timeoutSeconds: 1201 },
    { cpu: 0.5 },
  ])
    await assert.rejects(
      planBuild(registration, { ...request, ...patch }, NOW),
      errorCode("resource_limit"),
    );
  await assert.rejects(
    planBuild(registration, { ...request, platform: "darwin-arm64" }, NOW),
    errorCode("capability_mismatch"),
  );
  await assert.rejects(
    planBuild(registration, { ...request, profile: "bazel", targets: ["//..."] }, NOW),
    errorCode("capability_mismatch"),
  );
  await assert.rejects(
    planBuild(registration, { ...request, token: CF_TOKEN } as BuildRequest, NOW),
    errorCode("invalid_build_request"),
  );
});

test("managed capacity uses decimal GB bounds and the qualified free or paid account profile", async () => {
  const { registration, request } = await cloudflare();
  const free: CloudflareBuildsRegistration = {
    ...registration,
    accountPlan: "free",
    capabilities: { ...registration.capabilities, maxCpu: 2 },
  };
  assert.equal(
    (await planBuild(free, { ...request, memoryMiB: 7629, diskMiB: 19073 }, NOW)).cpu,
    2,
  );
  await assert.rejects(planBuild(free, { ...request, cpu: 3 }, NOW), errorCode("resource_limit"));
  for (const patch of [{ maxCpu: 3 }, { maxMemoryMiB: 7630 }, { maxDiskMiB: 19074 }]) {
    await assert.rejects(
      planBuild({ ...free, capabilities: { ...free.capabilities, ...patch } }, request, NOW),
      errorCode("unsafe_provider_configuration"),
    );
  }
  await assert.rejects(
    planBuild(
      { ...registration, accountPlan: undefined } as unknown as CloudflareBuildsRegistration,
      request,
      NOW,
    ),
    errorCode("unsafe_provider_configuration"),
  );
});

test("actual Cloudflare routing, review, source and capability changes invalidate the immutable registration", async () => {
  const { registration, request, plan } = await cloudflare();
  const changes: Partial<CloudflareBuildsRegistration>[] = [
    { accountId: "f".repeat(32) },
    { workerTag: "e".repeat(32) },
    { triggerId: "32345678-1234-1234-1234-123456789abc" },
    { reviewedTriggerDigest: h("a") },
    { scm: { ...registration.scm, owner: "different-owner" } },
    { scm: { ...registration.scm, repository: "different-name" } },
    { capabilities: { ...registration.capabilities, maxCpu: 3 } },
    { accountPlan: "free", capabilities: { ...registration.capabilities, maxCpu: 2 } },
  ];
  for (const change of changes) {
    const changed = { ...registration, ...change };
    const revised = await planBuild(changed, request, NOW);
    assert.equal(revised.configurationDigest, plan.configurationDigest);
    assert.notEqual(revised.registrationDigest, plan.registrationDigest);
    assert.notEqual(revised.planDigest, plan.planDigest);
    const recorded = recording();
    await assert.rejects(
      createCloudflareBuildsAdapter(changed, {
        token: CF_TOKEN,
        fetcher: recorded.fetcher,
        now: () => NOW,
      }).start(plan),
      errorCode("plan_mismatch"),
    );
    assert.equal(recorded.requests.length, 0);
  }
  const changedSource: CloudflareBuildsRegistration = {
    ...registration,
    source: { authority: "gitlab", repositoryId: "different-repo" },
    scm: { ...registration.scm, provider: "gitlab", repositoryId: "different-repo" },
  };
  assert.notEqual(
    (
      await planBuild(
        changedSource,
        { ...request, source: { ...request.source, ...changedSource.source } },
        NOW,
      )
    ).registrationDigest,
    plan.registrationDigest,
  );
});

test("managed Source mirrors require a live exact-destination authorization", async () => {
  const { registration, request } = await cloudflare();
  const mirror = {
    ...registration,
    source: { authority: "source" as const, repositoryId: "source-repo-1" },
  };
  const mirroredRequest = { ...request, source: { ...request.source, ...mirror.source } };
  await assert.rejects(
    planBuild(mirror, mirroredRequest, NOW),
    errorCode("source_mirror_not_authorized"),
  );
  const authorization = {
    id: "approved-mirror-1",
    sourceAuthority: "source" as const,
    sourceRepositoryId: "source-repo-1",
    destination: `${ACCOUNT}:github:42`,
    expiresAt: new Date(NOW + 60000).toISOString(),
  };
  assert.equal(
    (await planBuild({ ...mirror, mirrorAuthorization: authorization }, mirroredRequest, NOW))
      .source.authority,
    "source",
  );
  await assert.rejects(
    planBuild(
      { ...mirror, mirrorAuthorization: { ...authorization, destination: `${ACCOUNT}:github:99` } },
      mirroredRequest,
      NOW,
    ),
    errorCode("source_mirror_not_authorized"),
  );
  await assert.rejects(
    planBuild(
      {
        ...mirror,
        mirrorAuthorization: { ...authorization, expiresAt: new Date(NOW).toISOString() },
      },
      mirroredRequest,
      NOW,
    ),
    errorCode("source_mirror_not_authorized"),
  );
});

test("expired mirror admission blocks new starts but preserves scoped read, logs and cancel with current credentials", async () => {
  const { registration, request, review, build } = await cloudflare();
  const mirror: CloudflareBuildsRegistration = {
    ...registration,
    source: { authority: "source", repositoryId: "source-repo-1" },
    mirrorAuthorization: {
      id: "approved-mirror-1",
      sourceAuthority: "source",
      sourceRepositoryId: "source-repo-1",
      destination: `${ACCOUNT}:github:42`,
      expiresAt: new Date(NOW + 60000).toISOString(),
    },
  };
  const mirroredRequest = { ...request, source: { ...request.source, ...mirror.source } };
  const plan = await planBuild(mirror, mirroredRequest, NOW);
  let currentTime = NOW;
  const admitted = recording(response([review]), response(build()));
  const adapter = createCloudflareBuildsAdapter(mirror, {
    token: CF_TOKEN,
    fetcher: admitted.fetcher,
    now: () => currentTime,
  });
  const operation = await adapter.start(plan);
  currentTime += 60001;
  await assert.rejects(
    planBuild(mirror, mirroredRequest, currentTime),
    errorCode("source_mirror_not_authorized"),
  );
  await assert.rejects(adapter.start(plan), errorCode("source_mirror_not_authorized"));
  assert.equal(admitted.requests.length, 2);

  const currentToken = "rotated-current-machine-credential";
  const observed = recording(
    response(build()),
    response(build()),
    response({ cursor: null, truncated: false, lines: [[1, "still running"]] }),
    response(build()),
    response({ build_uuid: UUID }),
    response(build("stopped", "cancelled")),
  );
  const reconciler = createCloudflareBuildsAdapter(mirror, {
    token: currentToken,
    fetcher: observed.fetcher,
    now: () => currentTime,
  });
  assert.equal((await reconciler.read(plan, operation)).state, "running");
  assert.equal((await reconciler.logs(plan, operation)).lines[0]!.message, "still running");
  assert.equal((await reconciler.cancel(plan, operation)).state, "cancelled");
  assert.ok(
    observed.requests.every((r) => r.headers.get("authorization") === `Bearer ${currentToken}`),
  );
  const renewed = {
    ...mirror,
    mirrorAuthorization: {
      ...mirror.mirrorAuthorization!,
      expiresAt: new Date(currentTime + 60000).toISOString(),
    },
  };
  const revised = await planBuild(renewed, mirroredRequest, currentTime);
  assert.notEqual(
    revised.registrationDigest,
    plan.registrationDigest,
    "Reconciliation requires the original registration snapshot, including its old admission grant",
  );
  const noDispatch = recording();
  await assert.rejects(
    createCloudflareBuildsAdapter(renewed, {
      token: currentToken,
      fetcher: noDispatch.fetcher,
      now: () => currentTime,
    }).read(plan, operation),
    errorCode("plan_mismatch"),
  );
  await assert.rejects(
    createCloudflareBuildsAdapter(mirror, {
      token: "",
      fetcher: noDispatch.fetcher,
      now: () => currentTime,
    }).read(plan, operation),
    errorCode("provider_not_configured"),
  );
  assert.equal(noDispatch.requests.length, 0);
});

test("Cloudflare adapter uses exact reviewed trigger, commit-only start, log cursor and cancellation paths", async () => {
  const { registration, plan, review, build } = await cloudflare();
  const recorded = recording(
    response([review]),
    response(build()),
    response(build()),
    response(build()),
    response({
      cursor: "next-cursor",
      truncated: false,
      lines: [
        [1796904000, `Authorization: Bearer ${CF_TOKEN}`],
        [1796904001, "done"],
      ],
    }),
    response(build()),
    response({ build_uuid: UUID, build_outcome: "cancelled" }),
    response(build("stopped", "cancelled")),
  );
  const adapter = createCloudflareBuildsAdapter(registration, {
    token: CF_TOKEN,
    fetcher: recorded.fetcher,
    now: () => NOW,
  });
  const started = await adapter.start(plan);
  assert.equal(started.state, "running");
  assert.equal((await adapter.read(plan, started)).operationId, UUID);
  const logs = await adapter.logs(plan, started, "a/b+c");
  assert.ok(!JSON.stringify(logs).includes(CF_TOKEN));
  assert.match(logs.lines[0]!.message, /REDACTED/);
  assert.equal((await adapter.cancel(plan, started)).state, "cancelled");
  const prefix = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/builds`;
  assert.deepEqual(
    recorded.requests.map((r) => [r.method, r.url]),
    [
      ["GET", `${prefix}/workers/${TAG}/triggers`],
      ["POST", `${prefix}/triggers/${TRIGGER}/builds`],
      ["GET", `${prefix}/builds/${UUID}`],
      ["GET", `${prefix}/builds/${UUID}`],
      ["GET", `${prefix}/builds/${UUID}/logs?cursor=a%2Fb%2Bc`],
      ["GET", `${prefix}/builds/${UUID}`],
      ["PUT", `${prefix}/builds/${UUID}/cancel`],
      ["GET", `${prefix}/builds/${UUID}`],
    ],
  );
  assert.deepEqual(await recorded.requests[1]!.json(), { commit_hash: plan.source.revision });
  assert.ok(
    recorded.requests.every(
      (r) => r.redirect === "manual" && r.headers.get("authorization") === `Bearer ${CF_TOKEN}`,
    ),
  );
  assert.ok(!JSON.stringify(started).includes(CF_TOKEN));
  assert.equal(started.promotion, "separate");
});

test("managed provider refuses production commands and config drift before any mutation", async () => {
  for (const command of [
    "npx wrangler deploy",
    "npx wrangler versions upload && npx wrangler deploy",
    "npm run upload",
  ]) {
    const { registration, plan, review } = await cloudflare(command);
    const recorded = recording(response([review]));
    await assert.rejects(
      createCloudflareBuildsAdapter(registration, {
        token: CF_TOKEN,
        fetcher: recorded.fetcher,
        now: () => NOW,
      }).start(plan),
      errorCode("unsafe_provider_configuration"),
    );
    assert.equal(recorded.requests.length, 1);
    assert.equal(recorded.requests[0]!.method, "GET");
  }
  const { registration, plan, review } = await cloudflare();
  const changed = recording(response([{ ...review, root_directory: "/other-app" }]));
  await assert.rejects(
    createCloudflareBuildsAdapter(registration, {
      token: CF_TOKEN,
      fetcher: changed.fetcher,
      now: () => NOW,
    }).start(plan),
    errorCode("configuration_mismatch"),
  );
  assert.equal(changed.requests.length, 1);
});

test("managed start never retries an ambiguous acknowledgement or accepts a mismatched build", async () => {
  const { registration, plan, review, build } = await cloudflare();
  const wrong = build();
  wrong.build_trigger_metadata.commit_hash = "f".repeat(40);
  for (const reply of [
    new Error(CF_TOKEN),
    new Response("bad upstream", { status: 502 }),
    response(wrong),
    Response.json({ success: false, errors: [{ message: CF_TOKEN }] }),
  ]) {
    const recorded = recording(response([review]), reply);
    await assert.rejects(
      createCloudflareBuildsAdapter(registration, {
        token: CF_TOKEN,
        fetcher: recorded.fetcher,
        now: () => NOW,
      }).start(plan),
      errorCode("outcome_unknown", "unknown"),
    );
    assert.equal(recorded.requests.length, 2);
    assert.equal(recorded.requests.filter((r) => r.method === "POST").length, 1);
  }
});

test("managed observations fail closed on unfamiliar terminal values and reject wrong operation identity", async () => {
  const { registration, plan, review, build } = await cloudflare();
  const wrong = build();
  wrong.trigger.external_script_id = "c".repeat(32);
  const recorded = recording(
    response([review]),
    response(build()),
    response(build("stopped", "new-provider-outcome")),
    response(wrong),
  );
  const adapter = createCloudflareBuildsAdapter(registration, {
    token: CF_TOKEN,
    fetcher: recorded.fetcher,
    now: () => NOW,
  });
  const operation = await adapter.start(plan);
  const unknown = await adapter.read(plan, operation);
  assert.equal(unknown.state, "outcome_unknown");
  assert.equal(unknown.terminal, false);
  await assert.rejects(adapter.read(plan, operation), errorCode("provider_identity_mismatch"));
  const count = recorded.requests.length;
  await assert.rejects(
    adapter.read(plan, { ...operation, attemptId: "other-attempt" }),
    errorCode("operation_scope_mismatch"),
  );
  await assert.rejects(
    adapter.read({ ...plan, source: { ...plan.source, revision: "f".repeat(40) } }, operation),
    errorCode("plan_mismatch"),
  );
  assert.equal(recorded.requests.length, count);
});

test("Cloudflare malformed state arrays, objects and prototype names never become success or callable state", async () => {
  const { registration, plan, review, build } = await cloudflare();
  const malformed = [
    build("stopped", ["success"]),
    build("stopped", { toString: "success" }),
    build("stopped", "toString"),
    build("stopped", "__proto__"),
    build("stopped", "constructor"),
    { ...build(), status: ["running"] },
    { ...build(), status: { value: "running" } },
  ];
  const recorded = recording(response([review]), response(build()), ...malformed.map(response));
  const adapter = createCloudflareBuildsAdapter(registration, {
    token: CF_TOKEN,
    fetcher: recorded.fetcher,
    now: () => NOW,
  });
  const operation = await adapter.start(plan);
  for (const _ of malformed) {
    const observed = await adapter.read(plan, operation);
    assert.equal(observed.state, "outcome_unknown");
    assert.equal(observed.terminal, false);
    assert.equal(typeof observed.state, "string");
  }
});

test("provider responses are bounded and secrets never leak through errors or cursors", async () => {
  const { registration, plan, review, build } = await cloudflare();
  const tooLarge = recording(Response.json({ payload: "x".repeat(140000) }));
  await assert.rejects(
    createCloudflareBuildsAdapter(registration, {
      token: CF_TOKEN,
      fetcher: tooLarge.fetcher,
      now: () => NOW,
    }).start(plan),
    errorCode("response_limit"),
  );
  const recorded = recording(
    response([review]),
    response(build()),
    response(build()),
    response({ cursor: CF_TOKEN, truncated: false, lines: [] }),
  );
  const adapter = createCloudflareBuildsAdapter(registration, {
    token: CF_TOKEN,
    fetcher: recorded.fetcher,
    now: () => NOW,
  });
  const operation = await adapter.start(plan);
  await assert.rejects(adapter.logs(plan, operation), errorCode("invalid_provider_response"));
});

test("private fleet uses only the configured binding and scopes leases, commands, events and receipts", async () => {
  const { registration, plan, lease } = await fleet();
  let key = "";
  const recorded = recording(
    async (request) => {
      const body = (await request.json()) as {
        plan: BuildPlan;
        lease: FleetLease;
        idempotencyKey: string;
      };
      assert.deepEqual(body.plan, plan);
      assert.deepEqual(body.lease, lease);
      key = body.idempotencyKey;
      assert.equal(request.headers.get("idempotency-key"), key);
      assert.ok(!JSON.stringify(body).includes(FLEET_GRANT));
      return Response.json({ receipt: fleetReceipt(plan, lease, key) });
    },
    () => Response.json({ receipt: fleetReceipt(plan, lease, key) }),
    () =>
      Response.json({
        receipt: fleetReceipt(plan, lease, key),
        logs: { cursor: null, truncated: false, lines: [[1, `PRIVATE_TOKEN=${FLEET_GRANT}`]] },
      }),
    (request) => {
      assert.equal(request.headers.get("idempotency-key"), key + ":cancel");
      return Response.json({ receipt: fleetReceipt(plan, lease, key, "cancelled") });
    },
  );
  const adapter = createPrivateFleetAdapter(registration, {
    grant: FLEET_GRANT,
    binding: recorded.fetcher,
    now: () => NOW,
  });
  const operation = await adapter.start(plan, lease);
  assert.equal((await adapter.read(plan, operation)).operationId, "job-123");
  const logs = await adapter.logs(plan, operation, "offset/1");
  assert.ok(!JSON.stringify(logs).includes(FLEET_GRANT));
  const cancelled = await adapter.cancel(plan, operation);
  assert.equal(cancelled.state, "cancelled");
  assert.deepEqual(
    recorded.requests.map((r) => [r.method, r.url]),
    [
      ["POST", "https://fleet.internal/v1/jobs"],
      ["GET", "https://fleet.internal/v1/jobs/job-123"],
      ["GET", "https://fleet.internal/v1/jobs/job-123/events?cursor=offset%2F1"],
      ["POST", "https://fleet.internal/v1/jobs/job-123/cancel"],
    ],
  );
  assert.ok(
    recorded.requests.every(
      (r) => r.headers.get("authorization") === `Bearer ${FLEET_GRANT}` && r.redirect === "manual",
    ),
  );
  assert.equal(cancelled.verification, "required");
  assert.equal(cancelled.promotion, "separate");
});

test("fleet gateway drift changes the plan even if the declared digest is reused; adapters pin their registration snapshot", async () => {
  const { registration, request, plan, lease } = await fleet();
  const original = recording(async (request) => {
    const body = (await request.json()) as { idempotencyKey: string };
    return Response.json({ receipt: fleetReceipt(plan, lease, body.idempotencyKey) });
  });
  const pinned = createPrivateFleetAdapter(registration, {
    grant: FLEET_GRANT,
    binding: original.fetcher,
    now: () => NOW,
  });
  registration.gatewayOrigin = "https://different-fleet.internal";
  const operation = await pinned.start(plan, lease);
  assert.equal(original.requests[0]!.url, "https://fleet.internal/v1/jobs");
  const revised = await planBuild(registration, request, NOW);
  assert.equal(revised.configurationDigest, plan.configurationDigest);
  assert.notEqual(revised.registrationDigest, plan.registrationDigest);
  assert.notEqual(revised.planDigest, plan.planDigest);
  const recorded = recording();
  const changed = createPrivateFleetAdapter(registration, {
    grant: FLEET_GRANT,
    binding: recorded.fetcher,
    now: () => NOW,
  });
  await assert.rejects(changed.start(plan, lease), errorCode("plan_mismatch"));
  await assert.rejects(changed.read(plan, operation), errorCode("plan_mismatch"));
  await assert.rejects(changed.logs(plan, operation), errorCode("plan_mismatch"));
  await assert.rejects(changed.cancel(plan, operation), errorCode("plan_mismatch"));
  assert.equal(recorded.requests.length, 0);
});

test("fleet state observations require literal strings and fail closed for arrays and prototype names", async () => {
  const { registration, plan, lease } = await fleet();
  let key = "";
  const malformed: unknown[] = [
    ["succeeded"],
    ["running"],
    { value: "succeeded" },
    "toString",
    "__proto__",
    "constructor",
    null,
  ];
  const recorded = recording(
    async (request) => {
      const body = (await request.json()) as { idempotencyKey: string };
      key = body.idempotencyKey;
      return Response.json({ receipt: fleetReceipt(plan, lease, key) });
    },
    ...malformed.map(
      (state) => () => Response.json({ receipt: { ...fleetReceipt(plan, lease, key), state } }),
    ),
  );
  const adapter = createPrivateFleetAdapter(registration, {
    grant: FLEET_GRANT,
    binding: recorded.fetcher,
    now: () => NOW,
  });
  const operation = await adapter.start(plan, lease);
  for (const _ of malformed) {
    const observed = await adapter.read(plan, operation);
    assert.equal(observed.state, "outcome_unknown");
    assert.equal(observed.terminal, false);
    assert.equal(typeof observed.state, "string");
  }
});

test("fleet start rejects expired leases and unsafe origins without dispatch", async () => {
  const { registration, plan, lease } = await fleet();
  const recorded = recording();
  const adapter = createPrivateFleetAdapter(registration, {
    grant: FLEET_GRANT,
    binding: recorded.fetcher,
    now: () => NOW,
  });
  for (const invalid of [
    undefined,
    { ...lease, epoch: 0 },
    { ...lease, expiresAt: new Date(NOW).toISOString() },
    { ...lease, expiresAt: new Date(NOW + 7200000).toISOString() },
  ])
    await assert.rejects(adapter.start(plan, invalid), errorCode("invalid_lease"));
  for (const gatewayOrigin of [
    "http://fleet.internal",
    "https://token@fleet.internal",
    "https://fleet.internal/path",
    "https://fleet.internal?token=x",
  ])
    await assert.rejects(
      createPrivateFleetAdapter(
        { ...registration, gatewayOrigin },
        { grant: FLEET_GRANT, binding: recorded.fetcher, now: () => NOW },
      ).start(plan, lease),
      errorCode("unsafe_provider_configuration"),
    );
  assert.equal(recorded.requests.length, 0);
});

test("fleet ambiguous mutations are not retried; cross-tenant and stale lease receipts cannot advance state", async () => {
  const { registration, plan, lease } = await fleet();
  for (const patch of [
    { workspaceId: "different" },
    { epoch: 3 },
    { sourceRevision: "f".repeat(40) },
    { effects: "production" },
  ]) {
    const recorded = recording(async (request) => {
      const body = (await request.json()) as { idempotencyKey: string };
      return Response.json({
        receipt: { ...fleetReceipt(plan, lease, body.idempotencyKey), ...patch },
      });
    });
    await assert.rejects(
      createPrivateFleetAdapter(registration, {
        grant: FLEET_GRANT,
        binding: recorded.fetcher,
        now: () => NOW,
      }).start(plan, lease),
      errorCode("outcome_unknown", "unknown"),
    );
    assert.equal(recorded.requests.length, 1);
  }
  const lost = recording(new Error(FLEET_GRANT));
  await assert.rejects(
    createPrivateFleetAdapter(registration, {
      grant: FLEET_GRANT,
      binding: lost.fetcher,
      now: () => NOW,
    }).start(plan, lease),
    errorCode("outcome_unknown", "unknown"),
  );
  assert.equal(lost.requests.length, 1);
});

test("fleet command identity is stable for one attempt and changes for a new lease epoch", async () => {
  const { registration, plan, lease } = await fleet();
  const keys: string[] = [];
  const reply = async (request: Request) => {
    const body = (await request.json()) as { lease: FleetLease; idempotencyKey: string };
    keys.push(body.idempotencyKey);
    return Response.json({
      receipt: fleetReceipt(plan, body.lease, body.idempotencyKey, "succeeded"),
    });
  };
  const recorded = recording(reply, reply, reply);
  const adapter = createPrivateFleetAdapter(registration, {
    grant: FLEET_GRANT,
    binding: recorded.fetcher,
    now: () => NOW,
  });
  const first = await adapter.start(plan, lease);
  await adapter.start(plan, lease);
  await adapter.start(plan, { ...lease, epoch: 5 });
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[0], keys[2]);
  assert.equal(first.state, "succeeded");
  assert.equal(first.verification, "required");
  assert.equal(first.promotion, "separate");
});
