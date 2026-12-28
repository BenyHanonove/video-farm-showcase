// External schema validation library
import { z } from "zod";

// Shared DTO primitives and DynamoDB table schema helper
import { defineDynamoTable, LastEditorSchema, TimestampSchema } from "@vf/shared";

// Full DynamoDB record schema, one per owner and prompt key
export const PromptRecordSchema = z
  .object({
    owner: z.string().min(1),
    promptKey: z.string().min(1),
    template: z.string().min(1).max(8000),
    previous: z.string().max(8000).optional(),
    version: z.number().int().positive(),
    timestamp: TimestampSchema,
    lastEditor: LastEditorSchema,
  })
  .strict();

// Declarative DynamoDB table schema
export const PromptTableSchema = defineDynamoTable({
  logicalName: "Prompt",
  hashKey: "owner",
  rangeKey: "promptKey",
  recordSchema: PromptRecordSchema,
  buildKey: (key: { owner: string; promptKey: string }) => ({
    owner: key.owner,
    promptKey: key.promptKey,
  }),
});

export type PromptRecord = z.infer<typeof PromptRecordSchema>;
