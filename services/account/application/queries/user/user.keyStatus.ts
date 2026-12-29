// Shared invoker port and response types
import type { Invoker, JsonValue, LayerResponse, RequestContext } from "@vf/shared";

// Get whether the caller has a key and its remaining budget (read-only)
export async function keyStatusQuery(
  invoker: Invoker,
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  return invoker.call("infrastructure", "userKey.status", {}, ctx);
}
