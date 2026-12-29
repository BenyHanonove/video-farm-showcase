// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Chat contract
import type { VideoChatTarget } from "@vf/videos/domain/videos.contract";

// Job handlers
import { runArchiveVideoJob } from "@vf/videos/application/jobs/video/video.archive.job";
import { runChatVideoJob } from "@vf/videos/application/jobs/video/video.chat.job";
import { runChatThumbnailJob } from "@vf/videos/application/jobs/video/video.chatThumbnail.job";
import { runReviseMetadataJob } from "@vf/videos/application/jobs/video/video.reviseMetadata.job";

// Register all production background job handlers
export function productionJobs(invoker: Invoker): LayerRegistry {
  return {
    "videos.job.archive": (payload, ctx) =>
      runArchiveVideoJob(invoker, payload as { channelId: string; videoId: string; round?: number }, ctx),
    "videos.job.reviseMetadata": (payload, ctx) =>
      runReviseMetadataJob(invoker, payload as { channelId: string; videoId: string; scope: string }, ctx),
    "videos.job.chat": (payload, ctx) =>
      runChatVideoJob(invoker, payload as { id: string; channelId: string; turnId: string; target: VideoChatTarget }, ctx),
    "videos.job.chatThumbnail": (payload, ctx) =>
      runChatThumbnailJob(invoker, payload as { channelId: string; videoId: string; messageId: string; note: string; runId: string }, ctx),
  };
}
