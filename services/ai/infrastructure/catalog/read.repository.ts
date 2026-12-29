// Shared response helpers and request context
import { ok, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS read model enforcing AiCatalogTableSchema validation
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Table schema, record and public DTO types
import { AiCatalogTableSchema, type AiCatalogRecord, type CatalogModelDto } from "@vf/ai/domain/catalog/catalog.schema";

// Strip the storage-only owner
function toCatalogModelDto(record: AiCatalogRecord): CatalogModelDto {
  const { owner: _owner, ...dto } = record;
  void _owner;
  return dto;
}

// Fetch one of the caller's catalog models, or null when absent
export async function getCatalogModel(
  client: DynamoReadClient,
  tableName: string,
  modelId: string,
  ctx: RequestContext,
): Promise<LayerResponse<CatalogModelDto | null>> {
  const model = new DynamoReadModel(client, tableName, AiCatalogTableSchema);
  const res = await model.get({ owner: ctx.ownerId, modelId });
  if (!res.ok) return res;
  return ok(res.data === null ? null : toCatalogModelDto(res.data));
}

// Query all of the caller's catalog models with pagination
export async function listCatalogModels(
  client: DynamoReadClient,
  tableName: string,
  ctx: RequestContext,
): Promise<LayerResponse<CatalogModelDto[]>> {
  const model = new DynamoReadModel(client, tableName, AiCatalogTableSchema);
  const items: CatalogModelDto[] = [];
  let lastKey: Record<string, string | number> | undefined;

  do {
    const res = await model.query({
      KeyConditionExpression: "#owner = :owner",
      ExpressionAttributeNames: { "#owner": "owner" },
      ExpressionAttributeValues: { ":owner": ctx.ownerId },
      ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
    });
    if (!res.ok) return res;
    items.push(...res.data.items.map(toCatalogModelDto));
    lastKey = res.data.lastEvaluatedKey;
  } while (lastKey);

  return ok(items);
}
