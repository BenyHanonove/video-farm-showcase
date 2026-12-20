// Shared invoker port and response helpers
import { err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain metric types, DTO contracts, and projection helpers
import type {
  ChannelMetricDto,
  InsightsSummaryDto,
  VideoMetricDto,
} from "@vf/insights/domain/insights.contract";
import {
  toChannelMetricDto,
  toVideoMetricDto,
  type ChannelMetricRow,
  type VideoMetricRow,
} from "@vf/insights/domain/metrics.domain";

// Enforce channel ownership before executing channel-scoped operations
export async function assertChannelOwner(
  invoker: Invoker,
  channelId: string,
  ctx: RequestContext,
): Promise<LayerResponse<{ channelId: string; ownerId: string }>> {
  const ch = await invoker.call<{ channelId: string; ownerId: string } | null>(
    "infrastructure",
    "channel.get",
    { channelId, ownerId: ctx.ownerId },
    ctx,
  );
  if (!ch.ok) return ch;
  if (!ch.data || ch.data.ownerId !== ctx.ownerId) {
    return err("Forbidden", "Channel does not belong to caller");
  }
  return ok(ch.data);
}

export async function getChannelMetricsQuery(
  invoker: Invoker,
  input: { channelId: string; from?: string; to?: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelMetricDto[]>> {
  const owned = await assertChannelOwner(invoker, input.channelId, ctx);
  if (!owned.ok) return owned;
  const rows = await invoker.call<ChannelMetricRow[]>("infrastructure", "metrics.listChannel", input, ctx);
  if (!rows.ok) return rows;
  return ok(rows.data.map(toChannelMetricDto));
}

export async function getVideoMetricsQuery(
  invoker: Invoker,
  input: { videoId: string; channelId?: string; from?: string; to?: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoMetricDto[]>> {
  if (input.channelId) {
    const owned = await assertChannelOwner(invoker, input.channelId, ctx);
    if (!owned.ok) return owned;
  }
  const rows = await invoker.call<VideoMetricRow[]>("infrastructure", "metrics.listVideo", input, ctx);
  if (!rows.ok) return rows;
  if (input.channelId) {
    const prefix = `${input.channelId}#`;
    return ok(rows.data.filter((row) => row.channelVideo.startsWith(prefix)).map(toVideoMetricDto));
  }
  const channelIds = new Set<string>();
  for (const row of rows.data) {
    const [channelId = ""] = row.channelVideo.split("#");
    if (!channelId) {
      return err("Forbidden", "Channel does not belong to caller");
    }
    channelIds.add(channelId);
  }
  for (const channelId of channelIds) {
    const owned = await assertChannelOwner(invoker, channelId, ctx);
    if (!owned.ok) return owned;
  }
  return ok(rows.data.map(toVideoMetricDto));
}

export async function getSummaryQuery(
  invoker: Invoker,
  input: { days?: number; channelIds?: string[] },
  ctx: RequestContext,
): Promise<LayerResponse<InsightsSummaryDto>> {
  const rawDays = input.days ?? 28;
  if (!Number.isFinite(rawDays) || rawDays <= 0 || rawDays > 365) {
    return err("Validation", "days must be between 1 and 365");
  }
  const channelIds = input.channelIds ?? [];
  if (channelIds.length === 0) {
    return invoker.call<InsightsSummaryDto>("domain", "insights.summarize", { channelRows: [], videoRows: [] }, ctx);
  }
  for (const channelId of channelIds) {
    const owned = await assertChannelOwner(invoker, channelId, ctx);
    if (!owned.ok) return owned;
  }
  const days = Math.floor(rawDays);
  const now = new Date();
  const to = now.toISOString().slice(0, 10);
  const fromDate = new Date(now);
  fromDate.setUTCDate(fromDate.getUTCDate() - days);
  const from = fromDate.toISOString().slice(0, 10);

  const rows = await invoker.call<{ channelRows: ChannelMetricRow[]; videoRows: VideoMetricRow[] }>(
    "infrastructure",
    "metrics.listAll",
    { channelIds, from, to },
    ctx,
  );
  if (!rows.ok) return rows;
  return invoker.call<InsightsSummaryDto>("domain", "insights.summarize", rows.data, ctx);
}
