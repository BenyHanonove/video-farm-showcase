// Shared invoker port and response helpers
import { ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain DTO contracts
import type { YoutubeLinksResponse, YoutubeLinkSummaryDto } from "@vf/youtube/domain/insights.contract";

// List active YouTube channel links belonging to the caller
export async function listYoutubeLinksQuery(
  invoker: Invoker,
  ctx: RequestContext,
): Promise<LayerResponse<YoutubeLinksResponse>> {
  const res = await invoker.call<YoutubeLinkSummaryDto[]>(
    "infrastructure",
    "youtube.listLinks",
    {},
    ctx,
  );
  if (!res.ok) return res;
  return ok({ items: res.data });
}
