// Shared timeout, exponential backoff with full jitter, and AWS transient error classification

export class TimeoutError extends Error {
  constructor(message = "Operation timed out") {
    super(message);
    this.name = "TimeoutError";
  }
}

export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  attemptTimeoutMs: number;
  isRetryable: (err: unknown) => boolean;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const TRANSIENT_AWS_ERROR_NAMES = new Set([
  "ThrottlingException",
  "TooManyRequestsException",
  "ProvisionedThroughputExceededException",
  "ServiceException",
  "Lambda.ServiceException",
  "RequestTimeout",
  "TimeoutError",
]);

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Run an async operation with an AbortSignal that aborts and rejects with
 * TimeoutError if it does not settle within `ms` milliseconds.
 */
export async function withTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  ms: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const timeoutErr = new TimeoutError(`Operation timed out after ${ms}ms`);
      controller.abort(timeoutErr);
      reject(timeoutErr);
    }, Math.max(0, ms));
  });

  const workPromise = Promise.resolve().then(() => fn(controller.signal));
  // Avoid unhandled rejection if the underlying work rejects after timeout wins the race.
  workPromise.catch(() => {});

  try {
    return await Promise.race([workPromise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Execute `fn` with per-attempt timeout and exponential backoff with full jitter:
 * delay = random() * min(maxDelayMs, baseDelayMs * 2^(attempt - 1)).
 */
export async function withRetry<T>(
  fn: (attempt: number, signal: AbortSignal) => Promise<T>,
  opts: RetryOptions,
): Promise<T> {
  if (opts.maxAttempts < 1) {
    throw new RangeError("maxAttempts must be at least 1");
  }

  const sleep = opts.sleep ?? defaultSleep;
  const random = opts.random ?? Math.random;

  let lastError: unknown;
  for (let attempt = 1; attempt <= opts.maxAttempts; attempt += 1) {
    try {
      return await withTimeout((signal) => fn(attempt, signal), opts.attemptTimeoutMs);
    } catch (err) {
      lastError = err;
      if (!opts.isRetryable(err) || attempt >= opts.maxAttempts) {
        throw err;
      }
      const capped = Math.min(opts.maxDelayMs, opts.baseDelayMs * Math.pow(2, attempt - 1));
      await sleep(random() * capped);
    }
  }

  throw lastError;
}

/**
 * Classify transient AWS SDK / Lambda / timeout errors eligible for retry.
 */
export function isTransientAwsError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }

  const candidate = err as {
    name?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };

  if (typeof candidate.name === "string" && TRANSIENT_AWS_ERROR_NAMES.has(candidate.name)) {
    return true;
  }

  const status = candidate.$metadata?.httpStatusCode;
  if (typeof status === "number" && (status === 429 || (status >= 500 && status < 600))) {
    return true;
  }

  return false;
}
