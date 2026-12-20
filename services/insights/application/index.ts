// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Application commands and queries
import { completeLinkCommand } from "@vf/insights/application/commands/src/completeLink.command";
import { startLinkCommand } from "@vf/insights/application/commands/src/startLink.command";
import { syncNowCommand } from "@vf/insights/application/commands/src/syncNow.command";
import { unlinkCommand } from "@vf/insights/application/commands/src/unlink.command";
import { getChannelMetricsQuery } from "@vf/insights/application/queries/src/getChannelMetrics.query";
import { getSummaryQuery } from "@vf/insights/application/queries/src/getSummary.query";
import { getVideoMetricsQuery } from "@vf/insights/application/queries/src/getVideoMetrics.query";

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
