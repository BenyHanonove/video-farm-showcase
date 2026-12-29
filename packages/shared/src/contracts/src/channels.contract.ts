// External schema validation library
import { z } from "zod";

// Shared id schema
import { UlidSchema } from "@vf/shared/contracts/src/consts/base.consts";

// Bible fields other services read; the rest of the bible is passed through untouched
const ChannelBibleContractSchema = z.looseObject({
  niche: z.string().optional(),
  angle: z.string().optional(),
  audience: z.string().optional(),
  tone: z.string().optional(),
  bannedTopics: z.array(z.string()).optional(),
  titleRules: z.array(z.string()).optional(),
  thumbnailRules: z.array(z.string()).optional(),
  motifs: z.array(z.looseObject({ promptSnippet: z.string().optional() })).optional(),
  length: z.looseObject({ minMinutes: z.number().optional(), maxMinutes: z.number().optional() }).optional(),
});

// A channel as other services see it
export const ChannelContractSchema = z
  .object({
    id: UlidSchema,
    name: z.string().min(1),
    language: z.string().min(1),
    status: z.enum(["draft", "active", "paused", "archived"]),
    bibleStatus: z.enum(["none", "generating", "ready", "approved", "failed"]),
    bible: ChannelBibleContractSchema.optional(),
    artStyleId: UlidSchema,
    voiceId: z.string().min(1).max(64).optional(),
  })
  .strict();

// How many of the owner's channels use an art style
export const ChannelCountContractSchema = z.object({ count: z.number().int().nonnegative() }).strict();

export type ChannelContract = z.infer<typeof ChannelContractSchema>;
export type ChannelCountContract = z.infer<typeof ChannelCountContractSchema>;
