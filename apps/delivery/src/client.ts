import { DeliveryError, requireCondition as ensure, validId } from "@flightdeckhq/delivery";
import { Schema } from "effect";
import type { AuthContext, DeliveryEnv } from "./bindings.ts";
import type { RpcEnvelope, RpcOperation } from "./objects.ts";
export interface DeliveryCaller {
  call(workspaceId: string, operation: RpcOperation): Promise<RpcEnvelope>;
}
export function deliveryCaller(env: DeliveryEnv, auth: AuthContext): DeliveryCaller {
  return {
    call: (workspaceId, operation) => {
      ensure(validId(workspaceId), "invalid_workspace", "A workspace identity is required.", 400);
      return env.DELIVERY.get(env.DELIVERY.idFromName(workspaceId)).call(
        auth,
        workspaceId,
        operation,
      );
    },
  };
}
export async function invoke<S extends Schema.ConstraintDecoder<unknown>>(
  caller: DeliveryCaller,
  workspaceId: string,
  operation: RpcOperation,
  schema: S,
): Promise<S["Type"]> {
  const result = await caller.call(workspaceId, operation);
  if (!result.ok)
    throw new DeliveryError(
      result.error.code,
      result.error.message,
      result.error.status,
      result.error.details,
    );
  try {
    return Schema.decodeUnknownSync(schema)(result.value);
  } catch {
    throw new DeliveryError(
      "invalid_coordinator_response",
      "The durable coordinator returned an invalid response.",
      502,
    );
  }
}
