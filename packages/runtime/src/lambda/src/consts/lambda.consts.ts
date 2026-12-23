// Default retry and timeout settings for LambdaInvoker
// Chain for paid work: infrastructure Lambda 540s < this wait < application Lambda 840s < background wait < API Lambda 870s
export const DEFAULT_ATTEMPT_TIMEOUT_MS = 550_000;
// The API Lambda's wait for jobs and workflow steps (HTTP requests keep their own short wait)
export const BACKGROUND_ATTEMPT_TIMEOUT_MS = 850_000;
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_BASE_DELAY_MS = 200;
export const DEFAULT_MAX_DELAY_MS = 4_000;
