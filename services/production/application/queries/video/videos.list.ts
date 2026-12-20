// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// List videos with computed totals (read-only)
export async function listVideosQuery(
  invoker: Invoker,
  input: { channelId?: string; status?: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto[]>> {
  return invoker.call<VideoDto[]>("infrastructure", "videoRepo.list", input, ctx);
}
