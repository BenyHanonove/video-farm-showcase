// External schema validation library
import { z } from "zod";

// Shared prompt keys, limit, DTO primitives and table schema helper
import { defineDynamoTable, LastEditorSchema, MAX_PROMPT_CHARS, PROMPT_KEYS, TimestampSchema } from "@vf/shared";

export const PromptKeySchema = z.enum(PROMPT_KEYS);

// Owner's own instructions, one record per owner and prompt key; `previous` is the text before the last save
export const AiPromptRecordSchema = z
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

export const AiPromptTableSchema = defineDynamoTable({
  logicalName: "AiPrompt",
  hashKey: "owner",
  rangeKey: "promptKey",
  recordSchema: AiPromptRecordSchema,
  buildKey: (key: { owner: string; promptKey: string }) => ({ owner: key.owner, promptKey: key.promptKey }),
});

// Inbound request DTO schema; the timestamp is left out while the default is in use
export const SavePromptRequestSchema = z
  .object({
    template: z.string().trim().min(1, "template is required").max(MAX_PROMPT_CHARS),
    timestamp: TimestampSchema.optional(),
  })
  .strict();

// Outbound public DTO schema: the text in use, the default, and the stored version when there is one
export const PromptDtoSchema = z
  .object({
    key: PromptKeySchema,
    template: z.string().min(1).max(MAX_PROMPT_CHARS),
    defaultTemplate: z.string().min(1).max(MAX_PROMPT_CHARS),
    custom: z.boolean(),
    previous: z.string().max(MAX_PROMPT_CHARS).optional(),
    version: z.number().int().positive().optional(),
    timestamp: TimestampSchema.optional(),
  })
  .strict();

export type AiPromptRecord = z.infer<typeof AiPromptRecordSchema>;
export type PromptDto = z.infer<typeof PromptDtoSchema>;
export type SavePromptInput = z.infer<typeof SavePromptRequestSchema> & { key: PromptDto["key"] };
