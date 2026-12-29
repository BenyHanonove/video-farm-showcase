// Shared invoker port, context, and response types
import type { Invoker, JsonValue, LayerResponse, RequestContext } from "@vf/shared";

// Query handlers
import { getFleetQuery } from "@vf/render/application/queries/fleet/fleet.get";

export type QueryHandler = (
  payload: JsonValue | object,
  ctx: RequestContext,
) => Promise<LayerResponse<JsonValue | object>>;

// Register render query handlers
export function createQueryHandlers(invoker: Invoker): Record<string, QueryHandler> {
  return {
    "render.query.fleet": (_payload, ctx) => getFleetQuery(invoker, ctx),
  };
}
