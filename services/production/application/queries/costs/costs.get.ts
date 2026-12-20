// Shared invoker port and response types
import type { Invoker, JsonValue, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { CostEntry } from "@vf/production/domain/video.domain";

// Compute aggregated cost summary across matching videos (read-only)
export async function getCostsQuery(
  invoker: Invoker,
  input: { channelId?: string; from?: number; to?: number },
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  const entries = await invoker.call<{ entries: CostEntry[]; videos: number }>("infrastructure", "videoRepo.listCostEntries", input, ctx);
  if (!entries.ok) return entries;
  return invoker.call("domain", "cost.compute", { entries: entries.data.entries }, ctx);
}
