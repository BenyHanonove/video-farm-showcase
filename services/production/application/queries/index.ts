// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Query handlers
import { getCostsQuery } from "@vf/production/application/queries/costs/costs.get";
import { getFleetQuery } from "@vf/production/application/queries/fleet/fleet.get";
import { getVideoQuery } from "@vf/production/application/queries/video/video.get";
import { getVideoScriptQuery } from "@vf/production/application/queries/video/video.script";
import { listVideosQuery } from "@vf/production/application/queries/video/videos.list";
import { getVideoChatQuery } from "@vf/production/application/queries/videoChat/videoChat.get";

// Register all production query handlers
export function productionQueries(invoker: Invoker): LayerRegistry {
  return {
    "production.query.list": (payload, ctx) =>
      listVideosQuery(invoker, (payload ?? {}) as { channelId?: string; status?: string; limit?: number; cursor?: string }, ctx),
    "production.query.get": (payload, ctx) => getVideoQuery(invoker, payload as { id: string }, ctx),
    "production.query.script": (payload, ctx) => getVideoScriptQuery(invoker, payload as { id: string }, ctx),
    "production.query.getChat": (payload, ctx) => getVideoChatQuery(invoker, payload as { id: string }, ctx),
    "production.query.costs": (payload, ctx) =>
      getCostsQuery(invoker, (payload ?? {}) as { channelId?: string; from?: number; to?: number }, ctx),
    "production.query.fleet": (_payload, ctx) => getFleetQuery(invoker, ctx),
  };
}
