// Shared response helpers and request context
import { err, ok, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS read model enforcing the table schema on reads
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Domain types and DTO projection
import { toArtStyleDto } from "@vf/channels/domain/artStyle/artStyle.rules";
import { ArtStyleTableSchema, type ArtStyleDto, type ArtStyleRecord } from "@vf/channels/domain/artStyle/artStyle.schema";

// One style of the caller; another owner's id reads as NotFound
export async function getArtStyleRecord(
  client: DynamoReadClient,
  tableName: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<ArtStyleRecord>> {
  const res = await new DynamoReadModel(client, tableName, ArtStyleTableSchema).get({ owner: ctx.ownerId, id });
  if (!res.ok) return res;
  if (res.data === null) return err("NotFound", `Art style "${id}" not found`);
  return ok(res.data);
}

export async function getArtStyle(
  client: DynamoReadClient,
  tableName: string,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<ArtStyleDto>> {
  const record = await getArtStyleRecord(client, tableName, id, ctx);
  if (!record.ok) return record;
  return ok(toArtStyleDto(record.data));
}

// All styles of the caller, oldest first
export async function listArtStyles(
  client: DynamoReadClient,
  tableName: string,
  ctx: RequestContext,
): Promise<LayerResponse<ArtStyleDto[]>> {
  const model = new DynamoReadModel(client, tableName, ArtStyleTableSchema);
  const items: ArtStyleDto[] = [];
  let lastKey: Record<string, string | number> | undefined;

  do {
    const res = await model.query({
      KeyConditionExpression: "#owner = :owner",
      ExpressionAttributeNames: { "#owner": "owner" },
      ExpressionAttributeValues: { ":owner": ctx.ownerId },
      ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
    });
    if (!res.ok) return res;
    items.push(...res.data.items.map(toArtStyleDto));
    lastKey = res.data.lastEvaluatedKey;
  } while (lastKey);

  return ok(items);
}
