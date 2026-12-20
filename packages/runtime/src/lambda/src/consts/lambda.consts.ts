// Operations that must not be automatically retried on transient errors
export const NON_IDEMPOTENT_OPS: ReadonlySet<string> = new Set([
  "workflow.start",
  "videoRepo.createQueued",
]);

// Default retry and timeout settings for LambdaInvoker
export const DEFAULT_ATTEMPT_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_BASE_DELAY_MS = 200;
export const DEFAULT_MAX_DELAY_MS = 4_000;
