// Shared layer contract and logger utilities
import {
  err,
  logger,
  type JsonObject,
  type JsonValue,
  type LayerRequest,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Layer operation handler signature
export type LayerPayload = JsonValue | object;

export type OpHandler<P = LayerPayload, R = LayerPayload | void | undefined> = (
  payload: P,
  ctx: RequestContext,
) => Promise<LayerResponse<R>>;

export type LayerRegistry = Record<string, OpHandler<LayerPayload, LayerPayload | void | undefined>>;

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

    const fn = registry[event.op];
    if (!fn) {
      return err("Validation", `Unknown operation: ${event.op}`);
    }

    try {
      return await fn(event.payload, event.ctx);
    } catch (error) {
      // Unexpected errors throw across Lambda boundary so caller maps FunctionError to Upstream
      logger.error(error instanceof Error ? error : new Error(String(error)), { op: event.op, requestId: event.ctx.requestId });
      throw error;
    }
  };
}
