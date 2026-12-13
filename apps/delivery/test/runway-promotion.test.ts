import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { digest } from "../../../packages/delivery/src/hash.ts";
import {
  openApprovalDecision,
  type RunwayClearanceRecord,
} from "../../../packages/delivery/src/openapproval.ts";
import { publishPlan } from "../../../packages/delivery/src/plan.ts";
import {
  applyCommand,
  clearanceSubject,
  startFlight,
} from "../../../packages/delivery/src/runtime.ts";
import type { Verdict } from "../../../packages/delivery/src/types.ts";
import { promoteRunway } from "../scripts/promote-runway.mjs";

const workspaceId = "00000000-0000-4000-8000-000000000001";
const specification = "00000000-0000-4000-8000-000000000002";
const now = 1_800_000_000_000;
const hash = (c: string) => "sha256:" + c.repeat(64);
const actor = { issuer: "https://id.test", subject: "operator" };
const stage = "registered-stage";
const prod = "registered-prod";
const stageVersion = "00000000-0000-4000-8000-000000000003";
const prodVersion = "00000000-0000-4000-8000-000000000004";
const production = "https://runway.gmac.io";
const staging = "https://runway-delivery-staging.gmac.workers.dev";

// Use the real command reducer to create a staging receipt and production clearance.
async function flight() {
  const plan = await publishPlan({
    id: "runway-launch",
    workspaceId,
    name: "Runway",
    maxConcurrentLegs: 1,
    legs: [stage, prod].map((environmentId, i) => ({
      id: i ? "promote" : "stage",
      name: environmentId,
      kind: "deploy",
      environmentId,
      dependsOn: i ? ["stage"] : [],
      requiredChecks: ["ci"],
      maxAttempts: 1,
      adapter: { id: "fixture", revision: "v1" },
      clearance: {
        mode: i ? "manual" : "auto",
        maxAgeSeconds: 300,
        policyRevision: hash("a"),
        requiredApprovals: i,
      },
    })),
  });
  const env = {
    GITHUB_SERVER_URL: "https://git.forgegraf.com",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REPOSITORY: "gmackie/flightdeck",
    GITHUB_REF: "refs/heads/main",
    GITHUB_SHA: "d".repeat(40),
    RUNWAY_FLIGHT_ID: "test-flight",
    RUNWAY_WORKSPACE_ID: workspaceId,
    RUNWAY_SPECIFICATION_ID: specification,
    RUNWAY_REPOSITORY_ID: "gmackie/flightdeck",
    RUNWAY_PLAN_REVISION: plan.revision,
    RUNWAY_SPEC_REVISION: "2",
    RUNWAY_STAGING_ENVIRONMENT_ID: stage,
    RUNWAY_PRODUCTION_ENVIRONMENT_ID: prod,
    RUNWAY_SUBJECT_DIGEST: "",
    RUNWAY_PRODUCTION_APPLICATION_TOKEN: "fixture-application",
    RUNWAY_PRODUCTION_PDP_TOKEN: "fixture-policy",
  };
  const artifact = {
    digest: hash("b"),
    sourceTreeDigest: hash("c"),
    buildRecipeDigest: hash("e"),
    manifestRef: {
      workspaceId,
      authority: "artifacts",
      kind: "manifest",
      id: "package",
      revision: hash("f"),
    },
  };
  let run = await startFlight(plan, {
    id: env.RUNWAY_FLIGHT_ID,
    actor,
    now,
    inputs: {
      artifact,
      candidate: {
        repositoryId: env.RUNWAY_REPOSITORY_ID,
        baseRevision: "a".repeat(40),
        headRevision: env.GITHUB_SHA,
        treeDigest: artifact.sourceTreeDigest,
      },
      specification: {
        workspaceId,
        authority: "kanbanger",
        kind: "specification",
        id: specification,
        revision: env.RUNWAY_SPEC_REVISION,
      },
      configurationDigest: hash("d"),
    },
  });
  async function leg(index: number) {
    const spec = plan.legs[index]!;
    const legId = spec.id;
    const environment = { id: spec.environmentId!, epoch: 12 + index };
    const binding = await clearanceSubject(run, legId, environment);
    const { subjectDigest } = binding;
    const validity = { issuedAt: now, expiresAt: now + 120_000 };
    const verdict: Verdict = {
      id: "verdict-" + legId,
      authority: "verify",
      workspaceId,
      subjectDigest,
      status: "pass",
      checks: [
        {
          id: "ci",
          status: "pass",
          evidenceRef: {
            workspaceId,
            authority: "verify",
            kind: "ci",
            id: "ci-proof",
            revision: hash("f"),
          },
        },
      ],
      ...validity,
    };
    const evidenceDigest = await digest(verdict);
    const request: RunwayClearanceRecord = {
      schema: "openapproval.runway-clearance/v1",
      id: "rwc_" + String(index).repeat(64),
      revision: 1,
      workspaceId,
      subjectDigest,
      action: "flightdeck.leg.dispatch",
      policy: { id: "policy", revision: hash("a"), digest: hash("f") },
      mode: spec.clearance.mode,
      state: "approved",
      requester: actor,
      initiator: actor,
      verification: { verdictId: verdict.id, verdictDigest: evidenceDigest },
      evidenceDigest,
      authorityEpoch: "authority-1",
      requiredApprovals: index,
      approvals: index
        ? [
            {
              actor: { ...actor, subject: "reviewer" },
              id: "vote",
              personId: "reviewer",
              decidedAt: now,
              authorityRevision: "r1",
              assuranceProfile: "manual",
            },
          ]
        : [],
      reasonCodes: [],
      createdAt: now,
      updatedAt: now,
      observedAt: now,
      decisionId: "approval-" + legId,
      claim: null,
      ...validity,
    };
    const proofs = {
      verdict,
      approvals: [],
      environment,
      openApproval: openApprovalDecision(request),
    };
    const base = { actor, now, legId, subjectDigest, proofs };
    run = (
      await applyCommand(run, {
        ...base,
        type: "grant",
        commandId: legId + "-grant",
        expectedVersion: run.version,
      })
    ).run;
    const ready = run;
    const result = await applyCommand(run, {
      ...base,
      type: "dispatch",
      commandId: legId + "-dispatch",
      expectedVersion: run.version,
      authorization: {
        id: "gk-observation:" + legId,
        workspaceId,
        actor,
        subjectDigest,
        ...validity,
        authority: "gatekeeper",
        action: "flightdeck.leg.dispatch",
        allowed: true,
      },
    });
    run = result.run;
    const receipt = {
      id: "receipt-" + legId,
      operationId: result.operationId!,
      workspaceId,
      runId: run.id,
      legId,
      attempt: 1,
      subjectDigest,
      adapter: spec.adapter,
      status: "succeeded",
      observedAt: now,
      artifact,
      environmentEpoch: environment.epoch,
      externalReference: "fixture-provider:" + legId,
      details: JSON.stringify({
        phase: "verified",
        cloudflareVersionId: index ? prodVersion : stageVersion,
      }),
      effects: "applied",
    } as const;
    run = (
      await applyCommand(run, {
        type: "record",
        commandId: legId + "-record",
        actor,
        now,
        legId,
        expectedVersion: run.version,
        receipt: { ...receipt, digest: await digest(receipt) },
      })
    ).run;
    return { ready, result, succeeded: run, binding, request };
  }
  await leg(0);
  const fixture = await leg(1);
  env.RUNWAY_SUBJECT_DIGEST = fixture.binding.subjectDigest;
  return { env, ...fixture };
}

