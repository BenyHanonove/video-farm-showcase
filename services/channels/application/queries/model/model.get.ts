// Shared invoker port and response types
import type { Invoker, JsonValue, LayerResponse, RequestContext } from "@vf/shared";

// Return effective model settings per step (override or SSM default, read-only)
export async function getChannelModelsQuery(
  invoker: Invoker,
  input: { channelId: string },
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  const owned = await invoker.call("infrastructure", "channelRepo.get", { id: input.channelId }, ctx);
  if (!owned.ok) return owned;

  return invoker.call("infrastructure", "modelRepo.listEffective", input, ctx);
}
