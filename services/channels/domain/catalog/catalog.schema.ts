// External schema validation library
import { z } from "zod";

// Shared capability and catalog record schemas
import { ModelCapabilitySchema, ModelCatalogRecordSchema } from "@vf/shared";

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
export const CatalogModelDtoSchema = ModelCatalogRecordSchema.omit({ owner: true });

export type CatalogModelDto = z.infer<typeof CatalogModelDtoSchema>;
export type ValidatedCatalogModel = z.output<typeof SaveCatalogModelRequestSchema> & { name: string };
