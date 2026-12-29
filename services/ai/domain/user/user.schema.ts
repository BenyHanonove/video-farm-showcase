// External schema validation library
import { z } from "zod";

// Shared table schema helper and timestamp primitive
import { defineDynamoTable, TimestampSchema } from "@vf/shared";

// The models a user selected, one per capability
export const AiSelectionRecordSchema = z
  .object({
    userId: z.string().min(1),
    textModelId: z.string().min(1).optional(),
    imageModelId: z.string().min(1).optional(),
    speechModelId: z.string().min(1).optional(),
    videoModelId: z.string().min(1).optional(),
    updatedAt: TimestampSchema,
  })
  .strict();

export const AiSelectionTableSchema = defineDynamoTable({
  logicalName: "AiSelection",
  hashKey: "userId",
  recordSchema: AiSelectionRecordSchema,
  buildKey: (key: { userId: string }) => ({ userId: key.userId }),
});

const ModelIdSchema = z.string().trim().min(1).max(200);

// Inbound request DTO schema (at least one active model)
export const SelectModelsRequestSchema = z
  .object({
    textModelId: ModelIdSchema.optional(),
    imageModelId: ModelIdSchema.optional(),
    speechModelId: ModelIdSchema.optional(),
    videoModelId: ModelIdSchema.optional(),
  })
  .strict()
  .refine(
    (body) => Object.values(body).some((value) => value !== undefined),
    "At least one of textModelId, imageModelId, speechModelId, videoModelId is required",
  );

// Outbound public DTO schema (record without userId; a user with no row has no updatedAt)
export const SelectionDtoSchema = AiSelectionRecordSchema.omit({ userId: true }).partial({ updatedAt: true });

export type SelectModelsInput = z.output<typeof SelectModelsRequestSchema>;
export type SelectionDto = z.infer<typeof SelectionDtoSchema>;
