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

// Resolve the provider API key (undefined for mock; cached SSM SecureString for openrouter)
export async function resolveProviderKey(
  provider: ProviderName,
  stage: Stage,
  read?: SecureReader,
): Promise<string | undefined> {
  if (provider === "mock") {
    return undefined;
  }

  const name = openRouterKeyParam(stage);
  if (!read && !defaultCachedReader) {
    defaultCachedReader = createCachedReader(createSsmSecureReader());
  }
  const reader = read ?? defaultCachedReader!;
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
