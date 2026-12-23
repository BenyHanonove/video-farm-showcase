// Shared invoker port and response types
import type { Invoker, JsonValue, LayerResponse, RequestContext } from "@vf/shared";

// Get the caller's active models and key flag (read-only)
export async function userModelsQuery(
  invoker: Invoker,
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  return invoker.call("infrastructure", "userRead.get", {}, ctx);
}
