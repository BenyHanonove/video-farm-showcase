// External schema validation library
import { z } from "zod";

// Timestamp primitive
import { TimestampSchema } from "@vf/shared/contracts/index";

// One owner or AI chat message, optionally carrying a proposed field change
export const ChatMessageRecordSchema = z
  .object({
    role: z.enum(["owner", "ai"]),
    target: z.enum(["pitch", "script", "thumbnail", "video"]),
    text: z.string().max(4000),
    proposal: z.record(z.string(), z.string()).optional(),
    before: z.record(z.string(), z.string()).optional(),
    appliedAt: TimestampSchema.optional(),
    revertedAt: TimestampSchema.optional(),
    createdAt: TimestampSchema,
  })
  .strict();

export type ChatMessageRecord = z.infer<typeof ChatMessageRecordSchema>;