async function scenario() {
  const f = await flight();
  const base =
    production + "/api/v1/workspaces/" + workspaceId + "/flights/" + f.env.RUNWAY_FLIGHT_ID;
  const calls: string[] = [];
  const commands: { body: object; key: string }[] = [];
  const logs: string[] = [];
  const state = {
    ...f,
    calls,
    commands,
    logs,
    current: f.ready,
    discovery: {
      resource: production + "/mcp",
      authorization_servers: ["https://id.gmac.io/mcp-oauth"],
      scopes_supported: ["flightdeck:read", "flightdeck:write"],
    },
    discovered: 0,
    stageChecks: 0,
    stageVersion,
    denyDispatch: false,
    lost: false,
    unavailable: false,
    healthy: true,
    time: now,
    checks: 0,
    advance: true,
  };
  async function promote() {
    return promoteRunway(state.env, {
      now: () => state.time,
      log: (line: string) => state.logs.push(line),
      health: (version: string) => {
        assert.equal(version, prodVersion);
        state.checks++;
        if (!state.healthy) throw Error("unhealthy");
      },
      sleep: async (ms: number) => {
        state.time += ms;
        if (state.advance) state.current = state.succeeded;
      },
      request: async (input, init = {}) => {
        const url = String(input);
        assert.equal(init.redirect, "error");
        assert.equal(init.cache, "no-store");
        const headers = new Headers(init.headers);
        if (
          url === production + "/.well-known/oauth-protected-resource/mcp" ||
          url === staging + "/health"
        ) {
          assert.equal(init.method, "GET");
          assert.equal(init.credentials, "omit");
          assert.equal([...headers].length, 0);
          if (url === staging + "/health") {
            state.stageChecks++;
            return Response.json(
              { service: "runway-delivery", status: "available" },
              {
                headers: { "x-runway-version": state.stageVersion },
              },
            );
          }
          state.discovered++;
          return Response.json(state.discovery);
        }
        assert.ok(state.discovered > 0);
        assert.equal(headers.get("authorization"), "Bearer fixture-application");
        assert.equal(headers.get("x-gatekeeper-authorization"), "Bearer fixture-policy");
        assert.ok(url.startsWith(base));
        const path = url.slice(base.length);
        state.calls.push(path);
        if (state.unavailable)
          return Response.json({ error: { message: "fixture-policy" } }, { status: 403 });
        if (init.method === "POST") {
          assert.equal(path, "/commands");
          state.commands.push({
            body: JSON.parse(String(init.body)),
            key: headers.get("idempotency-key")!,
          });
          if (state.denyDispatch)
            return Response.json(
              { error: { code: "specification_not_accepted" } },
              { status: 409 },
            );
          state.current = state.result.run;
          if (state.lost) throw Error("lost response");
          return Response.json(state.result);
        }
        assert.equal(init.method, "GET");
        if (!path) return Response.json(state.current);
        if (path === "/legs/promote/binding") return Response.json(state.binding);
        const route = new URL(url);
        assert.equal(
          route.pathname,
          new URL(base).pathname + "/clearance-requests/" + f.request.id,
        );
        assert.deepEqual(Object.fromEntries(route.searchParams), {
          legId: "promote",
          verdictId: "verdict-promote",
          subjectDigest: f.env.RUNWAY_SUBJECT_DIGEST,
          expectedVersion: String(f.ready.version),
        });
        return Response.json({ request: state.request, reviewUrl: null, retryAfterSeconds: null });
      },
    });
  }
  return { state, promote };
}

