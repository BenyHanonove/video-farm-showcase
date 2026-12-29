// External schema validation library
import { z } from "zod";

// Shared DTO primitives and DynamoDB table schema helper
import {
  defineDynamoTable,
  LastEditorSchema,
  TimestampSchema,
  UlidSchema,
} from "@vf/shared";

// Bible Zod schemas
import {
  BibleRevisionSchema,
  BibleStatusSchema,
  ChannelBibleSchema,
} from "@vf/channels/domain/bible/bible.schema";

// Allowed channel lifecycle statuses
export const ChannelStatusSchema = z.enum(["draft", "active", "paused", "archived"]);

// Field rules shared by create and update
const ChannelNameSchema = z.string().trim().min(1, "Channel name is required").max(100, "Channel name must be at most 100 characters");
const NicheSeedSchema = z.string().trim().min(1, "Channel nicheSeed is required").max(500, "Channel nicheSeed must be at most 500 characters");

const VoiceIdSchema = z.string().trim().min(1).max(64, "voiceId must be at most 64 characters");

// Inbound request DTO schemas (strict to reject unexpected fields)
export const CreateChannelRequestSchema = z
  .object({
    name: ChannelNameSchema,
    nicheSeed: NicheSeedSchema,
    language: z
      .string()
      .trim()
      .min(2)
      .max(16)
      .regex(/^[a-z]{2}(-[A-Z]{2})?$/, "language must be a valid ISO code like 'en' or 'en-US'")
      .default("en"),
    artStyleId: UlidSchema,
    voiceId: VoiceIdSchema.optional(),
  })
  .strict();

// Partial update; the art style can be changed but not cleared
export const UpdateChannelRequestSchema = z
  .object({
    name: ChannelNameSchema.optional(),
    nicheSeed: NicheSeedSchema.optional(),
    artStyleId: UlidSchema.optional(),
    voiceId: VoiceIdSchema.optional(),
    timestamp: TimestampSchema,
  })
  .strict()
  .refine(
    (v) => [v.name, v.nicheSeed, v.artStyleId, v.voiceId].some((field) => field !== undefined),
    "Nothing to update",
  );

// Body of the pause, resume, archive and unarchive actions
export const ChannelStatusRequestSchema = z.object({ timestamp: TimestampSchema }).strict();

// Payloads of the ops other services call
export const GetChannelRequestSchema = z.object({ id: UlidSchema }).strict();
export const CountByArtStyleRequestSchema = z.object({ artStyleId: UlidSchema }).strict();

// Outbound public DTO schema (strict; excludes storage-only owner and lastEditor)
export const ChannelDtoSchema = z
  .object({
    id: UlidSchema,
    name: z.string().min(1),
    language: z.string().min(1),
    nicheSeed: z.string().min(1),
    status: ChannelStatusSchema,
    bibleStatus: BibleStatusSchema,
    bibleError: z.string().max(1000).optional(),
    bible: ChannelBibleSchema.optional(),
    bibleRevisions: z.array(BibleRevisionSchema).optional(),
    artStyleId: UlidSchema,
    voiceId: VoiceIdSchema.optional(),
    createdAt: TimestampSchema,
    timestamp: TimestampSchema,
  })
  .strict();

// Full DynamoDB record schema (including storage-only fields)
export const ChannelRecordSchema = ChannelDtoSchema.extend({
  owner: z.string().min(1),
  lastEditor: LastEditorSchema,
}).strict();

// Declarative DynamoDB table schema
export const ChannelTableSchema = defineDynamoTable({
  logicalName: "ChannelsChannel",
  hashKey: "owner",
  rangeKey: "id",
  recordSchema: ChannelRecordSchema,
  buildKey: (key: { owner: string; id: string }) => ({ owner: key.owner, id: key.id }),
});

export type CreateChannelRequest = z.infer<typeof CreateChannelRequestSchema>;
export type UpdateChannelRequest = z.infer<typeof UpdateChannelRequestSchema>;
export type ChannelDtoContract = z.infer<typeof ChannelDtoSchema>;
export type ChannelRecordContract = z.infer<typeof ChannelRecordSchema>;
