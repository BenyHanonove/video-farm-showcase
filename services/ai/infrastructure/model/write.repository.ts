// Shared types and helpers
import { err, ok, type LayerResponse, type ModelStep, type ModelStepConfig, type RequestContext } from "@vf/shared";

// Runtime CQRS write model enforcing AiChannelModelTableSchema validation
import { DynamoWriteModel, type DynamoWriteClient } from "@vf/runtime";

// Domain table schema and record/DTO types
import {
  AiChannelModelTableSchema,
  type AiChannelModelRecord,
  type ModelSettingDtoContract,
} from "@vf/ai/domain/model/model.schema";

// Save an owner-scoped per-channel model override in the channel model table
export async function putModelSetting(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; step: ModelStep } & ModelStepConfig,
  ctx: RequestContext,
): Promise<LayerResponse<ModelSettingDtoContract>> {
  const model = new DynamoWriteModel(writeClient, tableName, AiChannelModelTableSchema);
  const record: AiChannelModelRecord = {
    channelId: input.channelId,
    step: input.step,
    owner: ctx.ownerId,
    provider: input.provider,
    model: input.model,
    params: input.params ?? {},
    ...(input.fallbackModel ? { fallbackModel: input.fallbackModel } : {}),
    timestamp: Date.now(),
  };
  const res = await model.put(record, {
    conditionExpression: "attribute_not_exists(channelId) OR #owner = :owner",
    expressionAttributeNames: { "#owner": "owner" },
    expressionAttributeValues: { ":owner": ctx.ownerId },
  });
  if (!res.ok) {
    if (res.error.type === "Conflict") {
      return err("Forbidden", "Cannot modify model setting owned by another user");
    }
    return res;
  }
  const { owner: _strippedOwner, ...dto } = res.data;
  void _strippedOwner;
  return ok(dto);
}
