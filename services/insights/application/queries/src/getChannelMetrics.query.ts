// Shared invoker port and response helpers
import { ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain DTO contracts and projection helpers
import type { ChannelMetricDto } from "@vf/insights/domain/insights.contract";
import { toChannelMetricDto, type ChannelMetricRow } from "@vf/insights/domain/metrics.domain";

// Internal ownership check helper
import { assertChannelOwner } from "@vf/insights/application/queries/src/assertChannelOwner.query";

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
