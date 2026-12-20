// External schema validation library
import { z } from "zod";

// Shared DTO primitives and DynamoDB table schema helper
import {
  defineDynamoTable,
  LastEditorSchema,
  TimestampSchema,
  UlidSchema,
} from "@vf/shared";

// Allowed channel status and bible lifecycle enums
export const ChannelStatusSchema = z.enum(["draft", "active", "paused"]);
export const BibleStatusSchema = z.enum(["none", "generating", "ready", "approved"]);
export const ProviderNameSchema = z.enum(["mock", "openrouter"]);

// Pipeline model steps matching @vf/shared ModelStep
export const MODEL_STEP_VALUES = [
  "bible",
  "pitch",
  "revision",
  "research",
  "script",
  "scenes",
  "imagePrompt",
  "image",
  "voice",
  "metadata",
  "thumbnail",
] as const;

export const ModelStepSchema = z.enum(MODEL_STEP_VALUES);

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

// Inbound request DTO schemas (strict to reject unexpected fields)
export const CreateChannelRequestSchema = z
  .object({
    name: z.string().trim().min(1, "Channel name is required"),
    nicheSeed: z.string().trim().min(1, "Channel nicheSeed is required"),
    language: z
      .string()
      .trim()
      .regex(/^[a-z]{2}(-[A-Z]{2})?$/, "language must be a valid ISO code like 'en' or 'en-US'")
      .default("en"),
  })
  .strict();

export const GenerateBibleRequestSchema = z
  .object({
    hint: z.string().trim().min(1).optional(),
  })
  .strict();

export const ReviseBibleRequestSchema = z
  .object({
    text: z.string().trim().min(1, "Revision comment text is required"),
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

export const SetModelRequestSchema = z
  .object({
    provider: ProviderNameSchema,
    model: z.string().trim().min(1, "model is required"),
    params: z.record(z.string(), z.unknown()).default({}),
    fallbackModel: z.string().trim().min(1).optional(),
  })
  .strict();

// Outbound public DTO schemas (strict; excludes storage-only owner and lastEditor)
export const ChannelDtoSchema = z
  .object({
    id: UlidSchema,
    name: z.string().min(1),
    language: z.string().min(1),
    nicheSeed: z.string().min(1),
    status: ChannelStatusSchema,
    bibleStatus: BibleStatusSchema,
    bible: ChannelBibleSchema.optional(),
    bibleRevisions: z.array(BibleRevisionSchema).optional(),
    youtubeLinked: z.boolean(),
    createdAt: TimestampSchema,
    timestamp: TimestampSchema,
  })
  .strict();

export const ModelSettingDtoSchema = z
  .object({
    channelId: z.string().min(1).optional(),
    step: ModelStepSchema,
    provider: ProviderNameSchema,
    model: z.string().min(1),
    params: z.record(z.string(), z.unknown()),
    fallbackModel: z.string().min(1).optional(),
    source: z.enum(["channel", "default"]).optional(),
    timestamp: TimestampSchema.optional(),
  })
  .strict();

// Full DynamoDB record schemas (including storage-only fields)
export const ChannelRecordSchema = ChannelDtoSchema.extend({
  owner: z.string().min(1),
  lastEditor: LastEditorSchema,
}).strict();

export const ModelSettingRecordSchema = z
  .object({
    channelId: z.string().min(1),
    step: ModelStepSchema,
    provider: ProviderNameSchema,
    model: z.string().min(1),
    params: z.record(z.string(), z.unknown()),
    fallbackModel: z.string().min(1).optional(),
    timestamp: TimestampSchema,
  })
  .strict();

// Declarative DynamoDB table schemas
export const ChannelTableSchema = defineDynamoTable({
  logicalName: "Channel",
  hashKey: "owner",
  rangeKey: "id",
  recordSchema: ChannelRecordSchema,
  buildKey: (key: { owner: string; id: string }) => ({ owner: key.owner, id: key.id }),
});

export const ModelSettingTableSchema = defineDynamoTable({
  logicalName: "ModelSetting",
  hashKey: "channelId",
  rangeKey: "step",
  recordSchema: ModelSettingRecordSchema,
  buildKey: (key: { channelId: string; step: string }) => ({
    channelId: key.channelId,
    step: key.step,
  }),
});

export type CreateChannelRequest = z.infer<typeof CreateChannelRequestSchema>;
export type ReviseBibleRequest = z.infer<typeof ReviseBibleRequestSchema>;
export type UpdateBibleRequest = z.infer<typeof UpdateBibleRequestSchema>;
export type SetModelRequest = z.infer<typeof SetModelRequestSchema>;
export type ChannelDtoContract = z.infer<typeof ChannelDtoSchema>;
export type ModelSettingDtoContract = z.infer<typeof ModelSettingDtoSchema>;
export type ChannelRecordContract = z.infer<typeof ChannelRecordSchema>;
export type ModelSettingRecordContract = z.infer<typeof ModelSettingRecordSchema>;
