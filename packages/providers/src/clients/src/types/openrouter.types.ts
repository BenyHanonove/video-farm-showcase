// Resilience options for OpenRouter provider requests
export interface OpenRouterResilienceOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  attemptTimeoutMs?: number;
  fallbackModel?: string;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}
