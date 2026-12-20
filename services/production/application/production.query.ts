// Shared invoker port and response types
import type { Invoker, JsonValue, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { CostEntry, VideoDto } from "@vf/production/domain/video.domain";

// List videos with computed totals (read-only)
export async function listVideosQuery(
  invoker: Invoker,
  input: { channelId?: string; status?: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto[]>> {
  return invoker.call<VideoDto[]>("infrastructure", "videoRepo.list", input, ctx);
}

// Get single video with presigned package URLs (read-only)
export async function getVideoQuery(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  return invoker.call<VideoDto>("infrastructure", "videoRepo.getById", input, ctx);
}

// Compute aggregated cost summary across matching videos (read-only)
export async function getCostsQuery(
  invoker: Invoker,
  input: { channelId?: string; from?: string; to?: string },
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  const entries = await invoker.call<{ entries: CostEntry[] }>("infrastructure", "videoRepo.listCostEntries", input, ctx);
  if (!entries.ok) return entries;
  return invoker.call("domain", "cost.compute", { entries: entries.data.entries }, ctx);
}

// Read current render queue depth and running worker fleet status (read-only)
export async function getFleetQuery(
  invoker: Invoker,
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  return invoker.call("infrastructure", "fleet.status", {}, ctx);
}
