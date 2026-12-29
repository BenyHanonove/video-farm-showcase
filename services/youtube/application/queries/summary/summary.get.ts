// Shared invoker port, ULID validator, and response helpers
import { err, UlidSchema, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain DTO contracts and metric row types
import type { InsightsSummaryDto, YoutubeLinkSummaryDto } from "@vf/youtube/domain/insights.contract";
import type { ChannelMetricRow, VideoMetricRow } from "@vf/youtube/domain/metrics.domain";

// Internal ownership check helper
import { assertChannelOwner } from "@vf/youtube/application/queries/channel/channelOwner.assert";

const MAX_SUMMARY_CHANNELS = 50;

export async function getSummaryQuery(
  invoker: Invoker,
  input: { days?: number; channelIds?: string[] },
  ctx: RequestContext,
): Promise<LayerResponse<InsightsSummaryDto>> {
  const rawDays = input.days ?? 28;
  if (!Number.isInteger(rawDays) || rawDays < 1 || rawDays > 365) {
    return err("Validation", "days must be an integer between 1 and 365");
  }

  let channelIds: string[];
  if (input.channelIds !== undefined) {
    if (input.channelIds.length > MAX_SUMMARY_CHANNELS) {
      return err("Validation", `At most ${MAX_SUMMARY_CHANNELS} channelIds are allowed`);
    }
    for (const channelId of input.channelIds) {
      if (!UlidSchema.safeParse(channelId).success) {
        return err("Validation", `Invalid channelId "${channelId}": must be a valid ULID`);
      }
      const owned = await assertChannelOwner(invoker, channelId, ctx);
      if (!owned.ok) return owned;
    }
    channelIds = input.channelIds;
  } else {
    const listed = await invoker.call<YoutubeLinkSummaryDto[]>(
      "infrastructure",
      "youtube.listLinks",
      {},
      ctx,
    );
    if (!listed.ok) return listed;
    channelIds = listed.data.slice(0, MAX_SUMMARY_CHANNELS).map((item) => item.channelId);
  }

  if (channelIds.length === 0) {
    return invoker.call<InsightsSummaryDto>("domain", "youtube.summarize", { channelRows: [], videoRows: [] }, ctx);
  }

  const now = new Date();
  const to = now.toISOString().slice(0, 10);
  const fromDate = new Date(now);
  fromDate.setUTCDate(fromDate.getUTCDate() - rawDays);
  const from = fromDate.toISOString().slice(0, 10);

  const rows = await invoker.call<{ channelRows: ChannelMetricRow[]; videoRows: VideoMetricRow[] }>(
    "infrastructure",
    "metrics.listAll",
    { channelIds, from, to },
    ctx,
  );
  if (!rows.ok) return rows;
  return invoker.call<InsightsSummaryDto>("domain", "youtube.summarize", rows.data, ctx);
}
