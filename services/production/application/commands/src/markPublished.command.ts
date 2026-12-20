// Shared invoker port, EventBridge publisher, validation helper, and response types
import { publishEvent, requireNonEmpty, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { VideoDto } from "@vf/production/domain/video.domain";

// Mark an approved video as published on YouTube and publish video.published
export async function markPublishedCommand(
  invoker: Invoker,
  input: { id: string; youtubeVideoId: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<VideoDto>> {
  const missing = requireNonEmpty(input.youtubeVideoId, "youtubeVideoId is required");
  if (missing) return missing;

  const published = await invoker.call<VideoDto>("infrastructure", "videoRepo.markPublished", input, ctx);
  if (!published.ok) return published;

  await publishEvent(
    invoker,
    "video.published",
    {
      channelId: published.data.channelId,
      videoId: published.data.id,
      youtubeVideoId: published.data.youtubeVideoId,
      ownerId: ctx.ownerId,
    },
    ctx,
  );
  return published;
}
