// AWS SDK error names indicating throttling before execution (safe to retry non-idempotent ops)
export const THROTTLE_AWS_ERROR_NAMES: ReadonlySet<string> = new Set([
  "ThrottlingException",
  "TooManyRequestsException",
  "ProvisionedThroughputExceededException",
]);

// AWS SDK / Lambda / timeout error names eligible for automatic retry on idempotent ops
export const TRANSIENT_AWS_ERROR_NAMES: ReadonlySet<string> = new Set([
  ...THROTTLE_AWS_ERROR_NAMES,
  "ServiceException",
  "Lambda.ServiceException",
  "RequestTimeout",
  "TimeoutError",
]);
