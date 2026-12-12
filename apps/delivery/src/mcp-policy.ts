import { requireCondition as ensure } from "@flightdeckhq/delivery";
import { Array, Schema } from "effect";
import type { applicationGrant } from "./auth.ts";

export type ApplicationGrant = Awaited<ReturnType<typeof applicationGrant>>;

export type ToolScope = "flightdeck:read" | "flightdeck:write" | "runway:secrets:read";

const identifier = Schema.String.check(Schema.isPattern(/^[^\s\p{Cc}]{1,256}$/u));

const reserved = new Set([
  "openid",
  "profile",
  "email",
  "address",
  "phone",
  "offline_access",
  "nathan",
]);

function validHints(scopes: readonly string[]) {
  return (
    new Set(scopes).size === scopes.length &&
    Array.every(scopes, (key) => !reserved.has(key) && !key.startsWith("nathan:"))
  );
}

const scope = Schema.String.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[a-z][a-z0-9_.-]*(?::[a-z][a-z0-9_.-]*)*$/),
);

const toolName = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.-]{1,128}$/));

const validToolName = Schema.is(toolName);

const validIdentity = Schema.is(
  Schema.Struct({
    active: Schema.Literal(true),
    exp: Schema.Int,
    sub: identifier,
    clientId: identifier,
    grantId: identifier,
    principalKind: Schema.Literal("agent"),
    scopes: Schema.NonEmptyArray(scope).check(Schema.isMaxLength(200)),
  }),
);

const validPolicy = Schema.is(
  Schema.Struct({
    enforced: Schema.Boolean,
    allowed: Schema.Array(toolName).check(Schema.isMaxLength(200)),
    needScopes: Schema.Record(
      Schema.String,
      Schema.NonEmptyArray(scope).check(Schema.isMaxLength(20)),
    ),
  }),
);

/** Only the application-pinned Nathan verifier supplies this request's decision. */
export function mcpToolAccess(grant: ApplicationGrant) {
  ensure(
    validIdentity(grant) &&
      grant.scope === grant.scopes.join(" ") &&
      new Set(grant.scopes).size === grant.scopes.length &&
      grant.exp * 1000 > Date.now(),
    "invalid_grant",
    "A current Nathan agent grant is required.",
    401,
  );
  const policy = grant.tools;
  ensure(
    validPolicy(policy) &&
      new Set(policy.allowed).size === policy.allowed.length &&
      policy.allowed.length + Object.keys(policy.needScopes).length <= 200 &&
      Array.every(
        Object.entries(policy.needScopes),
        ([name, scopes]) =>
          validToolName(name) && !policy.allowed.includes(name) && validHints(scopes),
      ),
    "invalid_tool_policy",
    "Nathan did not return a valid tool decision.",
    503,
  );
  const allowed = new Set(policy.allowed);

  return (name: string, required: ToolScope) =>
    grant.scopes.includes(required) && (!policy.enforced || allowed.has(name));
}
