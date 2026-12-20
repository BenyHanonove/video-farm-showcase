// Shared invoker port and response helpers
import { err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain DTO contracts and projection helpers
import type { VideoMetricDto } from "@vf/insights/domain/insights.contract";
import { toVideoMetricDto, type VideoMetricRow } from "@vf/insights/domain/metrics.domain";

// Internal ownership check helper
import { assertChannelOwner } from "@vf/insights/application/queries/src/assertChannelOwner.query";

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
