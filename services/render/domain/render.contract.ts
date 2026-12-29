// External schema validation library
import { z } from "zod";

// Shared base field schemas and DynamoDB table definition helper
import { TimestampSchema, UlidSchema, defineDynamoTable } from "@vf/shared";

// Allowed RenderJob lifecycle statuses
export const RenderJobStatusSchema = z.enum(["queued", "running", "done", "failed"]);

// Outbound public RenderJob DTO schema
export const RenderJobDtoSchema = z
  .object({
    id: UlidSchema,
    videoId: UlidSchema,
    channelId: UlidSchema,
    status: RenderJobStatusSchema,
    attempts: z.number().int().nonnegative(),
    manifestKey: z.string().min(1),
    outputKey: z.string().min(1),
    enqueuedAt: TimestampSchema,
    startedAt: TimestampSchema.optional(),
    finishedAt: TimestampSchema.optional(),
    error: z.string().optional(),
  })
  .strict();

// Full DynamoDB RenderJob record schema
export const RenderJobRecordSchema = z
  .object({
    id: z.string().min(1),
    videoId: z.string().min(1),
    channelId: z.string().min(1),
    ownerId: z.string().min(1).optional(),
    taskToken: z.string().min(1).optional(),
    status: RenderJobStatusSchema,
    attempts: z.number().int().nonnegative(),
    manifestKey: z.string().min(1),
    outputKey: z.string().min(1),
    enqueuedAt: TimestampSchema,
    startedAt: TimestampSchema.optional(),
    finishedAt: TimestampSchema.optional(),
    error: z.string().optional(),
    // Build attempt that enqueued this render job (prevents rendering superseded builds)
    attempt: z.number().int().nonnegative().optional(),
    // Epoch seconds TTL value
    expiresAt: z.number().int().positive().optional(),
  })
  .strict();

// Declarative DynamoDB table schema for render jobs (VF-[Dev-]Render-Job)
export const RenderJobTableSchema = defineDynamoTable({
  logicalName: "RenderJob",
  hashKey: "id",
  ttlAttribute: "expiresAt",
  recordSchema: RenderJobRecordSchema,
  buildKey: (key: { id: string }) => ({ id: key.id }),
});

export type RenderJobDtoContract = z.infer<typeof RenderJobDtoSchema>;
export type RenderJobRecordContract = z.infer<typeof RenderJobRecordSchema>;