test("dispatch only the exact approved operation, read back its receipt, then check live health", async () => {
  const { state, promote } = await scenario();
  const result = await promote();
  assert.equal(state.checks, 1);
  assert.equal(result.target, "https://runway.gmac.io");
  assert.equal(result.health, "passed");
  assert.equal(result.stagingReceipt, state.succeeded.legs[0]!.current.receipt!.digest);
  assert.equal(result.receipt, state.succeeded.legs[1]!.current.receipt!.digest);
  assert.deepEqual(state.commands, [
    {
      key: "runway-production-" + state.env.RUNWAY_SUBJECT_DIGEST.slice(7),
      body: {
        type: "dispatch",
        legId: "promote",
        expectedVersion: state.ready.version,
        subjectDigest: state.env.RUNWAY_SUBJECT_DIGEST,
        verdictId: "verdict-promote",
        approvalRequestId: state.request.id,
      },
    },
  ]);
  assert.doesNotMatch(state.logs.join(""), /fixture-policy|fixture-application/);
  // An expired historical clearance is still auditable after it was validly consumed.
  state.time += 500_000;
  assert.deepEqual(await promote(), result);
  assert.equal(state.commands.length, 1);
  assert.equal(state.checks, 2);
  assert.equal(state.stageChecks, 1);
});

