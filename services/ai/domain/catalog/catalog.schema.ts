// External schema validation library
import { z } from "zod";

// Shared capability schema, table schema helper and timestamp primitive
import { defineDynamoTable, ModelCapabilitySchema, TimestampSchema } from "@vf/shared";

// Catalog entry, one per owner and model
export const AiCatalogRecordSchema = z
  .object({
    owner: z.string().min(1),
    modelId: z.string().min(1),
    name: z.string().min(1),
    capability: ModelCapabilitySchema,
    enabled: z.boolean(),
    createdAt: TimestampSchema,
  })
  .strict();

export const AiCatalogTableSchema = defineDynamoTable({
  logicalName: "AiCatalog",
  hashKey: "owner",
  rangeKey: "modelId",
  recordSchema: AiCatalogRecordSchema,
  buildKey: (key: { owner: string; modelId: string }) => ({ owner: key.owner, modelId: key.modelId }),
});

// Inbound request DTO schema
export const SaveCatalogModelRequestSchema = z
  .object({
    modelId: z.string().trim().min(1, "modelId is required").max(200),
    capability: ModelCapabilitySchema,
    name: z.string().trim().min(1).max(200).optional(),
    enabled: z.boolean().default(true),
  })
  .strict();

// Outbound public DTO schema (record without the storage-only owner)
export const CatalogModelDtoSchema = AiCatalogRecordSchema.omit({ owner: true });

export type AiCatalogRecord = z.infer<typeof AiCatalogRecordSchema>;
export type CatalogModelDto = z.infer<typeof CatalogModelDtoSchema>;
export type ValidatedCatalogModel = z.output<typeof SaveCatalogModelRequestSchema> & { name: string };
