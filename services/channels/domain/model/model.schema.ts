// External schema validation library
import { z } from "zod";

// Shared model step constants, DTO primitives, and DynamoDB table schema helper
import {
  defineDynamoTable,
  MODEL_STEP_VALUES,
  TimestampSchema,
} from "@vf/shared";

const ProviderNameSchema = z.enum(["mock", "openrouter"]);
const ModelStepSchema = z.enum(MODEL_STEP_VALUES);

// Full DynamoDB record schema; leftover for the bible jobs, which read overrides here until they ask the ai service
const ModelSettingRecordSchema = z
  .object({
    channelId: z.string().min(1),
    step: ModelStepSchema,
    owner: z.string().min(1).optional(),
    provider: ProviderNameSchema,
    model: z.string().min(1),
    params: z.record(z.string(), z.unknown()),
    fallbackModel: z.string().min(1).optional(),
    timestamp: TimestampSchema,
  })
  .strict();

// Declarative DynamoDB table schema
export const ModelSettingTableSchema = defineDynamoTable({
  logicalName: "ModelSetting",
  hashKey: "channelId",
  rangeKey: "step",
  recordSchema: ModelSettingRecordSchema,
  buildKey: (key: { channelId: string; step: string }) => ({
    channelId: key.channelId,
    step: key.step,
  }),
});