test("check production discovery before sending any grants and check staging without grants before dispatch", async () => {
  const { state, promote } = await scenario();
  const discovery = state.discovery;
  for (const patch of [
    { resource: staging + "/mcp" },
    { authorization_servers: ["https://nathan-stg.gmac.io/mcp-oauth"] },
    { authorization_servers: [...discovery.authorization_servers, "https://other.test"] },
    { scopes_supported: ["flightdeck:read"] },
    { scopes_supported: ["flightdeck:write"] },
  ]) {
    state.discovery = { ...discovery, ...patch };
    await assert.rejects(promote(), /Production Runway discovery/);
    assert.deepEqual(state.calls, []);
    assert.equal(state.stageChecks, 0);
  }
  state.discovery = discovery;
  state.stageVersion = prodVersion;
  await assert.rejects(promote(), /Live staging differs/);
  assert.equal(state.stageChecks, 1);
  assert.deepEqual(state.commands, []);
  assert.equal(state.checks, 0);
});

test("a controller refusal aborts promotion and the unchanged intent keeps its replay key", async () => {
  const { state, promote } = await scenario();
  state.denyDispatch = true;
  await assert.rejects(promote(), /HTTP 409/);
  assert.equal(state.checks, 0);
  assert.equal(state.commands.length, 1);
  state.denyDispatch = false;
  await promote();
  assert.equal(state.checks, 1);
  assert.deepEqual(state.commands[0], state.commands[1]);
});

test("a lost response or failed health check resumes by readback and never dispatches twice", async () => {
  const { state, promote } = await scenario();
  state.lost = true;
  await assert.rejects(promote(), /lost response/);
  state.healthy = false;
  await assert.rejects(promote(), /unhealthy/);
  state.healthy = true;
  assert.equal((await promote()).health, "passed");
  assert.equal(state.commands.length, 1);
  assert.equal(state.checks, 2);
});

test("only main, distinct grants, pinned configuration and scoped flight inputs reach the controller", async () => {
  const { state, promote } = await scenario();
  const original = state.env;
  for (const patch of [
    { GITHUB_SERVER_URL: "https://github.com" },
    { GITHUB_SERVER_URL: "" },
    { GITHUB_EVENT_NAME: "pull_request" },
    { GITHUB_EVENT_NAME: "push" },
    { GITHUB_REF: "refs/heads/dev" },
    { GITHUB_REPOSITORY: "other/flightdeck" },
    { GITHUB_SHA: "main" },
    { RUNWAY_WORKSPACE_ID: "unknown" },
    { RUNWAY_SPECIFICATION_ID: "" },
    { RUNWAY_REPOSITORY_ID: "" },
    { RUNWAY_PLAN_REVISION: "main" },
    { RUNWAY_SPEC_REVISION: "0" },
    { RUNWAY_SPEC_REVISION: "02" },
    { RUNWAY_SPEC_REVISION: "v2" },
    { RUNWAY_PRODUCTION_ENVIRONMENT_ID: stage },
    { RUNWAY_STAGING_ENVIRONMENT_ID: "" },
    { RUNWAY_FLIGHT_ID: "../other" },
    { RUNWAY_SUBJECT_DIGEST: "wrong" },
    { RUNWAY_PRODUCTION_PDP_TOKEN: original.RUNWAY_PRODUCTION_APPLICATION_TOKEN },
    { RUNWAY_PRODUCTION_APPLICATION_TOKEN: "" },
  ]) {
    state.env = { ...original, ...patch };
    await assert.rejects(promote());
  }
  assert.deepEqual(state.calls, []);
  assert.equal(state.discovered, 0);
  state.env = original;
  state.unavailable = true;
  await assert.rejects(promote(), { message: "Runway controller returned HTTP 403." });
  assert.equal(state.checks, 0);
});

