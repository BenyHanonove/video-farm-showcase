// External schema validation library
import { z } from "zod";

// Shared table schema helper and timestamp primitive
import { defineDynamoTable, TimestampSchema } from "@vf/shared";

// Per-user key flag and Drive link date; the secrets themselves live in SSM
export const AccountSettingsRecordSchema = z
  .object({
    userId: z.string().min(1),
    hasOpenRouterKey: z.boolean(),
    driveLinkedAt: TimestampSchema.optional(),
    updatedAt: TimestampSchema,
  })
  .strict();

export const AccountSettingsTableSchema = defineDynamoTable({
  logicalName: "AccountSettings",
  hashKey: "userId",
  recordSchema: AccountSettingsRecordSchema,
  buildKey: (key: { userId: string }) => ({ userId: key.userId }),
});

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

export type KeyDeletedDto = z.infer<typeof KeyDeletedDtoSchema>;
export type KeySavedDto = z.infer<typeof KeySavedDtoSchema>;
export type KeyStatusDto = z.infer<typeof KeyStatusDtoSchema>;
