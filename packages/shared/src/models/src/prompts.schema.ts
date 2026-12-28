// External schema validation library
import { z } from "zod";

// DTO primitives and DynamoDB table schema helper
import { defineDynamoTable, LastEditorSchema, TimestampSchema } from "@vf/shared/contracts/index";

// Longest instructions an owner can store
import { MAX_PROMPT_CHARS } from "@vf/shared/models/src/consts/promptKeys.consts";

// Owner's own instructions, one record per owner and prompt key; `previous` is the text before the last save
export const PromptRecordSchema = z
  .object({
    owner: z.string().min(1),
    promptKey: z.string().min(1),
    template: z.string().min(1).max(MAX_PROMPT_CHARS),
    previous: z.string().max(MAX_PROMPT_CHARS).optional(),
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
