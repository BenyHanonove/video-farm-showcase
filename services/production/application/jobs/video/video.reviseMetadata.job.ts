// Shared invoker port and response types
import { ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// Re-run metadata and thumbnail generation with the owner's comments; duplicate deliveries are harmless
export async function runReviseMetadataJob(
  invoker: Invoker,
  input: { channelId: string; videoId: string; scope: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ revised: boolean }>> {
  const video = await invoker.call<VideoDto>("infrastructure", "videoRepo.getById", { id: input.videoId }, ctx);
  if (!video.ok) return video;
  // Only a video still waiting for its revision is worked on; a duplicate delivery finds it already done
  if (video.data.status !== "changes_requested") return ok({ revised: false });

  const finalized = await invoker.call("infrastructure", "build.finalize", {
    channelId: input.channelId,
    videoId: input.videoId,
    revise: true,
  }, ctx);
  if (finalized.ok) {
    const restored = await invoker.call("infrastructure", "videoRepo.updateStatus", {
      channelId: input.channelId,
      id: input.videoId,
      status: "awaiting_approval",
      from: ["changes_requested"],
    }, ctx);
    if (!restored.ok) return restored;
    return ok({ revised: true });
  }

  // Failure: tell the owner why, put the video back in review, and let the caller retry through Lambda async retry
  await invoker.call("infrastructure", "videoRepo.addComment", {
    id: input.videoId,
    text: `revision failed: ${finalized.error.message}`.slice(0, 2000),
    scope: input.scope,
    timestamp: video.data.timestamp,
  }, ctx);
  await invoker.call("infrastructure", "videoRepo.updateStatus", {
    channelId: input.channelId,
    id: input.videoId,
    status: "awaiting_approval",
    from: ["changes_requested"],
  }, ctx);
  return finalized;
}
