// Secrets subject: SSM SecureString reader, TTL cache, provider API key resolution, and Drive credentials
import {
  DriveCredentialsSchema,
  parseDriveCredentials,
  userDriveParam,
  userDrivePendingParam,
  type DriveCredentials,
} from "@vf/runtime/secrets/src/driveCredentials.helper";
import {
  createCachedReader,
  createSsmSecureReader,
  DEFAULT_SECRET_TTL_MS,
  isSafeUserId,
  openRouterKeyParam,
  resolveProviderKey,
  userOpenRouterKeyParam,
  type SecureReader,
  type SsmSendClient,
} from "@vf/runtime/secrets/src/secrets.helper";

export {
  createCachedReader,
  createSsmSecureReader,
  DEFAULT_SECRET_TTL_MS,
  DriveCredentialsSchema,
  isSafeUserId,
  openRouterKeyParam,
  parseDriveCredentials,
  resolveProviderKey,
  userDriveParam,
  userDrivePendingParam,
  userOpenRouterKeyParam,
};
export type { DriveCredentials, SecureReader, SsmSendClient };