test("refuse drift, missing independent approval, stale clearance and staging receipt tampering before dispatch", async () => {
  const { state, promote } = await scenario();
  const initial = structuredClone(state);
  for (const change of [
    () => {
      state.env.RUNWAY_REPOSITORY_ID = "other";
    },
    () => {
      state.env.GITHUB_SHA = "e".repeat(40);
    },
    () => {
      state.env.RUNWAY_PLAN_REVISION = hash("f");
    },
    () => {
      state.env.RUNWAY_SPEC_REVISION = "3";
    },
    () => {
      state.env.RUNWAY_SPECIFICATION_ID = workspaceId;
    },
    () => {
      state.env.RUNWAY_STAGING_ENVIRONMENT_ID = "other";
    },
    () => {
      state.env.RUNWAY_PRODUCTION_ENVIRONMENT_ID = "other";
    },
    () => {
      state.env.RUNWAY_SUBJECT_DIGEST = hash("a");
    },
    () => {
      state.current.workspaceId = "other";
    },
    () => {
      state.current.inputs.specification.id = "unrelated";
    },
    () => {
      state.current.plan.id = "other-launch";
    },
    () => {
      state.current.plan.legs[1]!.dependsOn = [];
    },
    () => {
      state.current.legs[0]!.current.status = "running";
    },
    () => {
      state.current.legs[0]!.current.receipt!.artifact!.digest = hash("f");
    },
    () => {
      state.current.legs[0]!.current.receipt!.digest = hash("a");
    },
    () => {
      state.current.legs[1]!.current.clearance!.verdictId = null;
    },
    () => {
      state.current.legs[1]!.current.clearance!.openApproval!.approvals = [];
    },
    () => {
      state.current.legs[1]!.current.clearance!.openApproval!.approvals[0]!.actor = actor;
    },
    () => {
      state.current.legs[1]!.current.clearance!.expiresAt = now;
    },
    () => {
      state.current.legs[1]!.current.clearance!.status = "revoked";
    },
    () => {
      state.current.status = "held";
    },
    () => {
      state.binding.subject.environment!.epoch++;
    },
    () => {
      state.request.observedAt = now - 60_000;
    },
    () => {
      state.request.state = "pending";
    },
    () => {
      state.request.verification.verdictId = "other";
    },
    () => {
      state.request.decisionId = "different";
    },
  ]) {
    Object.assign(state, structuredClone(initial));
    change();
    await assert.rejects(promote());
    assert.equal(state.commands.length, 0);
    assert.equal(state.checks, 0);
  }
});

test("never run a health check on timeouts, uncertain effects or mismatched receipts", async () => {
  const { state, promote } = await scenario();
  state.current = state.result.run;
  state.advance = false;
  await assert.rejects(promote(), /No confirmed executor receipt/);
  for (const patch of [
    { status: "unknown" },
    { effects: "none" },
    { operationId: "other" },
    { subjectDigest: hash("e") },
    { id: "bridge-observation:1" },
    { externalReference: "" },
    { externalReference: "executor-operation:x" },
    { environmentEpoch: 15 },
    { artifact: null },
    { details: "Applied" },
    { details: JSON.stringify({ phase: "verified" }) },
    { details: JSON.stringify({ phase: "uploaded", cloudflareVersionId: prodVersion }) },
    { details: JSON.stringify({ phase: "verified", cloudflareVersionId: stageVersion }) },
    { details: JSON.stringify({ phase: "verified", cloudflareVersionId: "other" }) },
    {
      details: JSON.stringify({
        phase: "verified",
        cloudflareVersionId: prodVersion,
        extra: "x".repeat(4000),
      }),
    },
  ] as const) {
    state.current = structuredClone(state.succeeded);
    const attempt = state.current.legs[1]!.current;
    const { digest: _digest, ...body } = { ...attempt.receipt!, ...patch };
    attempt.receipt = { ...body, digest: await digest(body) };
    await assert.rejects(promote());
    assert.equal(state.checks, 0);
  }
  state.current = structuredClone(state.succeeded);
  state.current.legs[1]!.current.receipt!.digest = hash("e");
  await assert.rejects(promote());
  assert.deepEqual(state.commands, []);
  assert.equal(state.checks, 0);
});

