// Shared response helpers and request context
import { err, ok, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS read model enforcing ChannelTableSchema validation on reads
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Domain types and DTO projection
import { toChannelDto } from "@vf/channels/domain/channel/channel.rules";
import { type ChannelDto } from "@vf/channels/domain/channel/channel.types";
import { ChannelTableSchema, type ChannelRecordContract } from "@vf/channels/domain/channel/channel.schema";

// Fetch a single channel record belonging to the caller (never reads name# guard rows)
export async function getChannelRecord(
  client: DynamoReadClient,
  tableName: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelRecordContract>> {
  if (id.startsWith("name#")) {
    return err("NotFound", `Channel "${id}" not found`);
  }
  const model = new DynamoReadModel(client, tableName, ChannelTableSchema);
  const res = await model.get({ owner: ctx.ownerId, id });
  if (!res.ok) return res;
  if (res.data === null) return err("NotFound", `Channel "${id}" not found`);
  return ok(res.data);
}

// Fetch a single public channel DTO belonging to the caller
export async function getChannel(
  client: DynamoReadClient,
  tableName: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const record = await getChannelRecord(client, tableName, id, ctx);
  if (!record.ok) return record;
  return ok(toChannelDto(record.data));
}

// Query all channel items for the owner, filtering out name# uniqueness guard rows
export async function listChannels(
  client: DynamoReadClient,
  tableName: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto[]>> {
  const model = new DynamoReadModel(client, tableName, ChannelTableSchema);
  const res = await model.query({
    KeyConditionExpression: "#owner = :owner",
    FilterExpression: "NOT begins_with(#id, :namePrefix)",
    ExpressionAttributeNames: { "#owner": "owner", "#id": "id" },
    ExpressionAttributeValues: {
      ":owner": ctx.ownerId,
      ":namePrefix": "name#",
    },
  });
  if (!res.ok) return res;
  return ok(res.data.items.map(toChannelDto));
}
