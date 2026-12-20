// Shared invoker port and response types
import type { Invoker, JsonValue, LayerResponse, RequestContext } from "@vf/shared";

// List available models filtered by output modality (read-only)
export async function listModelsQuery(
  invoker: Invoker,
  input: { output?: string },
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  return invoker.call("infrastructure", "ai.listModels", input, ctx);
}
