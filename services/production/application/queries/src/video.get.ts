// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// Get single video with presigned package URLs (read-only)
export async function getVideoQuery(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  return invoker.call<VideoDto>("infrastructure", "videoRepo.getById", input, ctx);
}
