// Shared response helpers and request context
import { ok, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS read model enforcing AiSelectionTableSchema validation
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";

// Table schema and public DTO type
import { AiSelectionTableSchema, type SelectionDto } from "@vf/ai/domain/user/user.schema";

// Fetch the caller's selected models, empty when there is no row
export async function getUserSelection(
  client: DynamoReadClient,
  tableName: string,
  ctx: RequestContext,
): Promise<LayerResponse<SelectionDto>> {
  const model = new DynamoReadModel(client, tableName, AiSelectionTableSchema);
  const res = await model.get({ userId: ctx.ownerId });
  if (!res.ok) return res;
  if (res.data === null) return ok({});
  const { userId: _userId, ...dto } = res.data;
  void _userId;
  return ok(dto);
}
