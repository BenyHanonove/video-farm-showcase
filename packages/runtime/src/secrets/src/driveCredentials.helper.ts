// External schema validation library
import { z } from "zod";

// Shared JSON parsing and stage type
import { parseJsonValue, type Stage } from "@vf/shared";

// User secret path
import { userSecretParam } from "@vf/runtime/secrets/src/secrets.helper";

// What one user's Google Drive parameter holds: account writes it, production still reads it
export const DriveCredentialsSchema = z.object({
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  refreshToken: z.string().min(1),
});
export type DriveCredentials = z.infer<typeof DriveCredentialsSchema>;

export function userDriveParam(stage: Stage, userId: string): string {
  return userSecretParam(stage, userId, "google-drive");
}

// A link that was started but not finished yet
export function userDrivePendingParam(stage: Stage, userId: string): string {
  return userSecretParam(stage, userId, "google-drive-pending");
}

// Anything but the complete JSON counts as not linked
export function parseDriveCredentials(raw: string | undefined): DriveCredentials | undefined {
  if (!raw) return undefined;
  try {
    return DriveCredentialsSchema.safeParse(parseJsonValue(raw)).data;
  } catch {
    return undefined;
  }
}
