// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Query handlers
import { getCostsQuery } from "@vf/videos/application/queries/costs/costs.get";
import { getFleetQuery } from "@vf/videos/application/queries/fleet/fleet.get";
import { getVideoQuery } from "@vf/videos/application/queries/video/video.get";
import { getVideoScriptQuery } from "@vf/videos/application/queries/video/video.script";
import { listVideosQuery } from "@vf/videos/application/queries/video/videos.list";
import { getVideoChatQuery } from "@vf/videos/application/queries/videoChat/videoChat.get";

// Register all production query handlers
export function productionQueries(invoker: Invoker): LayerRegistry {
  return {
    "videos.query.list": (payload, ctx) =>
      listVideosQuery(invoker, (payload ?? {}) as { channelId?: string; status?: string; limit?: number; cursor?: string }, ctx),
    "videos.query.get": (payload, ctx) => getVideoQuery(invoker, payload as { id: string }, ctx),
    "videos.query.script": (payload, ctx) => getVideoScriptQuery(invoker, payload as { id: string }, ctx),
    "videos.query.getChat": (payload, ctx) => getVideoChatQuery(invoker, payload as { id: string }, ctx),
    "videos.query.costs": (payload, ctx) =>
      getCostsQuery(invoker, (payload ?? {}) as { channelId?: string; from?: number; to?: number }, ctx),
    "videos.query.fleet": (_payload, ctx) => getFleetQuery(invoker, ctx),
  };
}
