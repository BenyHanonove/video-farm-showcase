// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// Reject a video (terminal)
export async function rejectVideoCommand(
  invoker: Invoker,
  input: { id: string; timestamp: number; reason?: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  return invoker.call<VideoDto>("infrastructure", "videoRepo.reject", input, ctx);
}
