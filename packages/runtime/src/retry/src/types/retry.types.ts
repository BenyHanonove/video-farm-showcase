// Configuration options for exponential backoff retry with full jitter
export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  attemptTimeoutMs: number;
  isRetryable: (err: Error) => boolean;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}
