// Shared types and helpers
import type { LayerResponse, ModelStep, ModelStepConfig } from "@vf/shared";

// Runtime CQRS write model enforcing ModelSettingTableSchema validation
import { DynamoWriteModel, type DynamoWriteClient } from "@vf/runtime";

// Domain table schema and record type
import { ModelSettingTableSchema, type ModelSettingRecordContract } from "@vf/channels/domain/model/model.schema";

export type ModelSettingRecord = ModelSettingRecordContract;

// Save a per-channel model override in the ModelSetting table
export async function putModelSetting(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { channelId: string; step: ModelStep } & ModelStepConfig,
): Promise<LayerResponse<ModelSettingRecord>> {
  const model = new DynamoWriteModel(writeClient, tableName, ModelSettingTableSchema);
  const record: ModelSettingRecord = {
    channelId: input.channelId,
    step: input.step,
    provider: input.provider,
    model: input.model,
    params: input.params ?? {},
    ...(input.fallbackModel ? { fallbackModel: input.fallbackModel } : {}),
    timestamp: Date.now(),
  };
  return model.put(record);
}
