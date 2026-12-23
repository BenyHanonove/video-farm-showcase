// Secrets subject: SSM SecureString reader, TTL cache, and provider API key resolution
import {
  createCachedReader,
  createSsmSecureReader,
  DEFAULT_SECRET_TTL_MS,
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
  openRouterKeyParam,
  resolveProviderKey,
  userOpenRouterKeyParam,
};
export type { SecureReader, SsmSendClient };
