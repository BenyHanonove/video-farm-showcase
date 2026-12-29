// Shared response helpers and request context
import { err, ok, type ChannelCountContract, type LayerResponse, type RequestContext } from "@vf/shared";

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

// Strip heavy bible fields for lightweight list projections
function toChannelListDto(record: ChannelRecordContract): ChannelDto {
  const dto = toChannelDto(record);
  return {
    id: dto.id,
    name: dto.name,
    language: dto.language,
    nicheSeed: dto.nicheSeed,
    status: dto.status,
    bibleStatus: dto.bibleStatus,
    ...(dto.bibleError ? { bibleError: dto.bibleError } : {}),
    artStyleId: dto.artStyleId,
    ...(dto.voiceId ? { voiceId: dto.voiceId } : {}),
    createdAt: dto.createdAt,
    timestamp: dto.timestamp,
  };
}

// Every channel of the owner, page by page, without the heavy bible fields
async function queryOwnChannels(
  client: DynamoReadClient,
  tableName: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelRecordContract[]>> {
  const model = new DynamoReadModel(client, tableName, ChannelTableSchema);
  const items: ChannelRecordContract[] = [];
  let lastKey: Record<string, string | number> | undefined;

  do {
    const res = await model.query({
      // name# guard rows sort after every ULID, and DynamoDB rejects filters on key attributes
      KeyConditionExpression: "#owner = :owner AND #id < :namePrefix",
      ProjectionExpression:
        "#owner, #id, #name, #language, nicheSeed, #status, bibleStatus, bibleError, artStyleId, voiceId, createdAt, #ts, lastEditor",
      ExpressionAttributeNames: {
        "#owner": "owner",
        "#id": "id",
        "#name": "name",
        "#language": "language",
        "#status": "status",
        "#ts": "timestamp",
      },
      ExpressionAttributeValues: {
        ":owner": ctx.ownerId,
        ":namePrefix": "name#",
      },
      ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
    });
    if (!res.ok) return res;
    items.push(...res.data.items);
    lastKey = res.data.lastEvaluatedKey;
  } while (lastKey);

  return ok(items);
}

// List either the archived channels or the others, never mixed
export async function listChannels(
  client: DynamoReadClient,
  tableName: string,
  ctx: RequestContext,
  opts: { archived?: boolean } = {},
): Promise<LayerResponse<ChannelDto[]>> {
  const all = await queryOwnChannels(client, tableName, ctx);
  if (!all.ok) return all;
  const wanted = all.data.filter((item) => (item.status === "archived") === (opts.archived ?? false));
  return ok(wanted.map(toChannelListDto));
}

// How many of the owner's channels use an art style; archived ones count, because they can come back
export async function countByArtStyle(
  client: DynamoReadClient,
  tableName: string,
  artStyleId: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelCountContract>> {
  const all = await queryOwnChannels(client, tableName, ctx);
  if (!all.ok) return all;
  return ok({ count: all.data.filter((item) => item.artStyleId === artStyleId).length });
}
