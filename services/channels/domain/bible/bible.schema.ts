// External schema validation library
import { z } from "zod";

// Shared timestamp schema
import { TimestampSchema } from "@vf/shared";

// Allowed bible lifecycle statuses
export const BibleStatusSchema = z.enum(["none", "generating", "ready", "approved", "failed"]);

// Channel bible Zod schema per 04-data-and-events.md
export const ChannelBibleArtStyleSchema = z.object({
  name: z.string(),
  description: z.string(),
  basePrompt: z.string().min(1),
  negativePrompt: z.string(),
  palette: z.array(z.string()),
  aspectRatio: z.literal("16:9"),
});

export const ChannelBibleMotifSchema = z.object({
  name: z.string(),
  description: z.string(),
  promptSnippet: z.string(),
});

export const ChannelBibleNarratorSchema = z.object({
  voiceId: z.string().min(1),
  style: z.string(),
  pace: z.enum(["slow", "normal", "fast"]),
});

export const ChannelBibleLengthSchema = z
  .object({
    minMinutes: z.number().positive(),
    maxMinutes: z.number().positive(),
  })
  .refine((v) => v.maxMinutes >= v.minMinutes, {
    message: "maxMinutes must be greater than or equal to minMinutes",
  });

export const ChannelBibleSchema = z.object({
  niche: z.string().trim().min(1),
  angle: z.string().trim().min(1),
  audience: z.string().trim().min(1),
  tone: z.string().trim().min(1),
  artStyle: ChannelBibleArtStyleSchema,
  motifs: z.array(ChannelBibleMotifSchema),
  narrator: ChannelBibleNarratorSchema,
  hookPatterns: z.array(z.string()).min(5, "Bible requires at least 5 hookPatterns"),
  titleRules: z.array(z.string()),
  thumbnailRules: z.array(z.string()),
  bannedTopics: z.array(z.string()),
  length: ChannelBibleLengthSchema,
});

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
