// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// Shared env keys, DTO validation and response helpers
import { EnvKey, ok, parseInputDto, type JsonObject } from "@vf/shared";

// Runtime layer handler wrapper and read client type
import { createLayerHandler, type DynamoReadClient } from "@vf/runtime";

// The contract projection and the two reads this function offers
import { toChannelContract } from "@vf/channels/domain/channel/channel.rules";
import { CountByArtStyleRequestSchema, GetChannelRequestSchema } from "@vf/channels/domain/channel/channel.schema";
import { countByArtStyle, getChannel } from "@vf/channels/infrastructure/channel/read.repository";

// What other services may ask for: one of the caller's channels, or how many use an art style
export function createChannelsInternalHandler(deps: { client: DynamoReadClient; table: string }) {
  return createLayerHandler({
    "channel.get": async (payload, ctx) => {
      const request = parseInputDto(GetChannelRequestSchema, (payload ?? {}) as JsonObject, "GetChannelRequest");
      if (!request.ok) return request;
      const channel = await getChannel(deps.client, deps.table, request.data.id, ctx);
      return channel.ok ? ok(toChannelContract(channel.data)) : channel;
    },
    "channel.countByArtStyle": async (payload, ctx) => {
      const request = parseInputDto(CountByArtStyleRequestSchema, (payload ?? {}) as JsonObject, "CountByArtStyleRequest");
      if (!request.ok) return request;
      return countByArtStyle(deps.client, deps.table, request.data.artStyleId, ctx);
    },
  });
}

// Composition root for vf-[dev-]channels-internal
export const handler = createChannelsInternalHandler({
  client: DynamoDBDocumentClient.from(new DynamoDBClient({})) as object as DynamoReadClient,
  table: process.env[EnvKey.ChannelsChannelTableName] ?? "",
});
