// External schema validation library
import { z } from "zod";

// Timestamp primitive and DynamoDB table schema helper
import { defineDynamoTable, TimestampSchema } from "@vf/shared/contracts/index";

// Capability values a catalog model can be tagged with
import { ModelCapability } from "@vf/shared/models/src/consts/modelCapability.consts";

export const ModelCapabilitySchema = z.enum(ModelCapability);

// Catalog entry record schema, one per owner and model
export const ModelCatalogRecordSchema = z
  .object({
    owner: z.string().min(1),
    modelId: z.string().min(1),
    name: z.string().min(1),
    capability: ModelCapabilitySchema,
    enabled: z.boolean(),
    createdAt: TimestampSchema,
  })
  .strict();

// Per-user active models, key flag and Drive link date record schema
export const UserSettingsRecordSchema = z
  .object({
    userId: z.string().min(1),
    textModelId: z.string().min(1).optional(),
    imageModelId: z.string().min(1).optional(),
    speechModelId: z.string().min(1).optional(),
    speechVoice: z.string().min(1).optional(),
    videoModelId: z.string().min(1).optional(),
    hasOpenRouterKey: z.boolean(),
    driveLinkedAt: TimestampSchema.optional(),
    updatedAt: TimestampSchema,
  })
  .strict();

// Declarative DynamoDB table schemas
export const ModelCatalogTableSchema = defineDynamoTable({
  logicalName: "ModelCatalog",
  hashKey: "owner",
  rangeKey: "modelId",
  recordSchema: ModelCatalogRecordSchema,
  buildKey: (key: { owner: string; modelId: string }) => ({
    owner: key.owner,
    modelId: key.modelId,
  }),
});

export const UserSettingsTableSchema = defineDynamoTable({
  logicalName: "UserSettings",
  hashKey: "userId",
  recordSchema: UserSettingsRecordSchema,
  buildKey: (key: { userId: string }) => ({
    userId: key.userId,
  }),
});

export type ModelCatalogRecord = z.infer<typeof ModelCatalogRecordSchema>;
export type UserSettingsRecord = z.infer<typeof UserSettingsRecordSchema>;
