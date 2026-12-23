// External schema validation library
import { z } from "zod";

// Shared model step constants, DTO primitives, and DynamoDB table schema helper
import {
  defineDynamoTable,
  MODEL_STEP_VALUES,
  TimestampSchema,
} from "@vf/shared";

export const ProviderNameSchema = z.enum(["mock", "openrouter"]);
export const ModelStepSchema = z.enum(MODEL_STEP_VALUES);

// Inbound request DTO schema
export const SetModelRequestSchema = z
  .object({
    provider: ProviderNameSchema,
    model: z.string().trim().min(1, "model is required").max(200),
    params: z.record(z.string(), z.unknown()).default({}),
    fallbackModel: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

// Outbound public DTO schema
export const ModelSettingDtoSchema = z
  .object({
    channelId: z.string().min(1).optional(),
    step: ModelStepSchema,
    provider: ProviderNameSchema,
    model: z.string().min(1),
    params: z.record(z.string(), z.unknown()),
    fallbackModel: z.string().min(1).optional(),
    source: z.enum(["channel", "user", "default"]).optional(),
    timestamp: TimestampSchema.optional(),
  })
  .strict();

// Full DynamoDB record schema
export const ModelSettingRecordSchema = z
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

export type SetModelRequest = z.infer<typeof SetModelRequestSchema>;
export type ModelSettingDtoContract = z.infer<typeof ModelSettingDtoSchema>;
export type ModelSettingRecordContract = z.infer<typeof ModelSettingRecordSchema>;
