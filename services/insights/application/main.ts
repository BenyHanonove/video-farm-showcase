// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Application use cases
import {
  completeLinkUseCase,
  getChannelMetricsUseCase,
  getSummaryUseCase,
  getVideoMetricsUseCase,
  startLinkUseCase,
  syncNowUseCase,
  unlinkUseCase,
} from "@vf/insights/application/use-cases";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();

// Composition root for vf-[dev-]insights-application
export const handler = createLayerHandler({
  "insights.command.startLink": (payload, ctx) =>
    startLinkUseCase(invoker, payload as { channelId: string }, ctx),
  "insights.command.completeLink": (payload, ctx) =>
    completeLinkUseCase(invoker, payload as { code?: string; state?: string }, ctx),
  "insights.command.unlink": (payload, ctx) =>
    unlinkUseCase(invoker, payload as { channelId: string }, ctx),
  "insights.command.syncNow": (payload, ctx) =>
    syncNowUseCase(invoker, payload as { channelId: string }, ctx),
  "insights.query.channelMetrics": (payload, ctx) =>
    getChannelMetricsUseCase(invoker, payload as { channelId: string; from?: string; to?: string }, ctx),
  "insights.query.videoMetrics": (payload, ctx) =>
    getVideoMetricsUseCase(invoker, payload as { videoId: string; channelId?: string; from?: string; to?: string }, ctx),
  "insights.query.summary": (payload, ctx) =>
    getSummaryUseCase(invoker, (payload ?? {}) as { days?: number; channelIds?: string[] }, ctx),
});