test("workflow is manually scoped to main, read-only Forgejo permissions and no direct deploy", async () => {
  const workflow = await readFile(
    new URL("../../../.forgejo/workflows/runway-production.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /workflow_dispatch:/);
  assert.ok(workflow.includes("github.server_url == 'https://git.forgegraf.com'"));
  assert.ok(workflow.includes("github.repository == 'gmackie/flightdeck'"));
  assert.match(workflow, /vars.RUNWAY_PRODUCTION_ENABLED/);
  assert.ok(
    workflow.indexOf('test "$ENABLED" = true') >= 0 &&
      workflow.indexOf('test "$ENABLED" = true') < workflow.indexOf("uses: actions/checkout"),
  );
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /permissions:\s+contents: read/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /name: runway-production/);
  assert.match(workflow, /secrets.RUNWAY_PRODUCTION_APPLICATION_TOKEN/);
  assert.match(workflow, /secrets.RUNWAY_PRODUCTION_PDP_TOKEN/);
  assert.doesNotMatch(workflow, /secrets.RUNWAY_(?:APPLICATION|PDP)_TOKEN/);
  assert.match(workflow, /vars.RUNWAY_WORKSPACE_ID/);
  assert.match(workflow, /vars.RUNWAY_SPECIFICATION_ID/);
  assert.match(workflow, /vars.RUNWAY_SPEC_REVISION/);
  assert.match(workflow, /node scripts\/promote-runway.mjs/);
  assert.doesNotMatch(workflow, /wrangler|cloudflare_api_token|: write|push:|pull_request:/i);
});

test("Runway release workflows stay on Forgejo and reject superseded main commits", async () => {
  for (const name of ["staging-deploy", "staging-health", "production"]) {
    const file = "workflows/runway-" + name + ".yml";
    const workflow = await readFile(new URL("../../../.forgejo/" + file, import.meta.url), "utf8");
    await assert.rejects(readFile(new URL("../../../.github/" + file, import.meta.url)), {
      code: "ENOENT",
    });
    assert.ok(workflow.includes("github.server_url == 'https://git.forgegraf.com'"));
    assert.ok(workflow.includes("github.event_name == 'workflow_dispatch'"));
    assert.ok(workflow.includes("github.repository == 'gmackie/flightdeck'"));
    assert.ok(workflow.includes("github.ref == 'refs/heads/main'"));
    assert.ok(workflow.includes("ref: refs/heads/main"));
    assert.ok(workflow.includes('test "$(git rev-parse HEAD)" = "$GITHUB_SHA"'));
    assert.doesNotMatch(workflow, /push:|pull_request:/);
    if (name === "staging-health") assert.doesNotMatch(workflow, /secrets\./);
    if (name === "staging-deploy") {
      assert.match(workflow, /vars.RUNWAY_STAGING_ENABLED/);
      assert.match(workflow, /vars.RUNWAY_STAGING_CLOUDFLARE_ACCOUNT_ID/);
      assert.deepEqual(workflow.match(/secrets\.\w+/g), [
        "secrets.RUNWAY_STAGING_CLOUDFLARE_API_TOKEN",
      ]);
      assert.ok(workflow.includes('test "$ENABLED" = true'));
      assert.ok(workflow.includes('"$current" != "$PREVIOUS_DEPLOYMENT"'));
      assert.ok(workflow.includes('"$version" != "$uploaded"'));
    }
  }
});
