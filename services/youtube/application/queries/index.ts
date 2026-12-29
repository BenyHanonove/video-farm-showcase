// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Query handlers
import { getChannelMetricsQuery } from "@vf/youtube/application/queries/channel/channelMetrics.get";
import { listYoutubeLinksQuery } from "@vf/youtube/application/queries/link/links.list";
import { getSummaryQuery } from "@vf/youtube/application/queries/summary/summary.get";
import { getVideoMetricsQuery } from "@vf/youtube/application/queries/video/videoMetrics.get";

// Register all youtube query handlers
export function youtubeQueries(invoker: Invoker): LayerRegistry {
  return {
    "youtube.query.links": (_payload, ctx) =>
      listYoutubeLinksQuery(invoker, ctx),
    "youtube.query.channelMetrics": (payload, ctx) =>
      getChannelMetricsQuery(invoker, payload as { channelId: string; from?: string; to?: string }, ctx),
    "youtube.query.videoMetrics": (payload, ctx) =>
      getVideoMetricsQuery(invoker, payload as { videoId: string; channelId?: string; from?: string; to?: string }, ctx),
    "youtube.query.summary": (payload, ctx) =>
      getSummaryQuery(invoker, (payload ?? {}) as { days?: number; channelIds?: string[] }, ctx),
  };
}
