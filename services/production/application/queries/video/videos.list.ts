// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// List one page of videos with computed totals (read-only)
export async function listVideosQuery(
  invoker: Invoker,
  input: { channelId?: string; status?: string; limit?: number; cursor?: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ items: VideoDto[]; nextCursor?: string }>> {
  return invoker.call<{ items: VideoDto[]; nextCursor?: string }>("infrastructure", "videoRepo.list", input, ctx);
}
