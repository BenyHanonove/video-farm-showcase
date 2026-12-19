// Shared invoker port and response helpers
import { err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain metric types
import type { ChannelMetricRow, VideoMetricRow } from "@vf/insights/domain/metrics";

export async function startLinkUseCase(
  invoker: Invoker,
  input: { channelId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ url: string }>> {
  const created = await invoker.call<{ state: string; clientId: string; redirectUri: string }>(
    "infrastructure",
    "oauth.createState",
    input,
    ctx,
  );
  if (!created.ok) return created;
  const url = await invoker.call<string>("domain", "insights.buildConsentUrl", created.data, ctx);
  if (!url.ok) return url;
  return ok({ url: url.data });
}

export async function completeLinkUseCase(
  invoker: Invoker,
  input: { code?: string; state?: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ linked: boolean }>> {
  if (!input.state || !input.code) {
    return err("Validation", "Missing code or state parameter");
  }
  const consumed = await invoker.call<{ channelId: string }>("infrastructure", "oauth.consumeState", { state: input.state }, ctx);
  if (!consumed.ok) return consumed;

  await invoker.call("infrastructure", "events.publish", {
    detailType: "youtube.linked",
    detail: { channelId: consumed.data.channelId, ytChannelId: `yt-${consumed.data.channelId}` },
  }, ctx);
  return ok({ linked: true });
}

export async function unlinkUseCase(
  invoker: Invoker,
  input: { channelId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ unlinked: boolean }>> {
  return invoker.call("infrastructure", "youtube.unlink", input, ctx);
}

export async function syncNowUseCase(
  invoker: Invoker,
  input: { channelId: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ synced: boolean; rows: number }>> {
  return invoker.call("infrastructure", "youtube.syncChannel", input, ctx);
}

export async function getChannelMetricsUseCase(
  invoker: Invoker,
  input: { channelId: string; from?: string; to?: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelMetricRow[]>> {
  return invoker.call("infrastructure", "metrics.listChannel", input, ctx);
}

export async function getVideoMetricsUseCase(
  invoker: Invoker,
  input: { videoId: string; from?: string; to?: string },
  ctx: RequestContext,
): Promise<LayerResponse<VideoMetricRow[]>> {
  return invoker.call("infrastructure", "metrics.listVideo", input, ctx);
}

export async function getSummaryUseCase(
  invoker: Invoker,
  input: { days?: number },
  ctx: RequestContext,
): Promise<LayerResponse<unknown>> {
  const rows = await invoker.call<{ channelRows: ChannelMetricRow[]; videoRows: VideoMetricRow[] }>(
    "infrastructure",
    "metrics.listAll",
    input,
    ctx,
  );
  if (!rows.ok) return rows;
  return invoker.call("domain", "insights.summarize", rows.data, ctx);
}
