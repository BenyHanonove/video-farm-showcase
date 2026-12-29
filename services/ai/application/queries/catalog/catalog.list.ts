// Shared invoker port and response types
import type { Invoker, JsonValue, LayerResponse, RequestContext } from "@vf/shared";

// List the caller's catalog models (read-only)
export async function listCatalogQuery(
  invoker: Invoker,
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  return invoker.call("infrastructure", "catalogRead.list", {}, ctx);
}
