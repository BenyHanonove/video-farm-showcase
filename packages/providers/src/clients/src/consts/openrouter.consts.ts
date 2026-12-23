// OpenRouter API endpoint, size limits, retry defaults, and transient network error codes
export const OPENROUTER_BASE = "https://openrouter.ai/api/v1";
export const MAX_RESPONSE_BYTES = 25 * 1024 * 1024;
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_BASE_DELAY_MS = 500;
export const DEFAULT_MAX_DELAY_MS = 8_000;
export const DEFAULT_ATTEMPT_TIMEOUT_MS = 60_000;
// Total budget of one paid image generation across all attempts (speech uses the attempt timeout)
export const IMAGE_TIMEOUT_MS = 90_000;
// The generation record appears shortly after the response, so a 404 is retried
export const COST_LOOKUP_TIMEOUT_MS = 5_000;
export const COST_LOOKUP_DELAYS_MS = [1_000, 2_000, 4_000] as const;

export const NETWORK_ERROR_CODES: ReadonlySet<string> = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "ECONNREFUSED",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);
