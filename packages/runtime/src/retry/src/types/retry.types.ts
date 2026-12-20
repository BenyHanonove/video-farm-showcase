// Minimal AWS SDK error shape inspected by retry classifiers
export interface AwsErrorLike {
  name?: string;
  $metadata?: { httpStatusCode?: number };
}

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
