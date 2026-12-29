// External AWS SSM SDK client (only imported inside packages/runtime and infrastructure)
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

// Shared config error, env keys, and provider/stage types
import { ConfigError, EnvKey, type ProviderName, type Stage } from "@vf/shared";

// Default 5-minute TTL for cached SSM SecureString reads
export const DEFAULT_SECRET_TTL_MS = 300_000;

// Async reader returning a decrypted secret value or undefined when absent
export type SecureReader = (name: string) => Promise<string | undefined>;

// Minimal SSM client interface for testability
export interface SsmSendClient {
  send(command: GetParameterCommand): Promise<{
    Parameter?: { Value?: string };
  }>;
}

// Lazily instantiated shared SSM client reused across warm Lambda invocations
let sharedSsmClient: SSMClient | undefined;
let defaultCachedReader: SecureReader | undefined;

function getDefaultSsmClient(): SSMClient {
  if (!sharedSsmClient) {
    sharedSsmClient = new SSMClient({});
  }
  return sharedSsmClient;
}

// Create a SecureReader backed by SSM Parameter Store GetParameter with decryption
export function createSsmSecureReader(client?: SsmSendClient): SecureReader {
  return async (name: string): Promise<string | undefined> => {
    const ssm = client ?? getDefaultSsmClient();
    try {
      const res = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
      return res.Parameter?.Value;
    } catch (error) {
      if (error instanceof Error && error.name === "ParameterNotFound") {
        return undefined;
      }
      throw error;
    }
  };
}

// Wrap a SecureReader with an in-memory TTL cache (never caches undefined values)
export function createCachedReader(
  read: SecureReader,
  opts?: { ttlMs?: number; now?: () => number },
): SecureReader {
  const ttlMs = opts?.ttlMs ?? DEFAULT_SECRET_TTL_MS;
  const now = opts?.now ?? (() => Date.now());
  const cache = new Map<string, { value: string; expiresAt: number }>();

  return async (name: string): Promise<string | undefined> => {
    const currentMs = now();
    const cached = cache.get(name);
    if (cached && currentMs < cached.expiresAt) {
      return cached.value;
    }
    const fresh = await read(name);
    if (fresh !== undefined) {
      cache.set(name, { value: fresh, expiresAt: currentMs + ttlMs });
    }
    return fresh;
  };
}

// Return the canonical SSM SecureString parameter name for the OpenRouter API key
export function openRouterKeyParam(stage: Stage): string {
  return `/vf/${stage}/openrouter/api-key`;
}

// Whether a user id can be part of a parameter name
export function isSafeUserId(userId: string): boolean {
  return /^[A-Za-z0-9-]+$/.test(userId);
}

// Return the SSM SecureString parameter name of one user's own secret (outside /vf, so deploy roles cannot read it)
export function userSecretParam(stage: Stage, userId: string, name: string): string {
  if (!isSafeUserId(userId)) {
    throw new Error("Invalid user id for a user secret parameter");
  }
  return `/vf-secrets/${stage}/users/${userId}/${name}`;
}

export function userOpenRouterKeyParam(stage: Stage, userId: string): string {
  return userSecretParam(stage, userId, "openrouter-key");
}

// Resolve the provider API key (undefined for mock; the user's own key, else the stage key, for openrouter)
export async function resolveProviderKey(
  provider: ProviderName,
  stage: Stage,
  read?: SecureReader,
  userId?: string,
): Promise<string | undefined> {
  if (provider === "mock") {
    return undefined;
  }

  if (!read && !defaultCachedReader) {
    defaultCachedReader = createCachedReader(createSsmSecureReader());
  }
  const reader = read ?? defaultCachedReader!;
  if (userId !== undefined) {
    const userKey = (await reader(userOpenRouterKeyParam(stage, userId)))?.trim();
    if (userKey) return userKey;
  }

  const name = openRouterKeyParam(stage);
  const raw = await reader(name);
  const value = raw?.trim();
  if (!value) {
    throw new ConfigError(
      `OpenRouter API key parameter ${name} is missing or empty`,
      [EnvKey.OpenRouterApiKey],
    );
  }
  return value;
}
