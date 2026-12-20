// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Query handlers
import { getChannelMetricsQuery } from "@vf/insights/application/queries/channel/channelMetrics.get";
import { getSummaryQuery } from "@vf/insights/application/queries/summary/summary.get";
import { getVideoMetricsQuery } from "@vf/insights/application/queries/video/videoMetrics.get";

// Register all insights query handlers
export function insightsQueries(invoker: Invoker): LayerRegistry {
  return {
    "insights.query.channelMetrics": (payload, ctx) =>
      getChannelMetricsQuery(invoker, payload as { channelId: string; from?: string; to?: string }, ctx),
    "insights.query.videoMetrics": (payload, ctx) =>
      getVideoMetricsQuery(invoker, payload as { videoId: string; channelId?: string; from?: string; to?: string }, ctx),
    "insights.query.summary": (payload, ctx) =>
      getSummaryQuery(invoker, (payload ?? {}) as { days?: number; channelIds?: string[] }, ctx),
  };
}
