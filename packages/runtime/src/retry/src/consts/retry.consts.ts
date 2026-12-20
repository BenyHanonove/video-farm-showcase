// AWS SDK / Lambda / timeout error names eligible for automatic retry
export const TRANSIENT_AWS_ERROR_NAMES: ReadonlySet<string> = new Set([
  "ThrottlingException",
  "TooManyRequestsException",
  "ProvisionedThroughputExceededException",
  "ServiceException",
  "Lambda.ServiceException",
  "RequestTimeout",
  "TimeoutError",
]);
