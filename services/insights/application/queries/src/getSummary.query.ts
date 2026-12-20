// Shared invoker port and response helpers
import { err, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain DTO contracts and metric row types
import type { InsightsSummaryDto } from "@vf/insights/domain/insights.contract";
import type { ChannelMetricRow, VideoMetricRow } from "@vf/insights/domain/metrics.domain";

// Internal ownership check helper
import { assertChannelOwner } from "@vf/insights/application/queries/src/assertChannelOwner.query";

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
