// Shared typed errors and strict JSON types
import { DomainException, type JsonObject, type JsonValue } from "@vf/shared";

// OpenRouter endpoint and injectable fetch type
import { OPENROUTER_BASE } from "@vf/providers/clients/src/consts/openrouter.consts";
import type { OpenRouterKeyInfo } from "@vf/providers/clients/src/types/openrouter.types";
import type { FetchLike } from "@vf/providers/clients/src/types/providers.types";

const KEY_INFO_TIMEOUT_MS = 10_000;

function asObject(value: JsonValue | undefined): JsonObject | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
}

function isUsdOrNull(value: JsonValue | undefined): value is number | null {
  return value === null || typeof value === "number";
}

// Read the usage and remaining USD budget of a key (original errors are dropped because they can quote the key)
export async function getOpenRouterKeyInfo(
  apiKey: string,
  fetchFn: FetchLike = globalThis.fetch,
): Promise<OpenRouterKeyInfo> {
  let res: Response;
  try {
    res = await fetchFn(`${OPENROUTER_BASE}/key`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(KEY_INFO_TIMEOUT_MS),
    });
  } catch {
    throw new DomainException("Upstream", "OpenRouter key check failed (network error or timeout)");
  }
  if (!res.ok) {
    throw new DomainException("Upstream", `OpenRouter key check failed (${res.status})`);
  }

  let body: JsonValue;
  try {
    body = (await res.json()) as JsonValue;
  } catch {
    throw new DomainException("Upstream", "OpenRouter key check returned an unreadable response");
  }
  const data = asObject(asObject(body)?.data);
  const usage = data?.usage;
  const limit = data?.limit;
  const remaining = data?.limit_remaining;
  if (typeof usage !== "number" || !isUsdOrNull(limit) || !isUsdOrNull(remaining)) {
    throw new DomainException("Upstream", "OpenRouter key check response has invalid shape");
  }
  return { usageUsd: usage, limitUsd: limit, remainingUsd: remaining };
}
