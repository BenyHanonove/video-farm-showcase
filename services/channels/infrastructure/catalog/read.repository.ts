// Shared response helpers, request context, and table schema
import { ModelCatalogTableSchema, ok, type LayerResponse, type ModelCatalogRecord, type RequestContext } from "@vf/shared";

// Runtime CQRS read model enforcing ModelCatalogTableSchema validation
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Public DTO type
import type { CatalogModelDto } from "@vf/channels/domain/catalog/catalog.schema";

// Strip the storage-only owner
function toCatalogModelDto(record: ModelCatalogRecord): CatalogModelDto {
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
  const model = new DynamoReadModel(client, tableName, ModelCatalogTableSchema);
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
  const model = new DynamoReadModel(client, tableName, ModelCatalogTableSchema);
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
