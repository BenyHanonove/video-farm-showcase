// Shared response helpers, request context, and table schema
import { err, ModelCatalogTableSchema, ok, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS write model enforcing ModelCatalogTableSchema validation on returned attributes
import { DynamoWriteModel, type DynamoWriteClient } from "@vf/runtime";

// Domain DTO and input types
import type { CatalogModelDto, ValidatedCatalogModel } from "@vf/channels/domain/catalog/catalog.schema";

// Upsert the caller's catalog model in one write, keeping createdAt and refusing a capability change
export async function putCatalogModel(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: ValidatedCatalogModel,
  ctx: RequestContext,
): Promise<LayerResponse<CatalogModelDto>> {
  const model = new DynamoWriteModel(writeClient, tableName, ModelCatalogTableSchema);
  const res = await model.update(
    { owner: ctx.ownerId, modelId: input.modelId },
    {
      UpdateExpression:
        "SET #name = :name, capability = :capability, enabled = :enabled, createdAt = if_not_exists(createdAt, :now)",
      ConditionExpression: "attribute_not_exists(modelId) OR capability = :capability",
      ExpressionAttributeNames: { "#name": "name" },
      ExpressionAttributeValues: {
        ":name": input.name,
        ":capability": input.capability,
        ":enabled": input.enabled,
        ":now": Date.now(),
      },
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) {
    return res.error.type === "Conflict"
      ? err("Conflict", `Model "${input.modelId}" already exists with another capability`)
      : res;
  }
  if (res.data === null) return err("Upstream", "Catalog model was not returned after saving");
  const { owner: _owner, ...dto } = res.data;
  void _owner;
  return ok(dto);
}
