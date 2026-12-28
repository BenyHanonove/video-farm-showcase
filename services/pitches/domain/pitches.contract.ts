// External schema validation library
import { z } from "zod";

// Shared DTO primitives and DynamoDB table schema helper
import {
  ChatMessageRecordSchema,
  defineDynamoTable,
  LastEditorSchema,
  TimestampSchema,
  UlidSchema,
  VisualsSchema,
} from "@vf/shared";

// Allowed pitch lifecycle statuses
export const PitchStatusSchema = z.enum([
  "generating",
  "pending_review",
  "revising",
  "approved",
  "rejected",
  "failed",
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
  })
  .strict();

// Full DynamoDB record schema (including storage-only fields)
export const PitchRecordSchema = PitchDtoSchema.omit({ conceptThumbUrl: true })
  .extend({
    owner: z.string().min(1),
    statusCreatedAt: z.string().min(1),
    rejectReason: z.string().optional(),
    lastEditor: LastEditorSchema,
  })
  .strict();

// Declarative DynamoDB table schema for pitches
export const PitchTableSchema = defineDynamoTable({
  logicalName: "Pitch",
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
  logicalName: "PitchChat",
  hashKey: "pitchId",
  rangeKey: "id",
  recordSchema: PitchChatRecordSchema,
  buildKey: (key: { pitchId: string; id: string }) => ({
    pitchId: key.pitchId,
    id: key.id,
  }),
});

export type GeneratePitchesRequest = z.infer<typeof GeneratePitchesRequestSchema>;
export type CommentPitchRequest = z.infer<typeof CommentPitchRequestSchema>;
export type ApproveRejectPitchRequest = z.infer<typeof ApproveRejectPitchRequestSchema>;
export type BatchPitchesRequest = z.infer<typeof BatchPitchesRequestSchema>;
export type PitchDtoContract = z.infer<typeof PitchDtoSchema>;
export type PitchRecordContract = z.infer<typeof PitchRecordSchema>;
export type PitchChatRecordContract = z.infer<typeof PitchChatRecordSchema>;
