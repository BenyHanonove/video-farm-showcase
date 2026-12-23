// Shared strict JSON types (no unknown/any)
import type { JsonObject, JsonValue } from "@vf/shared/json/index";

// Allowed model parameter keys across chat, image, and speech adapters
export const ALLOWED_PARAM_KEYS: ReadonlySet<string> = new Set([
  "temperature",
  "top_p",
  "max_tokens",
  "voice",
  "size",
]);

export const MAX_TOKENS_CAP = 16_000;
export const DEFAULT_CHAT_MAX_TOKENS = 16_000;

const SIZE_PATTERN = /^\d{2,4}x\d{2,4}$/;

export type ValidatedParamsResult =
  | { ok: true; value: Record<string, string | number> }
  | { ok: false; message: string };

// Validate user-supplied model parameters against the allow-list and numeric/format bounds
export function validateParams(params: JsonValue | object | undefined): ValidatedParamsResult {
  if (params === undefined) {
    return { ok: true, value: {} };
  }
  if (typeof params !== "object" || params === null || Array.isArray(params)) {
    return { ok: false, message: "params must be an object" };
  }

  const out: Record<string, string | number> = {};
  for (const [key, val] of Object.entries(params as Record<string, JsonValue | undefined>)) {
    if (!ALLOWED_PARAM_KEYS.has(key)) {
      return { ok: false, message: `Unsupported param key "${key}"` };
    }
    if (key === "temperature") {
      if (typeof val !== "number" || !Number.isFinite(val) || val < 0 || val > 2) {
        return { ok: false, message: 'Param "temperature" must be a number between 0 and 2' };
      }
      out[key] = val;
      continue;
    }
    if (key === "top_p") {
      if (typeof val !== "number" || !Number.isFinite(val) || val < 0 || val > 1) {
        return { ok: false, message: 'Param "top_p" must be a number between 0 and 1' };
      }
      out[key] = val;
      continue;
    }
    if (key === "max_tokens") {
      if (typeof val !== "number" || !Number.isInteger(val) || val < 1 || val > MAX_TOKENS_CAP) {
        return { ok: false, message: `Param "max_tokens" must be an integer between 1 and ${MAX_TOKENS_CAP}` };
      }
      out[key] = val;
      continue;
    }
    if (key === "voice") {
      if (typeof val !== "string" || val.length < 1 || val.length > 64) {
        return { ok: false, message: 'Param "voice" must be a string of 1 to 64 characters' };
      }
      out[key] = val;
      continue;
    }
    if (key === "size") {
      if (typeof val !== "string" || !SIZE_PATTERN.test(val)) {
        return { ok: false, message: 'Param "size" must match WxH dimensions (e.g. 1024x576)' };
      }
      out[key] = val;
    }
  }

  return { ok: true, value: out };
}

// Merge sanitised params under adapter-owned base fields so base always wins and unknown keys are dropped
export function applyParams(
  base: JsonObject,
  params: JsonObject | undefined,
  kind: "chat" | "image" | "speech",
): JsonObject {
  const sanitized: JsonObject = {};

  if (params && typeof params === "object" && !Array.isArray(params)) {
    const temp = params.temperature;
    if (typeof temp === "number" && Number.isFinite(temp) && temp >= 0 && temp <= 2) {
      sanitized.temperature = temp;
    }

    const topP = params.top_p;
    if (typeof topP === "number" && Number.isFinite(topP) && topP >= 0 && topP <= 1) {
      sanitized.top_p = topP;
    }

    const maxTokens = params.max_tokens;
    if (typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens >= 1) {
      sanitized.max_tokens = Math.min(Math.floor(maxTokens), MAX_TOKENS_CAP);
    }

    const voice = params.voice;
    if (typeof voice === "string" && voice.length >= 1 && voice.length <= 64) {
      sanitized.voice = voice;
    }

    const size = params.size;
    if (typeof size === "string" && SIZE_PATTERN.test(size)) {
      sanitized.size = size;
    }
  }

  if (kind === "chat") {
    const requestedMax = typeof sanitized.max_tokens === "number" ? sanitized.max_tokens : DEFAULT_CHAT_MAX_TOKENS;
    sanitized.max_tokens = Math.min(requestedMax, MAX_TOKENS_CAP);
  }

  return { ...sanitized, ...base };
}
