import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import type {
  ClearanceSubject,
  CommandResult,
  FlightEvent,
  FlightPlan,
  FlightRun,
  PlanInput,
  RunwayClearanceRecord,
} from "@flightdeckhq/delivery";
import { digest, publishPlan } from "@flightdeckhq/delivery";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { rpcBody } from "./mcp-fixture.ts";
import { mcpWorker } from "./mcp-worker.ts";

const origin = "https://flightdeck.example";
const h = (character: string) => `sha256:${character.repeat(64)}`;
test("real workerd + SQLite DO: authenticated clearance, one dispatch, observed receipt, replay and restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "flightdeck-worker-"));
  let posts = 0;
  let subject: ClearanceSubject;
  let subjectDigest: string;
  let operation: { operationId: string } | undefined;
  const specification = {
    id: "spec-1",
    projectId: "runway-project",
    revision: 1,
    status: "approved",
    counts: { approved: 2, proposed: 0 },
  };
  let specificationReads = 0;
  const now = Date.now();
  const companionWorker = process.env.RUNWAY_OPENAPPROVAL_WORKER;
  const runtimePath = process.env.RUNWAY_WORKER_TEST_RUNTIME;
  const workerRuntime = runtimePath
    ? await import(pathToFileURL(runtimePath).href)
    : { Miniflare, convertV4MiniflareOptions };
  const bridgeToken = "test-only-runway-openapproval-bridge-token-00000000";
  const authorityToken = "test-only-runway-authority-token-000000000000";
  let approval: RunwayClearanceRecord | undefined;
  const planInput: PlanInput = {
    workspaceId: "acme",
    id: "plan-1",
    name: "Delivery integration",
    maxConcurrentLegs: 1,
    legs: [
      {
        id: "deploy",
        name: "Deploy",
        kind: "deploy",
        dependsOn: [],
        environmentId: "staging",
        adapter: { id: "tested-executor", revision: "v1" },
        requiredChecks: ["unit"],
        clearance: {
          mode: "auto",
          requiredApprovals: 0,
          policyRevision: h("e"),
          maxAgeSeconds: 300,
        },
        maxAttempts: 2,
      },
    ],
  };
  const expectedPlan = await publishPlan(planInput);
  const sha = (body: string) => createHash("sha256").update(body).digest("hex");
  const catalogPath = "/api/v1/workspaces/acme/migration/catalog";
  const repo = {
    full_name: "example/api",
    html_url: "https://git.forgegraf.com/example/api",
    id: 47,
    default_branch: "main",
    archived: false,
    mirror: false,
    empty: false,
    push: true,
    head: "c".repeat(40),
  };
  const system = "system:gmacko/weather";
  const handoff =
    JSON.stringify({
      format: "atlas-runway-preview-v1",
      atlas: "https://atlas.gmac.io",
      workspaceId: "acme",
      sourceWorkspaceId: "legacy",
      executionEnabled: false,
      products: [
        {
          id: "weather",
          name: "Weather",
          domain: "domain:gmacko/weather",
          systems: [{ ref: system, projectId: "forecast", projectName: "Forecast" }],
        },
      ],
      repositories: [
        {
          id: "api",
          ref: "resource:gmacko/repo-api",
          system,
          path: "example/api",
          defaultBranch: "main",
        },
      ],
      components: [
        { id: "forecast", ref: "component:gmacko/forecast", system, repositoryId: "api" },
      ],
      workloads: [
        {
          id: "worker",
          ref: "resource:gmacko/target-worker",
          name: "web",
          stageId: "stage",
          stage: "production",
          type: "cloudflare-workers",
          script: null,
          component: "component:gmacko/forecast",
          system,
        },
      ],
    }) + " ".repeat(265000);
  const forgejo = JSON.stringify([repo]);
  const policyActions: string[] = [];
  const bindings = {
    RUNWAY_CATALOG_PIN: JSON.stringify({
      workspaceId: "acme",
      sourceWorkspaceId: "legacy",
      sha256: sha(handoff),
      forgejoSha256: sha(forgejo),
      forgejoOrigin: "https://git.forgegraf.com",
    }),
    FLIGHTDECK_ORIGIN: origin,
    NATHAN_ORIGIN: "https://id.example",
    NATHAN_ISSUER: "https://id.example/api/auth",
    NATHAN_RESOURCE: origin + "/mcp",
    NATHAN_CLIENT_ID: "registered-client",
    NATHAN_SCOPES: "flightdeck:read flightdeck:write",
    KANBANGER_ORIGIN: "https://work.example",
    KANBANGER_PLAN_PROJECTS: JSON.stringify({ acme: { "plan-1": "runway-project" } }),
    KANBANGER_READ_TOKEN: "test-only-spec-read",
    GATEKEEPER_ORIGIN: "https://policy.example",
    GATEKEEPER_RESOURCE: "https://policy.example",
    GATEKEEPER_SCOPES: "authzen:evaluate",
    FLIGHTDECK_GATEKEEPER_RESOURCES: JSON.stringify({
      acme: { delivery: "registered-delivery" },
      "another-workspace": { delivery: "denied-delivery" },
    }),
    EXECUTOR_ADAPTERS: JSON.stringify([
      { id: "tested-executor", revision: "v1", kinds: ["deploy"] },
    ]),
    VERIFY_ORIGIN: "https://verify.example",
    OPEN_APPROVAL_ORIGIN: "",
    OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN: bridgeToken,
    RUNWAY_CLEARANCE_POLICIES: JSON.stringify([
      {
        workspaceId: "acme",
        planId: expectedPlan.id,
        planRevision: expectedPlan.revision,
        legId: "deploy",
        policy: { id: "test-runway-policy", revision: h("8"), digest: h("9") },
      },
    ]),
    VERIFY_NATHAN_TOKEN: "verify-app",
    VERIFY_GATEKEEPER_TOKEN: "verify-pdp",
    SESSION_ENCRYPTION_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
      "base64url",
    ),
  };
  const options = {
    resourcePersistencePath: join(directory, "state"),
    workers: [
      {
        name: "delivery",
        modules: true,
        scriptPath: "build/worker.js",
        compatibilityDate: "2026-11-24",
        compatibilityFlags: ["nodejs_compat"],
        bindings,
        durableObjects: {
          DELIVERY: { className: "DeliveryCoordinator", useSQLite: true },
          SESSIONS: { className: "DeliverySessions", useSQLite: true },
          RUNNER_FLEET: { className: "RunnerFleetCoordinator", useSQLite: true },
        },
        serviceBindings: {
          NATHAN: {
            name: "nathan-test",
            entrypoint: "NathanVerifier",
            props: { applicationId: "flightdeck" },
          },
          ASSETS: async (request: Request) => {
            const path = new URL(request.url).pathname;
            if (path === "/login.html") return Response.redirect(origin + "/login", 307);
            const asset = path === "/" ? "/index.html" : path === "/login" ? "/login.html" : path;
            const contentType = asset.endsWith(".html") ? "text/html" : "application/javascript";
            return new Response(await readFile(join(".assets", asset), "utf8"), {
              headers: { "content-type": contentType },
            });
          },
          GATEKEEPER: async (request: Request) => {
            assert.equal(new URL(request.url).origin, "https://policy.example");
            assert.equal(request.headers.get("authorization"), "Bearer policy-token");
            const input = (await request.json()) as {
              action: { name: string };
              subject: { type: string; id: string };
              resource: { type: string; id: string };
            };
            policyActions.push(input.action.name);
            assert.equal(input.subject.type, "identity");
            assert.equal(
              input.subject.id,
              "principal:https%3A%2F%2Fid.example%2Fapi%2Fauth:sub:operator",
            );
            assert.equal(input.resource.type, "gatekeeper-resource");
            return Response.json({ decision: input.resource.id === "registered-delivery" });
          },
          KANBANGER: async (request: Request) => {
            specificationReads++;
            assert.equal(
              request.url,
              "https://work.example/api/workspaces/acme/shaping/sessions/spec-1/summary",
            );
            assert.equal(request.headers.get("authorization"), "Bearer test-only-spec-read");
            assert.equal(request.headers.has("x-gatekeeper-authorization"), false);
            return Response.json(specification);
          },
          VERIFY: async (request: Request) => {
            assert.equal(request.headers.get("authorization"), "Bearer verify-app");
            assert.equal(request.headers.get("x-gatekeeper-authorization"), "Bearer verify-pdp");
            return Response.json({
              id: "verdict-1",
              authority: "verify",
              workspaceId: "acme",
              subjectDigest,
              status: "pass",
              issuedAt: now,
              expiresAt: now + 300000,
              checks: [
                {
                  id: "unit",
                  status: "pass",
                  evidenceRef: {
                    workspaceId: "acme",
                    authority: "verify",
                    kind: "check",
                    id: "unit-result",
                    revision: "r1",
                  },
                },
              ],
            });
          },
          // Default CI uses an explicit synthetic authority bridge. The opt-in companion path
          // below runs the actual OpenApproval Worker against an isolated trusted-authority fixture.
          OPEN_APPROVAL_CLEARANCE: companionWorker
            ? { name: "openapproval-test", entrypoint: "RunwayClearanceBridge" }
            : async (request: Request) => {
                assert.equal(request.headers.get("authorization"), `Bearer ${bridgeToken}`);
                const path = new URL(request.url).pathname;
                const body = (await request.json()) as {
                  requester: { issuer: string; subject: string };
                  initiator: { issuer: string; subject: string };
                  verification: { verdictId: string | null; verdictDigest: string };
                  operationId?: string;
                  permitId?: string;
                  result?: "succeeded" | "failed" | "unknown";
                  receiptId?: string;
                };
                if (path.endsWith("/submit") && !approval)
                  approval = {
                    schema: "openapproval.runway-clearance/v1",
                    id: `rwc_${"a".repeat(64)}`,
                    revision: 1,
                    workspaceId: "acme",
                    subjectDigest,
                    action: "flightdeck.leg.dispatch",
                    policy: { id: "test-runway-policy", revision: h("8"), digest: h("9") },
                    mode: "auto",
                    state: "approved",
                    requester: body.requester,
                    initiator: body.initiator,
                    verification: body.verification,
                    evidenceDigest: body.verification.verdictDigest,
                    authorityEpoch: "test-authority-1",
                    requiredApprovals: 0,
                    approvals: [],
                    reasonCodes: ["test-policy-permitted"],
                    createdAt: now,
                    updatedAt: now,
                    issuedAt: now,
                    expiresAt: now + 120000,
                    observedAt: Date.now(),
                    decisionId: "test-decision-1",
                    claim: null,
                  };
                assert(approval);
                if (path.endsWith("/claim-execution") && !approval.claim)
                  approval.claim = {
                    operationId: body.operationId!,
                    permitId: "test-permit-1",
                    claimedAt: Date.now(),
                    expiresAt: Date.now() + 10000,
                    state: "claimed",
                    result: null,
                    receiptId: null,
                  };
                if (path.endsWith("/record-result")) {
                  assert(approval.claim);
                  assert.equal(body.permitId, approval.claim.permitId);
                  approval.claim = {
                    ...approval.claim,
                    state: body.result === "unknown" ? "uncertain" : "settled",
                    result: body.result!,
                    receiptId: body.receiptId!,
                  };
                }
                return Response.json({
                  ok: true,
                  data: { request: { ...approval, observedAt: Date.now() } },
                });
              },
          EXECUTOR: async (request: Request) => {
            if (new URL(request.url).pathname.endsWith("/environments/staging"))
              return Response.json({ id: "staging", epoch: 7 });
            if (request.method === "POST") {
              posts++;
              specification.status = "rejected";
              const admitted = (await request.json()) as {
                operationId: string;
                approvalClaim: {
                  requestId: string;
                  operationId: string;
                  state: string;
                  result: null;
                  receiptId: null;
                };
              };
              assert.equal(admitted.approvalClaim.operationId, admitted.operationId);
              assert.equal(admitted.approvalClaim.state, "claimed");
              assert.equal(admitted.approvalClaim.result, null);
              assert.equal(admitted.approvalClaim.receiptId, null);
              operation = admitted;
              return Response.json({ operationId: operation.operationId, status: "running" });
            }
            assert(operation);
            const body = {
              id: "receipt-1",
              operationId: operation.operationId,
              workspaceId: "acme",
              runId: "flight-1",
              legId: "deploy",
              attempt: 1,
              subjectDigest,
              adapter: subject.leg.adapter,
              status: "succeeded",
              observedAt: Date.now(),
              artifact: subject.artifact,
              environmentEpoch: 7,
              externalReference: "test-provider:operation-1",
              details: "Observed immutable version on the target.",
              effects: "applied",
            };
            const receipt = { ...body, digest: await digest(body) };
            return Response.json(
              new URL(request.url).pathname.includes("/receipts/")
                ? receipt
                : { operationId: operation.operationId, status: "succeeded", receipt },
            );
          },
        },
      },
      {
        name: "nathan-test",
        modules: true,
        compatibilityDate: "2026-11-24",
        script: `import { WorkerEntrypoint } from 'cloudflare:workers';
        export class NathanVerifier extends WorkerEntrypoint {
          async mcpGrant({ token, resource }) {
            if (!['app-token', 'reader'].includes(token) || this.ctx.props.applicationId !== 'flightdeck') return { active: false };
            const scopes = token === 'reader' ? ['flightdeck:read'] : ['flightdeck:read', 'flightdeck:write'];
            return {
              active: true, sub: 'operator', clientId: 'client', grantId: 'grant', resource,
              scope: scopes.join(' '), scopes, exp: Math.floor(Date.now() / 1000) + 3600, principalKind: 'agent',
              tools: { enforced: true, allowed: token === 'reader' ? ['runway_catalog_read'] : [], needScopes: {} }
            };
          }
        }
        export default { fetch() { return new Response('unused', { status: 404 }); } };`,
      },
      ...(companionWorker
        ? [
            {
              name: "openapproval-test",
              modules: true,
              compatibilityDate: "2026-11-25",
              script: await readFile(companionWorker, "utf8"),
              bindings: {
                RUNWAY_NATHAN_ISSUER: "https://id.example/api/auth",
                RUNWAY_WORKSPACE_IDS: '["acme"]',
                RUNWAY_BRIDGE_SECRET: bridgeToken,
                RUNWAY_AUTHORITY_SECRET: authorityToken,
                RUNWAY_AUTHORITY_ORIGIN: "https://approval-authority.internal",
              },
              serviceBindings: { RUNWAY_AUTHORITY: "approval-authority-test" },
              durableObjects: {
                RUNWAY_CLEARANCES: { className: "RunwayClearanceRequest", useSQLite: true },
              },
            },
            {
              name: "approval-authority-test",
              modules: true,
              compatibilityDate: "2026-11-25",
              bindings: { AUTHORITY_SECRET: authorityToken },
              // Synthetic authorization/identity/evidence service only; this is not a production adapter.
              script: `export default {async fetch(request,env){
            if(request.headers.get('authorization')!=='Bearer '+env.AUTHORITY_SECRET)return new Response('Denied',{status:401});
            const q=await request.json(), now=Date.now();
            return Response.json({schema:'openapproval.runway-authority/v1', requestId:q.requestId,workspaceId:q.input.workspaceId,subjectDigest:q.input.subjectDigest,actor:q.actor,operation:q.operation,allowed:true,observedAt:now,expiresAt:now+10000,policy:{...q.input.policy,digest:'sha256:'+'9'.repeat(64)},mode:'auto',policyOutcome:'permit',verification:q.input.verification,evidenceDigest:q.input.verification.verdictDigest,authorityEpoch:'test-authority-1',requiredApprovals:0,requestExpiresAt:now+120000,reasonCodes:['test-policy-permitted'],validApprovalIds:[],reviewer:null});
          }}`,
            },
          ]
        : []),
    ],
  };
  let mf = new workerRuntime.Miniflare(workerRuntime.convertV4MiniflareOptions(options));
  const request = async <T = unknown>(
    path: string,
    body?: unknown,
    key = crypto.randomUUID(),
    expectedStatus = 200,
  ): Promise<T> => {
    const response = await mf.dispatchFetch(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: "Bearer app-token",
        "x-gatekeeper-authorization": "Bearer policy-token",
        "content-type": "application/json",
        "idempotency-key": key,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const value = (await response.json()) as T;
    assert.equal(response.status, expectedStatus, JSON.stringify(value));
    return value;
  };
  try {
    const login = await mf.dispatchFetch(origin + "/login");
    for (const path of [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
    ]) {
      const metadata = await mf.dispatchFetch(origin + path);
      assert.equal(metadata.status, 200);
      assert.deepEqual(await metadata.json(), {
        resource: origin + "/mcp",
        authorization_servers: [bindings.NATHAN_ORIGIN + "/mcp-oauth"],
        scopes_supported: ["flightdeck:read", "flightdeck:write"],
        bearer_methods_supported: ["header"],
      });
    }
    assert.equal(login.status, 200);
    assert.match(await login.text(), /Sign in to Runway/);
    const appearance = await mf.dispatchFetch(origin + "/appearance.js");
    assert.equal(appearance.status, 200);
    assert.match(await appearance.text(), /runway-theme/);
    assert.match(appearance.headers.get("content-security-policy") ?? "", /script-src 'self';/);
    // Both the overview and the build cockpit come from the staged design reference.
    // A Sites identity header alone must never unlock them on the delivery origin.
    for (const page of ["index.html", "remote-builds.html"]) {
      const url = origin + "/prototype/" + page;
      const anonymous = await mf.dispatchFetch(url, {
        headers: { accept: "text/html", "oai-authenticated-user-id": "caller" },
        redirect: "manual",
      });
      assert.equal(anonymous.status, 303);
      assert.equal(anonymous.headers.get("location"), origin + "/login");
      const reference = await mf.dispatchFetch(url, {
        headers: {
          authorization: "Bearer app-token",
          "x-gatekeeper-authorization": "Bearer policy-token",
        },
      });
      assert.equal(reference.status, 200);
      assert.match(reference.headers.get("content-security-policy") ?? "", /script-src 'self';/);
      const html = await reference.text();
      assert.match(html, /Design reference · Simulated data/);
      if (page === "remote-builds.html") assert.match(html, /src="remote-builds\.mjs"/);
    }
    assert.equal((await mf.dispatchFetch(origin + "/api/me")).status, 401);
    const status = await request<{ kanbangerConfigured: boolean; bazelExecutorConnected: boolean }>(
      "/api/v1/workspaces/acme/status",
    );
    assert.equal(status.kanbangerConfigured, true);
    assert.equal(status.bazelExecutorConnected, false);
    const fleetPath = "/api/v1/workspaces/acme/execution/fleets/hetzner-ci/adoption";
    assert.equal((await mf.dispatchFetch(origin + fleetPath)).status, 401);
    const authHeaders = {
      authorization: "Bearer app-token",
      "x-gatekeeper-authorization": "Bearer policy-token",
    };
    assert.equal((await mf.dispatchFetch(origin + catalogPath)).status, 401);
    await request(catalogPath, undefined, undefined, 404);
    await request(
      catalogPath.replace("/acme/", "/another-workspace/"),
      { handoff, forgejo },
      undefined,
      403,
    );
    const readOnly = await mf.dispatchFetch(origin + catalogPath, {
      method: "POST",
      headers: {
        ...authHeaders,
        authorization: "Bearer reader",
        "content-type": "application/json",
      },
      body: JSON.stringify({ handoff, forgejo }),
    });
    assert.equal(readOnly.status, 403);
    await request(catalogPath, { handoff, forgejo, writerTransfer: true }, undefined, 400);
    await request(catalogPath, { handoff: handoff.trim(), forgejo }, undefined, 409);
    await request(catalogPath, { handoff, forgejo: "[]" }, undefined, 409);
    await request(catalogPath, { handoff: " ".repeat(524288), forgejo }, undefined, 413);
    await request(catalogPath, undefined, undefined, 404);
    const catalogReceipt = await request<{
      writerTransfer: boolean;
      counts: { targetsForReview: number };
      inventoryDigest: string;
    }>(catalogPath, { handoff, forgejo });
    assert.equal(policyActions.at(-1), "runway.catalog.import");
    assert.equal(catalogReceipt.writerTransfer, false);
    assert.equal(catalogReceipt.counts.targetsForReview, 1);
    assert.deepEqual(await request(catalogPath, { handoff, forgejo }), catalogReceipt);
    const stored = await request<{
      receipt: unknown;
      catalog: {
        products: { systems: { projectId: string }[] }[];
        repositories: { candidate: { head: string } }[];
      };
    }>(catalogPath);
    assert.equal(policyActions.at(-1), "flightdeck.read");
    assert.deepEqual(stored.receipt, catalogReceipt);
    assert.equal(await digest(stored.catalog), catalogReceipt.inventoryDigest);
    assert.equal(stored.catalog.products[0]?.systems[0]?.projectId, "forecast");
    assert.equal(stored.catalog.repositories[0]?.candidate.head, repo.head);
    const catalogTool = async (token: string, workspaceId = "acme") =>
      rpcBody(
        await mf.dispatchFetch(origin + "/mcp", {
          method: "POST",
          headers: {
            ...authHeaders,
            authorization: "Bearer " + token,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": "2025-11-25",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "runway_catalog_read", arguments: { workspaceId } },
          }),
        }),
      );
    const priorCalls = policyActions.length;
    assert.equal((await catalogTool("app-token")).error.code, -32602);
    assert.equal(policyActions.length, priorCalls);
    assert.deepEqual((await catalogTool("reader")).result.structuredContent.result, stored);
    assert.match(
      (await catalogTool("reader", "another-workspace")).result.content[0].text,
      /access_denied/,
    );
    assert.deepEqual(policyActions.slice(priorCalls), ["flightdeck.read", "flightdeck.read"]);
    assert.equal(posts, 0);
    const unavailableFleet = await mf.dispatchFetch(origin + fleetPath, { headers: authHeaders });
    assert.equal(unavailableFleet.status, 409);
    assert.equal(
      ((await unavailableFleet.json()) as { error: { code: string } }).error.code,
      "build_provider_unavailable",
    );
    const deniedFleet = await mf.dispatchFetch(
      origin + fleetPath.replace("/acme/", "/another-workspace/"),
      { headers: authHeaders },
    );
    assert.equal(deniedFleet.status, 403);
    assert.equal(
      (
        await mf.dispatchFetch(origin + "/api/me", {
          headers: {
            authorization: "Bearer bad",
            "x-gatekeeper-authorization": "Bearer policy-token",
          },
        })
      ).status,
      401,
    );
    const plan = await request<FlightPlan>("/api/v1/workspaces/acme/plans", planInput);
    assert.equal(plan.revision, expectedPlan.revision);
    const artifact = {
      digest: h("a"),
      buildRecipeDigest: h("b"),
      sourceTreeDigest: h("c"),
      manifestRef: {
        workspaceId: "acme",
        authority: "flightdeck",
        kind: "artifact",
        id: "artifact-1",
        revision: h("a"),
      },
    };
    const flights = "/api/v1/workspaces/acme/flights";
    const startInput = {
      planId: plan.id,
      planRevision: plan.revision,
      runId: "flight-1",
      inputs: {
        specification: {
          workspaceId: "acme",
          authority: "kanbanger",
          kind: "specification",
          id: "spec-1",
          revision: "1",
        },
        candidate: {
          repositoryId: "gmackie/flightdeck",
          baseRevision: "a".repeat(40),
          headRevision: "b".repeat(40),
          treeDigest: h("c"),
        },
        configurationDigest: h("d"),
        artifact,
      },
    };
    const approved = structuredClone(specification);
    for (const change of [
      { status: "rejected" },
      { revision: 2 },
      { projectId: "other-project" },
      { counts: { approved: 2, proposed: 1 } },
      { counts: { approved: 0, proposed: 0 } },
    ]) {
      Object.assign(specification, approved, change);
      const denied = await request<{ error: { code: string } }>(
        flights,
        startInput,
        "start-one",
        409,
      );
      assert.equal(denied.error.code, "specification_not_accepted");
    }
    Object.assign(specification, approved);
    const started = await request(flights, startInput, "start-one");
    specification.revision = 2;
    const beforeReplay = specificationReads;
    assert.deepEqual(await request(flights, startInput, "start-one"), started);
    assert.equal(specificationReads, beforeReplay);
    specification.revision = 1;
    const binding = await request<{ subject: ClearanceSubject; subjectDigest: string }>(
      "/api/v1/workspaces/acme/flights/flight-1/legs/deploy/binding",
    );
    subject = binding.subject;
    subjectDigest = binding.subjectDigest;
    const clearanceInput = {
      legId: "deploy",
      subjectDigest,
      expectedVersion: 1,
      verdictId: "verdict-1",
    };
    specification.revision++;
    await request(
      flights + "/flight-1/clearance-requests",
      clearanceInput,
      "clearance-submit-one",
      409,
    );
    specification.revision--;
    const approvalView = await request<{ request: RunwayClearanceRecord }>(
      "/api/v1/workspaces/acme/flights/flight-1/clearance-requests",
      clearanceInput,
      "clearance-submit-one",
    );
    assert.equal(approvalView.request.state, "approved");
    assert.equal(approvalView.request.mode, "auto");
    const proof = {
      legId: "deploy",
      subjectDigest,
      verdictId: "verdict-1",
      approvalRequestId: approvalView.request.id,
    };
    const commands = flights + "/flight-1/commands";
    const grant = { type: "grant", expectedVersion: 1, ...proof };
    specification.status = "rejected";
    await request(commands, grant, "grant-one", 409);
    specification.status = "approved";
    await request(commands, grant, "grant-one");
    const dispatch = { type: "dispatch", expectedVersion: 2, ...proof };
    specification.revision++;
    await request(commands, dispatch, "dispatch-one", 409);
    specification.revision--;
    const first = await request<CommandResult>(
      "/api/v1/workspaces/acme/flights/flight-1/commands",
      dispatch,
      "dispatch-one",
    );
    const replay = await request<CommandResult>(
      "/api/v1/workspaces/acme/flights/flight-1/commands",
      dispatch,
      "dispatch-one",
    );
    assert.deepEqual(replay, first);
    for (let wait = 0; posts === 0 && wait < 30; wait++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(posts, 1);
    const current = await request<FlightRun>("/api/v1/workspaces/acme/flights/flight-1");
    if (current.status !== "succeeded")
      await request(
        "/api/v1/workspaces/acme/flights/flight-1/receipts",
        { legId: "deploy", receiptId: "receipt-1", expectedVersion: current.version },
        "record-one",
      );
    assert.equal(
      (await request<FlightRun>("/api/v1/workspaces/acme/flights/flight-1")).status,
      "succeeded",
    );
    assert.equal(
      (await request<FlightEvent[]>("/api/v1/workspaces/acme/flights/flight-1/events?after=2"))
        .length,
      3,
    );
    const fleetBefore = await request<{ runners: unknown[]; activeReservations: number }>(
      "/api/v1/workspaces/acme/fleet",
    );
    assert.equal(fleetBefore.runners.length, 0);
    assert.equal(fleetBefore.activeReservations, 0);
    const fleetNamespace = await mf.getDurableObjectNamespace("RUNNER_FLEET");
    const fleet = fleetNamespace.get(fleetNamespace.idFromName("acme")) as unknown as {
      enroll(workspaceId: string, spec: unknown): Promise<void>;
      heartbeat(
        workspaceId: string,
        runnerId: string,
        generation: number,
        sequence: number,
        metrics: unknown,
        identityRef: string,
      ): Promise<void>;
      activate(workspaceId: string, runnerId: string): Promise<void>;
      reserve(
        workspaceId: string,
        operationId: string,
        requirements: unknown,
        ttlMs: number,
      ): Promise<{
        runnerId: string;
        fence: number;
        generation: number;
      }>;
      begin(
        workspaceId: string,
        operationId: string,
        generation: number,
        fence: number,
      ): Promise<void>;
      cleanup(
        workspaceId: string,
        operationId: string,
        generation: number,
        fence: number,
        receipt: string,
      ): Promise<void>;
    };
    const fleetCapacity = {
      cpuMillicores: 16000,
      memoryMiB: 32768,
      scratchMiB: 120000,
    };
    const fleetMetrics = {
      cpuUtilization: 0.2,
      memoryAvailableMiB: 25000,
      scratchAvailableMiB: 90000,
      cpuLoad1: 1.2,
      swapUsedMiB: 0,
      diskIoUtilization: 0.04,
      memoryPressure: 0.05,
    };
    await fleet.enroll("acme", {
      id: "mac-ci-fixture",
      identityRef: "attested-ci-identity",
      generation: 1,
      pool: "native",
      provider: "mac-mini",
      os: "macos",
      osVersion: "26.2",
      arch: "arm64",
      capacity: fleetCapacity,
      capabilities: ["xcode-26", "ios-simulator", "maestro"],
    });
    await assert.rejects(
      fleet.heartbeat("acme", "mac-ci-fixture", 1, 1, fleetMetrics, "wrong-identity"),
    );
    await fleet.heartbeat("acme", "mac-ci-fixture", 1, 1, fleetMetrics, "attested-ci-identity");
    await fleet.activate("acme", "mac-ci-fixture");
    const resources = {
      os: "macos",
      arch: "arm64",
      pool: "native",
      capabilities: ["xcode-26"],
      isolation: "build",
      resources: { cpuMillicores: 4000, memoryMiB: 4096, scratchMiB: 16000 },
    };
    const nativeLease = await fleet.reserve("acme", "native-op-1", resources, 45000);
    assert.equal(nativeLease.runnerId, "mac-ci-fixture");
    await fleet.begin("acme", "native-op-1", nativeLease.generation, nativeLease.fence);
    const fleetObserved = await request<{
      runners: Array<{ id: string; os: string; status: string; outstanding: number }>;
      activeReservations: number;
      eventsCursor: number;
    }>("/api/v1/workspaces/acme/fleet");
    assert.equal(fleetObserved.runners[0]?.os, "macos");
    assert.equal(fleetObserved.runners[0]?.status, "healthy");
    assert.equal(fleetObserved.runners[0]?.outstanding, 1);
    assert.equal(fleetObserved.activeReservations, 1);
    assert.ok(fleetObserved.eventsCursor > 0);
    const fleetEvents = await request<Array<{ type: string }>>(
      "/api/v1/workspaces/acme/fleet/events?after=0",
    );
    assert.ok(fleetEvents.some((event) => event.type === "runner.reserved"));
    const fleetSamples = await request<Array<{ metrics: { cpuUtilization: number } }>>(
      "/api/v1/workspaces/acme/fleet/runners/mac-ci-fixture/samples?limit=10",
    );
    assert.equal(fleetSamples[0]?.metrics.cpuUtilization, 0.2);
    await fleet.cleanup(
      "acme",
      "native-op-1",
      nativeLease.generation,
      nativeLease.fence,
      "cleanup-ci-proof",
    );
    await fleet.heartbeat("acme", "mac-ci-fixture", 1, 2, fleetMetrics, "attested-ci-identity");
    await mf.dispose();
    bindings.NATHAN_SCOPES = "flightdeck:read runway:secrets:read";
    mf = new workerRuntime.Miniflare(workerRuntime.convertV4MiniflareOptions(options));
    const discovery = await mf.dispatchFetch(origin + "/.well-known/oauth-protected-resource/mcp");
    assert.deepEqual(
      ((await discovery.json()) as { scopes_supported: string[] }).scopes_supported,
      ["flightdeck:read", "runway:secrets:read"],
    );
    assert.deepEqual(await request(catalogPath), stored);
    const persisted = await request<FlightRun>("/api/v1/workspaces/acme/flights/flight-1");
    assert.equal(persisted.status, "succeeded");
    assert.equal(persisted.legs[0].current.clearance.status, "consumed");
    const fleetAfterRestart = await request<{
      runners: Array<{ id: string; status: string; outstanding: number }>;
      activeReservations: number;
    }>("/api/v1/workspaces/acme/fleet");
    assert.equal(fleetAfterRestart.runners[0]?.id, "mac-ci-fixture");
    assert.equal(fleetAfterRestart.activeReservations, 0);
    assert.equal(fleetAfterRestart.runners[0]?.outstanding, 0);
    assert.equal(
      persisted.legs[0].current.clearance.openApproval?.requestId,
      approvalView.request.id,
    );
    assert.deepEqual(
      await request("/api/v1/workspaces/acme/flights/flight-1/commands", dispatch, "dispatch-one"),
      first,
    );
    assert.equal(posts, 1);
    const denied = await mf.dispatchFetch(origin + "/api/v1/workspaces/other/flights", {
      headers: {
        authorization: "Bearer app-token",
        "x-gatekeeper-authorization": "Bearer policy-token",
      },
    });
    assert.equal(denied.status, 503); // no registered policy boundary, never cross-workspace data
  } finally {
    await mf.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test("delivery Worker rechecks Nathan for direct and delegated MCP, then authorizes the workspace", async (t) => {
  const { runtime, current, names, rpc, resource, policyCalls, verifications } = await mcpWorker();

  t.after(() => runtime.dispose());

  const oversized = await runtime.dispatchFetch(resource, {
    method: "POST",
    headers: { authorization: "Bearer direct", "x-gatekeeper-authorization": "Bearer pdp-token" },
    body: "x".repeat(262145),
  });

  assert.equal(oversized.status, 413);
  assert.deepEqual(verifications, []);
  assert.deepEqual(policyCalls, []);

  for (const token of ["direct", "delegated"]) {
    current.tools.allowed = ["runway_plans"];
    assert.deepEqual(await names(token), ["runway_plans"]);
    const before = policyCalls.length;

    current.tools.allowed = ["flightdeck_plans"];
    assert.equal((await rpc(token, "runway_plans")).body.error.code, -32602);
    assert.deepEqual(await names(token), ["flightdeck_plans"]);
    assert.equal(policyCalls.length, before);
    assert.deepEqual(
      (await rpc(token, "flightdeck_plans")).body.result.structuredContent.result,
      [],
    );
    const denied = await rpc(token, "flightdeck_plans", "other");

    assert.equal(denied.body.result.isError, true);
    assert.match(denied.body.result.content[0].text, /access_denied/);
    assert.deepEqual(policyCalls.slice(before), ["acme-policy", "other-policy"]);
    assert.deepEqual(verifications.slice(-5), [token, token, token, token, token]);
  }

  assert.equal((await rpc("portal-only")).status, 401);
  assert.equal((await rpc("delegated", "flightdeck_plans", "acme", "")).status, 401);
  assert.equal((await rpc("direct", undefined, "acme", "direct")).status, 401);
  assert.equal((await rpc("web")).status, 503);

  const web = await runtime.dispatchFetch(new URL("/api/me", resource).href, {
    headers: { authorization: "Bearer web", "x-gatekeeper-authorization": "Bearer pdp-token" },
  });

  assert.equal(web.status, 200);
  assert.equal(Object.hasOwn(await web.json(), "tools"), false);

  for (const patch of [
    { resource: "https://portal.example/mcp" },
    { principalKind: "service" },
    { active: "true" },
    { exp: "9999999999" },
    { exp: 1 },
  ]) {
    const saved = { ...current };

    Object.assign(current, patch);
    assert.equal((await rpc("delegated")).status, 401);
    assert.equal((await rpc("direct", "flightdeck_plans")).status, 401);
    Object.assign(current, saved);
  }

  assert.equal(policyCalls.length, 4);
});

test("hosted Worker enforces one staging identity across discovery, PKCE, API and MCP", async (t) => {
  const base = "https://runway-delivery-staging.gmac.workers.dev";
  const nathan = "https://nathan-stg.gmac.io";

  const profile = {
    RUNWAY_HOSTED_STAGE: "staging",
    KANBANGER_ORIGIN: "https://beta.tasks.gmac.io",
    CF_VERSION_METADATA: { id: "00000000-0000-4000-8000-000000000011" },
    FLIGHTDECK_ORIGIN: base,
    NATHAN_ORIGIN: nathan,
    NATHAN_ISSUER: nathan + "/api/auth",
    NATHAN_RESOURCE: base + "/mcp",
    NATHAN_CLIENT_ID: "test-client",
    NATHAN_SCOPES: "flightdeck:read flightdeck:write",
    GATEKEEPER_RESOURCE: "https://gatekeeper-runway-stg.gmac.io/mcp",
    GATEKEEPER_ORIGIN: "https://gatekeeper-runway-stg.gmac.io",
    PDP_OAUTH_CLIENT_ID: "pdp-client",
    FLIGHTDECK_GATEKEEPER_RESOURCES: JSON.stringify({
      "e3d5ca9f-afaa-4276-8b8b-494eeaa80457": {
        delivery: "runway-delivery-e3d5ca9f-afaa-4276-8b8b-494eeaa80457",
      },
    }),
    GATEKEEPER_SCOPES: "authzen:evaluate",
    SESSION_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64url"),
  };

  const valid = await mcpWorker(profile);
  t.after(() => valid.runtime.dispose());
  const health = await valid.runtime.dispatchFetch(base + "/health", {
    headers: { "x-runway-version": "spoof" },
  });
  assert.equal(health.headers.get("x-runway-version"), profile.CF_VERSION_METADATA.id);
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.equal((await health.json()).configured, true);
  const discovery = "/.well-known/oauth-protected-resource/mcp";
  const metadata = await (await valid.runtime.dispatchFetch(base + discovery)).json();

  assert.equal(metadata.resource, profile.NATHAN_RESOURCE);
  assert.deepEqual(metadata.authorization_servers, [nathan + "/mcp-oauth"]);
  const start = await valid.runtime.dispatchFetch(base + "/auth/start", { redirect: "manual" });
  assert.equal(start.status, 303);
  const location = new URL(start.headers.get("location")!);

  assert.equal(location.origin + location.pathname, nathan + "/mcp-oauth/authorize");
  assert.equal(location.searchParams.get("resource"), profile.NATHAN_RESOURCE);
  assert.equal(location.searchParams.get("redirect_uri"), base + "/auth/callback");
  assert.equal(location.searchParams.get("code_challenge_method"), "S256");

  const headers = {
    authorization: "Bearer direct",
    "x-gatekeeper-authorization": "Bearer pdp-token",
  };

  const me = await valid.runtime.dispatchFetch(base + "/api/me", { headers });

  assert.equal((await me.json()).actor.issuer, profile.NATHAN_ISSUER);
  assert.deepEqual(await valid.names("delegated"), ["runway_plans"]);
  assert.equal((await valid.rpc("direct", "runway_plans", "other")).body.result.isError, true);

  assert.deepEqual(valid.policyCalls, []);
  const workspace = "e3d5ca9f-afaa-4276-8b8b-494eeaa80457";
  assert.equal((await valid.rpc("delegated", "runway_plans", workspace)).body.result.isError, true);
  assert.deepEqual(valid.policyCalls, ["runway-delivery-" + workspace]);

  const crossed = await mcpWorker({ ...profile, NATHAN_ISSUER: "https://id.gmac.io/api/auth" });
  t.after(() => crossed.runtime.dispose());
  const wrongPolicy = await mcpWorker({
    ...profile,
    GATEKEEPER_ORIGIN: "https://gatekeeper.gmac.io",
  });
  t.after(() => wrongPolicy.runtime.dispose());

  for (const [runtime, host] of [
    [wrongPolicy.runtime, base],
    [crossed.runtime, base],
    [valid.runtime, "https://alias.example"],
  ] as const) {
    const config = await runtime.dispatchFetch(host + "/auth/config");
    const health = await runtime.dispatchFetch(host + "/health");
    assert.equal((await config.json()).signInReady, false);
    assert.equal((await health.json()).configured, false);
    assert.equal(health.headers.get("x-runway-version"), null);

    for (const path of [discovery, "/auth/start", "/auth/callback", "/api/me", "/mcp"]) {
      const response = await runtime.dispatchFetch(host + path, {
        headers,
        method: path === "/mcp" ? "POST" : "GET",
        redirect: "manual",
      });

      assert.equal(response.status, 503, path);
      assert.equal(response.headers.get("location"), null);
      assert.equal((await response.json()).error.code, "authentication_not_configured");
    }
  }

  assert.deepEqual(crossed.verifications, []);
  assert.deepEqual(wrongPolicy.verifications, []);
  assert.deepEqual(valid.verifications, ["direct", "delegated", "direct", "delegated"]);
});

test("production uses its own Worker version, issuer and resource and rejects a reused PDP token", async (t) => {
  const base = "https://runway.gmac.io";
  const stage = "https://runway-delivery-staging.gmac.workers.dev";
  const version = "00000000-0000-4000-8000-000000000012";
  const worker = await mcpWorker({
    RUNWAY_HOSTED_STAGE: "production",
    KANBANGER_ORIGIN: "https://tasks.gmac.io",
    NATHAN_ISSUER: "https://id.gmac.io/api/auth",
    NATHAN_RESOURCE: base + "/mcp",
    NATHAN_SCOPES: "flightdeck:read flightdeck:write",
    CF_VERSION_METADATA: { id: version },
  });
  t.after(() => worker.runtime.dispose());
  const health = await worker.runtime.dispatchFetch(base + "/health");
  assert.equal(health.headers.get("x-runway-version"), version);
  const discovery = await worker.runtime.dispatchFetch(
    base + "/.well-known/oauth-protected-resource/mcp",
  );
  const metadata = await discovery.json();
  assert.equal(metadata.resource, base + "/mcp");
  assert.deepEqual(metadata.authorization_servers, ["https://id.gmac.io/mcp-oauth"]);
  const me = (host: string, pdp = "pdp-token") =>
    worker.runtime.dispatchFetch(host + "/api/me", {
      headers: { authorization: "Bearer direct", "x-gatekeeper-authorization": "Bearer " + pdp },
    });
  assert.equal((await me(stage)).status, 503);
  assert.deepEqual(worker.verifications, []);
  assert.equal((await me(base, "direct")).status, 401);
  assert.equal((await (await me(base)).json()).actor.issuer, "https://id.gmac.io/api/auth");
  worker.current.resource = stage + "/mcp";
  assert.equal((await me(base)).status, 401);
});

test("the unconfigured preview exposes health and discovery but never forwards a grant", async (t) => {
  const base = "https://runway-delivery-staging.gmac.workers.dev";
  const config = JSON.parse(await readFile("wrangler.jsonc", "utf8"));
  const fixture = await mcpWorker(
    { ...config.vars, CF_VERSION_METADATA: { id: "00000000-0000-4000-8000-000000000011" } },
    false,
  );
  t.after(() => fixture.runtime.dispose());
  const call = (path: string, token = "direct") =>
    fixture.runtime.dispatchFetch(base + path, {
      method: path === "/mcp" ? "POST" : "GET",
      redirect: "manual",
      headers: {
        accept: "text/html",
        authorization: "Bearer " + token,
        "x-gatekeeper-authorization": "Bearer pdp-token",
      },
    });
  assert.equal((await (await call("/health")).json()).configured, false);
  assert.equal((await (await call("/auth/config")).json()).signInReady, false);
  assert.equal((await call("/.well-known/oauth-protected-resource/mcp")).status, 200);
  assert.equal((await call("/")).status, 303);
  for (const path of [
    "/auth/start",
    "/auth/callback",
    "/api/me",
    "/app.js",
    "/mcp",
    "/prototype/remote-builds.html",
    "/api/builds/defaults",
  ])
    for (const token of ["direct", "delegated"])
      assert.equal((await call(path, token)).status, 503);
  assert.deepEqual(fixture.verifications, []);
  assert.deepEqual(fixture.policyCalls, []);
});
