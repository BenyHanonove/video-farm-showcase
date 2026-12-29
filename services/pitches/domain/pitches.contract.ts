// External schema validation library
import { z } from "zod";

// Shared DTO primitives and DynamoDB table schema helper
import {
  ChatMessageDtoSchema,
  ChatMessageRecordSchema,
  ChatTurnLockSchema,
  defineDynamoTable,
  LastEditorSchema,
  ResearchFactSchema,
  ResearchSchema,
  TimestampSchema,
  UlidSchema,
  VisualsSchema,
} from "@vf/shared";

// Text limits
import { MAX_PRODUCTION_PROMPT_CHARS, MAX_SUMMARY_CHARS } from "@vf/pitches/domain/pitch.domain";

// Allowed pitch lifecycle statuses
export const PitchStatusSchema = z.enum([
  "generating",
  "pending_review",
  "revising",
  "approved",
  "rejected",
  "failed",
  "deleted",
]);

// Structured pitch brief schema
export const PitchBriefSchema = z.object({
  hook: z.string(),
  story: z.string(),
  angle: z.string(),
  ending: z.string(),
});

// Pitch revision history entry schema
export const PitchRevisionSchema = z.object({
  n: z.number().int().positive(),
  title: z.string(),
  brief: PitchBriefSchema,
  conceptThumbKey: z.string().optional(),
  comment: z.string().optional(),
  at: TimestampSchema,
});

// Pitch generation/revision failure metadata schema
export const PitchFailureSchema = z.object({
  step: z.string(),
  message: z.string(),
});

// Optional pitch content, all absent on older pitches
const PitchContentSchema = z.object({
  summary: z.string().max(MAX_SUMMARY_CHARS).optional(),
  productionPrompt: z.string().max(MAX_PRODUCTION_PROMPT_CHARS).optional(),
  thumbText: z.string().max(60).optional(),
  source: z.enum(["ai", "owner"]).optional(),
  targetMinutes: z.number().int().min(1).max(30).optional(),
  maxSecondsPerImage: z.number().int().min(3).max(30).optional(),
  research: ResearchSchema.optional(),
});

// Inbound request DTO schemas (strict to reject unexpected fields)
export const GeneratePitchesRequestSchema = z
  .object({
    count: z.number().int().min(1).max(10),
    hint: z.string().trim().min(1).max(2000, "hint must be at most 2000 characters").optional(),
  })
  .strict();

export const CommentPitchRequestSchema = z
  .object({
    text: z.string().trim().min(1, "Comment text is required").max(2000, "text must be at most 2000 characters"),
    timestamp: TimestampSchema,
  })
  .strict();

export const ApproveRejectPitchRequestSchema = z
  .object({
    timestamp: TimestampSchema,
    reason: z.string().trim().min(1).max(2000, "reason must be at most 2000 characters").optional(),
  })
  .strict();

export const ApprovePitchRequestSchema = ApproveRejectPitchRequestSchema.extend({ visuals: VisualsSchema.optional() }).strict();

// Fields an owner may write
const BriefTextSchema = z.string().trim().min(1).max(600);
const OwnerPitchFields = {
  title: z.string().trim().min(3).max(100),
  brief: z.object({ hook: BriefTextSchema, story: BriefTextSchema, angle: BriefTextSchema, ending: BriefTextSchema }).strict(),
  summary: z.string().trim().min(1).max(MAX_SUMMARY_CHARS),
  productionPrompt: z.string().trim().min(1).max(MAX_PRODUCTION_PROMPT_CHARS),
  targetMinutes: z.number().int().min(1).max(30),
  maxSecondsPerImage: z.number().int().min(3).max(30),
  // Written notes are required, because they replace the paid research
  research: z
    .object({
      origin: z.literal("owner"),
      notes: z.string().trim().min(1).max(20000),
      facts: z.array(ResearchFactSchema.extend({ claim: z.string().trim().min(1).max(1000) })).max(100).default([]),
    })
    .strict(),
};

export const CreatePitchRequestSchema = z.object(OwnerPitchFields).partial().required({ title: true }).strict();

// Partial update; null clears an optional field
export const UpdatePitchRequestSchema = z
  .object({
    title: OwnerPitchFields.title.optional(),
    brief: OwnerPitchFields.brief.optional(),
    summary: OwnerPitchFields.summary.nullable().optional(),
    productionPrompt: OwnerPitchFields.productionPrompt.nullable().optional(),
    targetMinutes: OwnerPitchFields.targetMinutes.nullable().optional(),
    maxSecondsPerImage: OwnerPitchFields.maxSecondsPerImage.nullable().optional(),
    research: OwnerPitchFields.research.nullable().optional(),
    timestamp: TimestampSchema,
  })
  .strict()
  .refine((v) => Object.entries(v).some(([key, value]) => key !== "timestamp" && value !== undefined), "Nothing to update");

export const PitchThumbnailRequestSchema = z
  .object({
    note: z.string().trim().min(1).max(500, "note must be at most 500 characters").optional(),
    timestamp: TimestampSchema,
  })
  .strict();

