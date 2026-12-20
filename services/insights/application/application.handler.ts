// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Application CQRS commands and queries
import {
  completeLinkCommand,
  startLinkCommand,
  syncNowCommand,
  unlinkCommand,
} from "@vf/insights/application/insights.command";
import {
  getChannelMetricsQuery,
  getSummaryQuery,
  getVideoMetricsQuery,
} from "@vf/insights/application/insights.query";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();

// Composition root for vf-[dev-]insights-application
export const handler = createLayerHandler({
  "insights.command.startLink": (payload, ctx) =>
    startLinkCommand(invoker, payload as { channelId: string }, ctx),
  "insights.command.completeLink": (payload, ctx) =>
    completeLinkCommand(invoker, payload as { code?: string; state?: string }, ctx),
  "insights.command.unlink": (payload, ctx) =>
    unlinkCommand(invoker, payload as { channelId: string }, ctx),
  "insights.command.syncNow": (payload, ctx) =>
    syncNowCommand(invoker, payload as { channelId: string }, ctx),
  "insights.query.channelMetrics": (payload, ctx) =>
    getChannelMetricsQuery(invoker, payload as { channelId: string; from?: string; to?: string }, ctx),
  "insights.query.videoMetrics": (payload, ctx) =>
    getVideoMetricsQuery(invoker, payload as { videoId: string; channelId?: string; from?: string; to?: string }, ctx),
  "insights.query.summary": (payload, ctx) =>
    getSummaryQuery(invoker, (payload ?? {}) as { days?: number; channelIds?: string[] }, ctx),
});
