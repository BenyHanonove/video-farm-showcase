// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Query handlers
import { getChannelQuery } from "@vf/channels/application/queries/channel/channel.get";
import { listChannelsQuery } from "@vf/channels/application/queries/channel/channel.list";

// Register all channels query handlers
export function channelsQueries(invoker: Invoker): LayerRegistry {
  return {
    "channels.query.list": (payload, ctx) =>
      listChannelsQuery(invoker, (payload ?? {}) as { archived?: boolean }, ctx),
    "channels.query.get": (payload, ctx) => getChannelQuery(invoker, payload as { id: string }, ctx),
  };
}
