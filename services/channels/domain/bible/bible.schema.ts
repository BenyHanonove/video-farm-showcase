// External schema validation library
import { z } from "zod";

// Shared timestamp schema
import { TimestampSchema } from "@vf/shared";

// Allowed bible lifecycle statuses
export const BibleStatusSchema = z.enum(["none", "generating", "ready", "approved", "failed"]);

// Channel bible Zod schema per 04-data-and-events.md and H4 F34 bounds
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export const ChannelBibleArtStyleSchema = z.object({
  name: z.string().trim().max(600),
  description: z.string().trim().max(600),
  basePrompt: z.string().trim().min(1).max(600),
  negativePrompt: z.string().trim().max(600),
  palette: z.array(z.string().regex(HEX_COLOR_RE, "palette entries must be #RRGGBB hex colors")).min(1).max(8),
  aspectRatio: z.enum(["16:9", "9:16", "1:1"]),
});

export const ChannelBibleMotifSchema = z.object({
  name: z.string().trim().max(200),
  description: z.string().trim().max(200),
  promptSnippet: z.string().trim().max(200),
});

export const ChannelBibleNarratorSchema = z.object({
  voiceId: z.string().trim().min(1).max(64),
  style: z.string().trim().max(200),
  pace: z.enum(["slow", "normal", "fast"]),
});

export const ChannelBibleLengthSchema = z
  .object({
    minMinutes: z.number().int().min(1).max(60),
    maxMinutes: z.number().int().min(1).max(60),
  })
  .refine((v) => v.maxMinutes >= v.minMinutes, {
    message: "maxMinutes must be greater than or equal to minMinutes",
  });

export const ChannelBibleSchema = z.object({
  niche: z.string().trim().min(1).max(300),
  angle: z.string().trim().min(1).max(300),
  audience: z.string().trim().min(1).max(300),
  tone: z.string().trim().min(1).max(300),
  artStyle: ChannelBibleArtStyleSchema,
  motifs: z.array(ChannelBibleMotifSchema).max(30),
  narrator: ChannelBibleNarratorSchema,
  hookPatterns: z.array(z.string().trim().max(200)).min(5, "Bible requires at least 5 hookPatterns").max(30),
  titleRules: z.array(z.string().trim().max(200)).max(30),
  thumbnailRules: z.array(z.string().trim().max(200)).max(30),
  bannedTopics: z.array(z.string().trim().max(200)).max(30),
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
