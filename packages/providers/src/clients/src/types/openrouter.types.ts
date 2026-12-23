// Resilience options for OpenRouter provider requests
export interface OpenRouterResilienceOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  attemptTimeoutMs?: number;
  maxResponseBytes?: number;
  fallbackModel?: string;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

// Usage and limits of one OpenRouter key in USD (null means the key has no limit)
export interface OpenRouterKeyInfo {
  usageUsd: number;
  limitUsd: number | null;
  remainingUsd: number | null;
}
