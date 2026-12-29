// Shared capability map, response helpers and request context
import { err, MODEL_CAPABILITIES, ok, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS write model enforcing AiSelectionTableSchema validation on returned attributes
import { DynamoWriteModel, type DynamoWriteClient } from "@vf/runtime";

// Table schema, DTO and input types
import { AiSelectionTableSchema, type SelectionDto, type SelectModelsInput } from "@vf/ai/domain/user/user.schema";

// Set the chosen active models, leaving the others untouched
export async function selectUserModels(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: SelectModelsInput,
  ctx: RequestContext,
): Promise<LayerResponse<SelectionDto>> {
  const sets: string[] = [];
  const values: Record<string, string | number> = { ":now": Date.now() };
  for (const { field } of Object.values(MODEL_CAPABILITIES)) {
    const modelId = input[field];
    if (modelId === undefined) continue;
    sets.push(`${field} = :${field}`);
    values[`:${field}`] = modelId;
  }
  sets.push("updatedAt = :now");

  const model = new DynamoWriteModel(writeClient, tableName, AiSelectionTableSchema);
  const res = await model.update(
    { userId: ctx.ownerId },
    {
      UpdateExpression: `SET ${sets.join(", ")}`,
      ExpressionAttributeValues: values,
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res;
  if (res.data === null) return err("Upstream", "Selected models were not returned after saving");
  const { userId: _userId, ...dto } = res.data;
  void _userId;
  return ok(dto);
}
