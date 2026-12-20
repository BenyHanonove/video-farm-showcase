// Shared layer contract and logger utilities
import {
  err,
  logger,
  type LayerRequest,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Layer operation handler signature
export type OpHandler<P = unknown, R = unknown> = (
  payload: P,
  ctx: RequestContext,
) => Promise<LayerResponse<R>>;

export type LayerRegistry = Record<string, OpHandler<unknown, unknown>>;

// Runtime guard validating incoming Lambda layer requests
function isLayerRequest(input: unknown): input is LayerRequest<unknown> {
  if (typeof input !== "object" || input === null) return false;
  const candidate = input as Record<string, unknown>;
  if (typeof candidate.op !== "string" || candidate.op.length === 0) return false;
  if (typeof candidate.ctx !== "object" || candidate.ctx === null) return false;
  const ctx = candidate.ctx as Record<string, unknown>;
  return typeof ctx.requestId === "string" && typeof ctx.ownerId === "string";
}

// Wrap an op-to-handler registry into a Lambda entry point
export function createLayerHandler(registry: LayerRegistry) {
  return async (event: unknown): Promise<LayerResponse<unknown>> => {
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
