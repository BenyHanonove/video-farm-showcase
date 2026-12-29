// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Query handlers
import { listArtStylesQuery } from "@vf/channels/application/queries/artStyle/artStyle.list";
import { listCatalogQuery } from "@vf/channels/application/queries/catalog/catalog.list";
import { getChannelQuery } from "@vf/channels/application/queries/channel/channel.get";
import { listChannelsQuery } from "@vf/channels/application/queries/channel/channel.list";
import { driveStatusQuery } from "@vf/channels/application/queries/drive/drive.status";
import { getChannelModelsQuery } from "@vf/channels/application/queries/model/model.get";
import { listModelsQuery } from "@vf/channels/application/queries/model/models.list";
import { listPromptsQuery } from "@vf/channels/application/queries/prompt/prompt.list";
import { keyStatusQuery } from "@vf/channels/application/queries/user/user.keyStatus";
import { userModelsQuery } from "@vf/channels/application/queries/user/user.models";

// Register all channels query handlers
export function channelsQueries(invoker: Invoker): LayerRegistry {
  return {
    "channels.query.list": (payload, ctx) =>
      listChannelsQuery(invoker, (payload ?? {}) as { archived?: boolean }, ctx),
    "channels.query.artStyles": (_payload, ctx) => listArtStylesQuery(invoker, ctx),
    "channels.query.prompts": (_payload, ctx) => listPromptsQuery(invoker, ctx),
    "channels.query.get": (payload, ctx) => getChannelQuery(invoker, payload as { id: string }, ctx),
    "channels.query.models": (payload, ctx) =>
      getChannelModelsQuery(invoker, payload as { channelId: string }, ctx),
    "channels.query.listModels": (payload, ctx) =>
      listModelsQuery(invoker, payload as { output?: string }, ctx),
    "channels.query.catalog": (_payload, ctx) => listCatalogQuery(invoker, ctx),
    "channels.query.userModels": (_payload, ctx) => userModelsQuery(invoker, ctx),
    "channels.query.keyStatus": (_payload, ctx) => keyStatusQuery(invoker, ctx),
    "channels.query.driveStatus": (_payload, ctx) => driveStatusQuery(invoker, ctx),
  };
}
