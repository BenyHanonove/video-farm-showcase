// Shared invoker port and response types
import type { Invoker, JsonValue, LayerResponse, RequestContext } from "@vf/shared";

// Read current render queue depth and running worker fleet status (read-only)
export async function getFleetQuery(
  invoker: Invoker,
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  return invoker.call("infrastructure", "fleet.status", {}, ctx);
}
