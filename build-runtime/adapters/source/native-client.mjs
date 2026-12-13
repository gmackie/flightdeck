import { assertSource, readJsonBounded, SourceAdapterError } from "./snapshot.mjs";

const READS = new Set(["acquire_plan", "file_read", "file_stat", "git_object_read"]);
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

// Source currently establishes owner identity at its trusted Site boundary.
// This client never synthesizes oai-authenticated-user-id. A configured token
// must be recognized by that real boundary; configuration is not qualification.
export function createNativeSourceClient({
  origin,
  accessToken,
  fetch: fetcher = globalThis.fetch,
  timeoutMs = 10000,
} = {}) {
  let target;
  if (origin !== undefined) {
    try {
      target = new URL(origin);
    } catch {
      throw new SourceAdapterError("SOURCE_CONFIGURATION", "Source origin is invalid.", 503);
    }
    assertSource(
      target.protocol === "https:" &&
        !target.username &&
        !target.password &&
        target.pathname === "/" &&
        !target.search &&
        !target.hash,
      "SOURCE_CONFIGURATION",
      "Native Source requires a fixed HTTPS origin without credentials, path, query or fragment.",
      503,
    );
  }
  assertSource(
    Number.isSafeInteger(timeoutMs) && timeoutMs >= 100 && timeoutMs <= 12000,
    "SOURCE_CONFIGURATION",
    "Source request timeout must be 100–12000 ms.",
    503,
  );
  if (accessToken !== undefined)
    assertSource(
      typeof accessToken === "string" &&
        accessToken.length >= 16 &&
        accessToken.length <= 8192 &&
        [...accessToken].every((character) => {
          const code = character.charCodeAt(0);
          return code > 0x20 && code !== 0x7f;
        }),
      "SOURCE_CONFIGURATION",
      "Source machine credential is invalid.",
      503,
    );
  return Object.freeze({
    configured: !!target && !!accessToken,
    async dispatch(operation, args) {
      assertSource(
        target && accessToken && typeof fetcher === "function",
        "SOURCE_UNCONFIGURED",
        "Native Source machine access has not been configured and qualified.",
        503,
      );
      assertSource(
        READS.has(operation),
        "SOURCE_OPERATION_UNSUPPORTED",
        "The build adapter only reads immutable Source inputs.",
        422,
      );
      let response;
      try {
        response = await fetcher(
          new Request(new URL("/api/runtime/run", target), {
            method: "POST",
            redirect: "manual",
            signal: AbortSignal.timeout(timeoutMs),
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify({ operation, arguments: args }),
          }),
        );
      } catch {
        throw new SourceAdapterError(
          "SOURCE_UNAVAILABLE",
          "Native Source request did not complete.",
          503,
        );
      }
      assertSource(
        !response.redirected && !(response.status >= 300 && response.status < 400),
        "SOURCE_REDIRECT_REJECTED",
        "Source redirects are not followed.",
        502,
      );
      const announced = Number(response.headers.get("Content-Length") || 0);
      if (announced > MAX_RESPONSE_BYTES) {
        await response.body?.cancel();
        throw new SourceAdapterError(
          "SOURCE_LIMIT",
          "Source response exceeds its byte bound.",
          413,
        );
      }
      const body = await readJsonBounded(response.body, MAX_RESPONSE_BYTES, "Source response");
      if (!response.ok || body.error) {
        const denied = response.status === 401 || response.status === 403;
        throw new SourceAdapterError(
          denied ? "SOURCE_AUTHORIZATION_REQUIRED" : "SOURCE_UNAVAILABLE",
          denied
            ? "The configured machine identity is not authorized by native Source."
            : "Native Source could not serve the pinned input.",
          denied ? response.status : 503,
        );
      }
      assertSource(
        body.schemaVersion === 1 && body.synthetic === false && Object.hasOwn(body, "result"),
        "SOURCE_PROTOCOL_MISMATCH",
        "Expected a real Source runtime response.",
        502,
      );
      return body.result;
    },
  });
}
