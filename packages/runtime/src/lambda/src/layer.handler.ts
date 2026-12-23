// Shared layer contract and logger utilities
import {
  DomainException,
  err,
  logger,
  type JsonObject,
  type JsonValue,
  type LayerRequest,
  type LayerResponse,
} from "@vf/shared";

// Internal Lambda handler types
import type { LayerPayload, LayerRegistry } from "@vf/runtime/lambda/src/types/lambda.types";

// Runtime guard validating incoming Lambda layer requests
function isLayerRequest(input: LayerRequest<JsonValue> | JsonValue): input is LayerRequest<JsonValue> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return false;
  const candidate = input as JsonObject;
  if (typeof candidate.op !== "string" || candidate.op.length === 0) return false;
  if (typeof candidate.ctx !== "object" || candidate.ctx === null || Array.isArray(candidate.ctx)) return false;
  const ctx = candidate.ctx as JsonObject;
  return typeof ctx.requestId === "string" && typeof ctx.ownerId === "string";
}

// Wrap an op-to-handler registry into a Lambda entry point
export function createLayerHandler(registry: LayerRegistry) {
  return async (event: LayerRequest<JsonValue> | JsonValue): Promise<LayerResponse<LayerPayload | void | undefined>> => {
    if (!isLayerRequest(event)) {
      return err("Validation", "Invalid layer request payload");
    }

    const fn = Object.hasOwn(registry, event.op) ? registry[event.op] : undefined;
    if (!fn) {
      return err("Validation", `Unknown operation: ${event.op}`);
    }

    try {
      return await fn(event.payload, event.ctx);
    } catch (error) {
      // Unexpected errors throw across Lambda boundary so caller maps FunctionError to Upstream
      logger.error(error instanceof Error ? error : new Error(String(error)), { op: event.op, requestId: event.ctx.requestId });
      // Typed domain failures carry a message meant for the caller; anything else stays opaque
      if (error instanceof DomainException) return err(error.type, error.message);
      throw error;
    }
  };
}
