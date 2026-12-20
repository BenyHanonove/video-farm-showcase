// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Job handlers
import { runReviseMetadataJob } from "@vf/production/application/jobs/video/video.reviseMetadata.job";

// Register all production background job handlers
export function productionJobs(invoker: Invoker): LayerRegistry {
  return {
    "production.job.reviseMetadata": (payload, ctx) =>
      runReviseMetadataJob(invoker, payload as { channelId: string; videoId: string; scope: string }, ctx),
  };
}
