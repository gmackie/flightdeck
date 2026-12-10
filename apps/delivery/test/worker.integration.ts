import { strict as assert } from "node:assert";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type {
  ClearanceSubject,
  CommandResult,
  FlightEvent,
  FlightPlan,
  FlightRun,
} from "@flightdeckhq/delivery";
import { digest } from "@flightdeckhq/delivery";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";

const origin = "https://flightdeck.example";
const h = (character: string) => `sha256:${character.repeat(64)}`;
test("real workerd + SQLite DO: authenticated clearance, one dispatch, observed receipt, replay and restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "flightdeck-worker-"));
  let posts = 0;
  let subject: ClearanceSubject;
  let subjectDigest: string;
  let operation: { operationId: string } | undefined;
  const now = Date.now();
  const bindings = {
    FLIGHTDECK_ORIGIN: origin,
    NATHAN_ORIGIN: "https://id.example",
    NATHAN_ISSUER: "https://id.example/api/auth",
    NATHAN_RESOURCE: origin + "/mcp",
    NATHAN_CLIENT_ID: "registered-client",
    NATHAN_SCOPES: "flightdeck:read flightdeck:write",
    GATEKEEPER_ORIGIN: "https://policy.example",
    GATEKEEPER_RESOURCE: "https://policy.example",
    GATEKEEPER_SCOPES: "authzen:evaluate",
    FLIGHTDECK_GATEKEEPER_RESOURCES: JSON.stringify({ acme: { delivery: "registered-delivery" } }),
    EXECUTOR_ADAPTERS: JSON.stringify([
      { id: "tested-executor", revision: "v1", kinds: ["deploy"] },
    ]),
    VERIFY_ORIGIN: "https://verify.example",
    OPEN_APPROVAL_ORIGIN: "",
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
            const asset = path === "/" ? "/index.html" : path;
            const contentType = asset.endsWith(".html") ? "text/html" : "application/javascript";
            return new Response(await readFile(join(".assets", asset), "utf8"), {
              headers: { "content-type": contentType },
            });
          },
          GATEKEEPER: async (request: Request) => {
            assert.equal(new URL(request.url).origin, "https://policy.example");
            assert.equal(request.headers.get("authorization"), "Bearer policy-token");
            const input = (await request.json()) as {
              subject: { type: string; id: string };
              resource: { type: string; id: string };
            };
            assert.equal(input.subject.type, "identity");
            assert.equal(
              input.subject.id,
              "principal:https%3A%2F%2Fid.example%2Fapi%2Fauth:sub:operator",
            );
            assert.equal(input.resource.type, "gatekeeper-resource");
            return Response.json({ decision: input.resource.id === "registered-delivery" });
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
          EXECUTOR: async (request: Request) => {
            if (new URL(request.url).pathname.endsWith("/environments/staging"))
              return Response.json({ id: "staging", epoch: 7 });
            if (request.method === "POST") {
              posts++;
              operation = (await request.json()) as { operationId: string };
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
        script: `import { WorkerEntrypoint } from 'cloudflare:workers'; export class NathanVerifier extends WorkerEntrypoint { async mcpGrant({token,resource}) { if(token !== 'app-token' || this.ctx.props.applicationId !== 'flightdeck') return {active:false}; return {active:true,sub:'operator',clientId:'client',grantId:'grant',resource,scope:'flightdeck:read flightdeck:write',scopes:['flightdeck:read','flightdeck:write'],exp:Math.floor(Date.now()/1000)+3600,principalKind:'agent'}; } } export default {fetch(){return new Response('unused',{status:404})}};`,
      },
    ],
  };
  let mf = new Miniflare(convertV4MiniflareOptions(options));
  const request = async <T = unknown>(
    path: string,
    body?: unknown,
    key = crypto.randomUUID(),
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
    assert.equal(response.status, 200, JSON.stringify(value));
    return value;
  };
  try {
    const login = await mf.dispatchFetch(origin + "/login");
    assert.equal(login.status, 200);
    assert.match(await login.text(), /Sign in to Runway/);
    const appearance = await mf.dispatchFetch(origin + "/appearance.js");
    assert.equal(appearance.status, 200);
    assert.match(await appearance.text(), /runway-theme/);
    assert.match(appearance.headers.get("content-security-policy") ?? "", /script-src 'self';/);
    const openPrototype = (headers: HeadersInit) =>
      mf.dispatchFetch(origin + "/prototype/index.html", { headers, redirect: "manual" });
    assert.equal((await openPrototype({ accept: "text/html" })).status, 303);
    const reference = await openPrototype({
      authorization: "Bearer app-token",
      "x-gatekeeper-authorization": "Bearer policy-token",
    });
    assert.equal(reference.status, 200);
    assert.match(await reference.text(), /Design reference · Simulated data/);
    assert.equal((await mf.dispatchFetch(origin + "/api/me")).status, 401);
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
    const plan = await request<FlightPlan>("/api/v1/workspaces/acme/plans", {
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
    });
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
    await request(
      "/api/v1/workspaces/acme/flights",
      {
        planId: plan.id,
        planRevision: plan.revision,
        runId: "flight-1",
        inputs: {
          specification: {
            workspaceId: "acme",
            authority: "kanbanger",
            kind: "specification",
            id: "spec-1",
            revision: "revision-1",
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
      },
      "start-one",
    );
    const binding = await request<{ subject: ClearanceSubject; subjectDigest: string }>(
      "/api/v1/workspaces/acme/flights/flight-1/legs/deploy/binding",
    );
    subject = binding.subject;
    subjectDigest = binding.subjectDigest;
    const proof = { legId: "deploy", subjectDigest, verdictId: "verdict-1", approvalIds: [] };
    await request(
      "/api/v1/workspaces/acme/flights/flight-1/commands",
      { type: "grant", expectedVersion: 1, ...proof },
      "grant-one",
    );
    const dispatch = { type: "dispatch", expectedVersion: 2, ...proof };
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
    mf = new Miniflare(convertV4MiniflareOptions(options));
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