export const BatchPitchesRequestSchema = z
  .object({
    approve: z.array(UlidSchema).min(1).max(20).optional(),
    reject: z.array(UlidSchema).min(1).max(20).optional(),
    comments: z.record(UlidSchema, z.string().trim().min(1).max(2000)).optional(),
    timestamp: TimestampSchema.optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const approveIds = val.approve ?? [];
    const rejectIds = val.reject ?? [];
    const commentIds = Object.keys(val.comments ?? {});
    const total = approveIds.length + rejectIds.length + commentIds.length;

    if (total === 0) {
      ctx.addIssue({
        code: "custom",
        message: "At least one approve, reject, or comment decision is required",
      });
      return;
    }

    if (total > 20) {
      ctx.addIssue({
        code: "custom",
        message: "Batch request may contain at most 20 items",
      });
      return;
    }

    const seen = new Set<string>();
    for (const id of [...approveIds, ...rejectIds, ...commentIds]) {
      if (seen.has(id)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate pitch id "${id}" in batch request`,
        });
      }
      seen.add(id);
    }
  });

// What another service sends to read one pitch
export const GetPitchRequestSchema = z.object({ channelId: UlidSchema, pitchId: UlidSchema }).strict();

// Outbound batch outcome DTO schema
export const BatchPitchOutcomeSchema = z
  .object({
    id: UlidSchema,
    action: z.enum(["approve", "reject", "comment"]),
    ok: z.boolean(),
    status: z.string().optional(),
    error: z.string().optional(),
  })
  .strict();

export const BatchPitchesResponseSchema = z.array(BatchPitchOutcomeSchema);

// Outbound public DTO schema (strict; excludes storage-only owner, statusCreatedAt, lastEditor, rejectReason)
export const PitchDtoSchema = z
  .object({
    id: UlidSchema,
    channelId: UlidSchema,
    status: PitchStatusSchema,
    revision: z.number().int().positive(),
    title: z.string().optional(),
    brief: PitchBriefSchema.optional(),
    conceptThumbKey: z.string().optional(),
    conceptThumbUrl: z.string().optional(),
    revisions: z.array(PitchRevisionSchema),
    topicKey: z.string().optional(),
    failure: PitchFailureSchema.optional(),
    createdAt: TimestampSchema,
    timestamp: TimestampSchema,
    ...PitchContentSchema.shape,
  })
  .strict();

// Full DynamoDB record schema (including storage-only fields)
export const PitchRecordSchema = PitchDtoSchema.omit({ conceptThumbUrl: true })
  .extend({
    owner: z.string().min(1),
    statusCreatedAt: z.string().min(1),
    rejectReason: z.string().optional(),
    chatTurn: ChatTurnLockSchema.optional(),
    lastEditor: LastEditorSchema,
  })
  .strict();

// Declarative DynamoDB table schema for pitches
export const PitchTableSchema = defineDynamoTable({
  logicalName: "PitchesPitch",
  hashKey: "channelId",
  rangeKey: "id",
  recordSchema: PitchRecordSchema,
  gsis: [
    { name: "byStatus", hashKey: "owner", rangeKey: "statusCreatedAt" },
    { name: "byId", hashKey: "id" },
  ],
  buildKey: (key: { channelId: string; id: string }) => ({
    channelId: key.channelId,
    id: key.id,
  }),
});

// Chat thread of one pitch, one row per message (ULID ids sort by time)
export const PitchChatRecordSchema = ChatMessageRecordSchema.extend({
  pitchId: UlidSchema,
  id: UlidSchema,
}).strict();

export const PitchChatTableSchema = defineDynamoTable({
  logicalName: "PitchesChat",
  hashKey: "pitchId",
  rangeKey: "id",
  recordSchema: PitchChatRecordSchema,
  buildKey: (key: { pitchId: string; id: string }) => ({
    pitchId: key.pitchId,
    id: key.id,
  }),
});

// Outbound result of applying or undoing a chat proposal
export const PitchChatChangeDtoSchema = z.object({ message: ChatMessageDtoSchema, pitch: PitchDtoSchema }).strict();

export type GeneratePitchesRequest = z.infer<typeof GeneratePitchesRequestSchema>;
export type CommentPitchRequest = z.infer<typeof CommentPitchRequestSchema>;
export type CreatePitchRequest = z.infer<typeof CreatePitchRequestSchema>;
export type UpdatePitchRequest = z.infer<typeof UpdatePitchRequestSchema>;
export type ApproveRejectPitchRequest = z.infer<typeof ApproveRejectPitchRequestSchema>;
export type BatchPitchesRequest = z.infer<typeof BatchPitchesRequestSchema>;
export type PitchDtoContract = z.infer<typeof PitchDtoSchema>;
export type PitchRecordContract = z.infer<typeof PitchRecordSchema>;
export type PitchChatRecordContract = z.infer<typeof PitchChatRecordSchema>;
