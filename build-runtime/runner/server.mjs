import { createServer } from "node:http";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import { RunnerSupervisor } from "./supervisor.mjs";
import { exact } from "../src/core.mjs";
import { requireRunner, RUNNER_LIMITS } from "./protocol.mjs";

async function readBody(request) {
  requireRunner(
    request.headers["content-type"]?.split(";")[0] === "application/json",
    "INVALID_CONTENT_TYPE",
    "Runner requests require application/json.",
    415,
  );
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    requireRunner(
      length <= RUNNER_LIMITS.maxRequestBytes,
      "REQUEST_LIMIT",
      "Runner request exceeds its byte bound.",
      413,
    );
    chunks.push(chunk);
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    requireRunner(false, "INVALID_JSON", "Runner request must be valid UTF-8 JSON.");
  }
}

export function createSupervisorServer(supervisor, token) {
  requireRunner(
    typeof token === "string" && token.length >= 32,
    "RUNNER_CONFIG",
    "A private per-instance control credential is required.",
    503,
  );
  const expected = createHash("sha256").update(`Bearer ${token}`).digest();
  const bootId = randomUUID();
  return createServer(
    { maxHeaderSize: 8192, requestTimeout: 20_000, headersTimeout: 10_000 },
    async (request, response) => {
      try {
        const actual = createHash("sha256")
          .update(request.headers.authorization ?? "")
          .digest();
        requireRunner(
          timingSafeEqual(expected, actual),
          "UNAUTHORIZED",
          "Runner control authentication failed.",
          401,
        );
        await supervisor.ready;
        const url = new URL(request.url, "http://runner");
        requireRunner(
          !url.search,
          "INVALID_ROUTE",
          "Runner control URLs do not accept query parameters.",
        );
        let result;
        if (request.method === "GET" && url.pathname === "/health") {
          result = {
            ready: true,
            protocolVersion: 1,
            bootId,
            engine: supervisor.options.fixture ? "subprocess-fixture" : "bazel",
            bazelVersion: supervisor.options.bazelVersion,
            binaryDigest: supervisor.options.binaryDigest,
            imageDigest: supervisor.options.imageDigest,
          };
        } else {
          requireRunner(
            request.method === "POST",
            "METHOD_NOT_ALLOWED",
            "Runner method is not supported.",
            405,
          );
          const body = await readBody(request);
          if (url.pathname === "/v1/leases") {
            exact(
              body,
              ["submission", "snapshot", "providerReference"],
              "private runner submission",
            );
            result = await supervisor.submit(
              body.submission,
              body.snapshot,
              body.providerReference,
            );
          } else {
            const match = /^\/v1\/leases\/([^/]+)\/(poll|readback|cancel|export)$/.exec(
              url.pathname,
            );
            requireRunner(match, "NOT_FOUND", "Runner route was not found.", 404);
            const leaseId = decodeURIComponent(match[1]),
              operation = match[2];
            exact(
              body,
              [
                "workspaceId",
                "attemptId",
                "fence",
                ...(operation === "poll"
                  ? ["expiresAt"]
                  : operation === "cancel"
                    ? ["revocationFence"]
                    : []),
              ],
              "runner operation",
            );
            result = await supervisor[operation](leaseId, body);
          }
        }
        response.writeHead(200, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        response.end(JSON.stringify(result));
      } catch (error) {
        const known = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599;
        response.writeHead(known ? error.status : 503, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        response.end(
          JSON.stringify({
            error: {
              code: known ? error.code : "RUNNER_UNAVAILABLE",
              message: known ? error.message : "Runner operation could not be confirmed.",
            },
          }),
        );
      }
    },
  );
}

export async function startFromEnvironment(env = process.env) {
  const supervisor = new RunnerSupervisor({
    workspaceId: env.WORKSPACE_ID,
    stateDir: "/var/lib/flightdeck-runner",
    workRoot: "/work/flightdeck",
    executable: "/usr/local/bin/bazel",
    bazelVersion: env.RUNNER_BAZEL_VERSION,
    binaryDigest: `sha256:${env.RUNNER_BAZEL_SHA256}`,
    imageDigest: env.RUNNER_IMAGE_DIGEST,
    recipeDigests: JSON.parse(env.RUNNER_RECIPE_DIGESTS ?? "[]"),
    toolchainPolicy: env.RUNNER_TOOLCHAIN_POLICY ? JSON.parse(env.RUNNER_TOOLCHAIN_POLICY) : null,
  });
  await supervisor.ready;
  const server = createSupervisorServer(supervisor, env.RUNNER_CONTROL_TOKEN);
  server.listen(8080, "0.0.0.0");
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    server.close();
    await supervisor.close();
    server.closeAllConnections();
  };
  process.once("SIGTERM", () => {
    stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
  process.once("SIGINT", () => {
    stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
  return { server, supervisor };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startFromEnvironment().catch((error) => {
    // Log only stable failure codes; configuration can contain credentials.
    process.stderr.write(`${error.code ?? "RUNNER_STARTUP_FAILED"}\n`);
    process.exitCode = 1;
  });
}
