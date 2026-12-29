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

// Inbound key request (fixed messages, because Zod quotes unknown field names and one could be the key itself)
export const SaveKeyRequestSchema = z
  .object(
    {
      apiKey: z
        .string()
        .trim()
        .min(1)
        .max(256)
        .regex(/^[\x21-\x7e]+$/, "must be printable ASCII without spaces"),
    },
    "body must contain only apiKey",
  )
  .strict();

// Outbound key DTO schemas (never carry the key)
export const KeyDeletedDtoSchema = z.object({ hasOpenRouterKey: z.literal(false) }).strict();
export const KeySavedDtoSchema = z.object({ hasOpenRouterKey: z.literal(true) }).strict();
export const KeyStatusDtoSchema = z.discriminatedUnion("configured", [
  z.object({ configured: z.literal(false) }).strict(),
  z
    .object({
      configured: z.literal(true),
      usageUsd: z.number(),
      limitUsd: z.number().nullable(),
      remainingUsd: z.number().nullable(),
    })
    .strict(),
]);

// Outbound public DTO schema (record without userId and the Drive date; a user with no row has no updatedAt)
export const UserSettingsDtoSchema = UserSettingsRecordSchema.omit({ userId: true, driveLinkedAt: true }).partial({ updatedAt: true });

export type SelectModelsInput = z.output<typeof SelectModelsRequestSchema>;
export type KeyDeletedDto = z.infer<typeof KeyDeletedDtoSchema>;
export type KeySavedDto = z.infer<typeof KeySavedDtoSchema>;
export type KeyStatusDto = z.infer<typeof KeyStatusDtoSchema>;
export type UserSettingsDto = z.infer<typeof UserSettingsDtoSchema>;
