// External schema validation library
import { z } from "zod";

// Shared DTO primitives and DynamoDB table schema helper
import { defineDynamoTable, LastEditorSchema, TimestampSchema, UlidSchema } from "@vf/shared";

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

export type ArtStyleRecord = z.infer<typeof ArtStyleRecordSchema>;
