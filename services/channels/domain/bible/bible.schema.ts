// External schema validation library
import { z } from "zod";

// Shared timestamp schema
import { TimestampSchema } from "@vf/shared";

// Allowed bible lifecycle statuses
export const BibleStatusSchema = z.enum(["none", "generating", "ready", "approved", "failed"]);

// Parts of the channel bible
export const ChannelBibleMotifSchema = z.object({
  name: z.string().trim().max(200),
  description: z.string().trim().max(200),
  promptSnippet: z.string().trim().max(200),
});

const ChannelBibleNarratorShape = z.object({
  style: z.string().trim().max(200),
  pace: z.enum(["slow", "normal", "fast"]),
});

export const ChannelBibleNarratorSchema = ChannelBibleNarratorShape.strict();

export const ChannelBibleLengthSchema = z
  .object({
    minMinutes: z.number().int().min(1).max(60),
    maxMinutes: z.number().int().min(1).max(60),
  })
  .refine((v) => v.maxMinutes >= v.minMinutes, {
    message: "maxMinutes must be greater than or equal to minMinutes",
  });

const ChannelBibleShape = z.object({
  niche: z.string().trim().min(1).max(300),
  angle: z.string().trim().min(1).max(300),
  audience: z.string().trim().min(1).max(300),
  tone: z.string().trim().min(1).max(300),
  motifs: z.array(ChannelBibleMotifSchema).max(30),
  narrator: ChannelBibleNarratorSchema,
  hookPatterns: z.array(z.string().trim().max(200)).min(5, "Bible requires at least 5 hookPatterns").max(30),
  titleRules: z.array(z.string().trim().max(200)).max(30),
  thumbnailRules: z.array(z.string().trim().max(200)).max(30),
  bannedTopics: z.array(z.string().trim().max(200)).max(30),
  length: ChannelBibleLengthSchema,
});

// Strict, so the art style (styles service) and the voice (channel field) cannot come back into the bible
export const ChannelBibleSchema = ChannelBibleShape.strict();

// Model replies strip unknown keys so extra LLM fields do not trigger a paid retry
export const ModelChannelBibleSchema = ChannelBibleShape.extend({
  narrator: ChannelBibleNarratorShape.strip(),
}).strip();

export const BibleRevisionSchema = z.object({
  n: z.number().int().positive(),
  bible: ChannelBibleSchema,
  comment: z.string().optional(),
  at: TimestampSchema,
});

export const GenerateBibleRequestSchema = z
  .object({
    hint: z.string().trim().min(1).max(2000, "hint must be at most 2000 characters").optional(),
  })
  .strict();

export const ReviseBibleRequestSchema = z
  .object({
    text: z.string().trim().min(1, "Revision comment text is required").max(2000, "text must be at most 2000 characters"),
    timestamp: TimestampSchema,
  })
  .strict();

export const UpdateBibleRequestSchema = z
  .object({
    bible: ChannelBibleSchema,
    timestamp: TimestampSchema,
  })
  .strict();

export const ApproveBibleRequestSchema = z
  .object({
    timestamp: TimestampSchema,
  })
  .strict();

export type ReviseBibleRequest = z.infer<typeof ReviseBibleRequestSchema>;
export type UpdateBibleRequest = z.infer<typeof UpdateBibleRequestSchema>;
