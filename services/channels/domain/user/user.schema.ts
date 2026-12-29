// External schema validation library
import { z } from "zod";

// Shared user settings record schema
import { UserSettingsRecordSchema } from "@vf/shared";

const ModelIdSchema = z.string().trim().min(1).max(200);

// Inbound request DTO schema (at least one active model or the narration voice)
export const SelectModelsRequestSchema = z
  .object({
    textModelId: ModelIdSchema.optional(),
    imageModelId: ModelIdSchema.optional(),
    speechModelId: ModelIdSchema.optional(),
    videoModelId: ModelIdSchema.optional(),
    speechVoice: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
  .refine(
    (body) => Object.values(body).some((value) => value !== undefined),
    "At least one of textModelId, imageModelId, speechModelId, speechVoice, videoModelId is required",
  );

// Outbound public DTO schema (record without userId and the Drive date; a user with no row has no updatedAt)
export const UserSettingsDtoSchema = UserSettingsRecordSchema.omit({ userId: true, driveLinkedAt: true }).partial({ updatedAt: true });

export type SelectModelsInput = z.output<typeof SelectModelsRequestSchema>;
export type UserSettingsDto = z.infer<typeof UserSettingsDtoSchema>;
