// External schema validation library
import { z } from "zod";

// Shared DTO primitives and DynamoDB table schema helper
import { defineDynamoTable, LastEditorSchema, TimestampSchema, UlidSchema } from "@vf/shared";

const StyleNameSchema = z.string().trim().min(1, "Name is required").max(80);
const BasePromptSchema = z.string().trim().min(1, "basePrompt is required").max(2000);
const NegativePromptSchema = z.string().trim().min(1).max(1000);

// Inbound request DTO schemas; a null negativePrompt clears it
export const CreateArtStyleRequestSchema = z
  .object({ name: StyleNameSchema, basePrompt: BasePromptSchema, negativePrompt: NegativePromptSchema.optional() })
  .strict();

export const UpdateArtStyleRequestSchema = z
  .object({
    name: StyleNameSchema.optional(),
    basePrompt: BasePromptSchema.optional(),
    negativePrompt: NegativePromptSchema.nullable().optional(),
    timestamp: TimestampSchema,
  })
  .strict()
  .refine((v) => v.name !== undefined || v.basePrompt !== undefined || v.negativePrompt !== undefined, "Nothing to update");

// Outbound public DTO schema (excludes storage-only owner and lastEditor)
export const ArtStyleDtoSchema = z
  .object({
    id: UlidSchema,
    name: z.string().min(1).max(80),
    basePrompt: z.string().min(1).max(2000),
    negativePrompt: z.string().max(1000).optional(),
    createdAt: TimestampSchema,
    timestamp: TimestampSchema,
  })
  .strict();

// Full DynamoDB record schema, one per owner and art style
export const ArtStyleRecordSchema = z
  .object({
    owner: z.string().min(1),
    id: UlidSchema,
    name: z.string().min(1).max(80),
    basePrompt: z.string().min(1).max(2000),
    negativePrompt: z.string().max(1000).optional(),
    createdAt: TimestampSchema,
    timestamp: TimestampSchema,
    lastEditor: LastEditorSchema,
  })
  .strict();

// Declarative DynamoDB table schema
export const ArtStyleTableSchema = defineDynamoTable({
  logicalName: "ArtStyle",
  hashKey: "owner",
  rangeKey: "id",
  recordSchema: ArtStyleRecordSchema,
  buildKey: (key: { owner: string; id: string }) => ({ owner: key.owner, id: key.id }),
});

export type CreateArtStyleRequest = z.infer<typeof CreateArtStyleRequestSchema>;
export type ArtStyleDto = z.infer<typeof ArtStyleDtoSchema>;
export type UpdateArtStyleInput = z.infer<typeof UpdateArtStyleRequestSchema> & { id: string };
export type ArtStyleRecord = z.infer<typeof ArtStyleRecordSchema>;
