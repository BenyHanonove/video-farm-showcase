// Shared model steps, response helpers, and DTO parser
import {
  err,
  MODEL_STEP_VALUES,
  ok,
  parseInputDto,
  type JsonObject,
  type JsonValue,
  type LayerResponse,
  type ModelStep,
  type Stage,
} from "@vf/shared";

// Model schema and types
import { SetModelRequestSchema } from "@vf/channels/domain/model/model.schema";
import type { ValidatedSetModel } from "@vf/channels/domain/model/model.types";

// All valid model configuration steps
export const MODEL_STEPS: readonly ModelStep[] = MODEL_STEP_VALUES;

const ALLOWED_MODEL_PARAM_KEYS: ReadonlySet<string> = new Set([
  "temperature",
  "top_p",
  "max_tokens",
  "voice",
  "size",
]);
const MAX_TOKENS_CAP = 16_000;
const SIZE_PATTERN = /^\d{2,4}x\d{2,4}$/;

// Pure domain validation matching @vf/providers param allow-list (domain cannot import providers)
function validateModelParams(params: JsonValue | object | undefined): { ok: true; value: JsonObject } | { ok: false; message: string } {
  if (params === undefined) return { ok: true, value: {} };
  if (typeof params !== "object" || params === null || Array.isArray(params)) {
    return { ok: false, message: "params must be an object" };
  }
  const out: JsonObject = {};
  for (const [key, val] of Object.entries(params as Record<string, JsonValue | undefined>)) {
    if (!ALLOWED_MODEL_PARAM_KEYS.has(key)) {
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

// Check whether a string is a valid pipeline model step
export function isValidModelStep(step: string): step is ModelStep {
  return (MODEL_STEPS as readonly string[]).includes(step);
}

// Validate PUT /channels/{id}/models/{step} input against stage policy and param allow-list
export function validateSetModel(
  step: string,
  input: JsonValue | object,
  stage: Stage,
): LayerResponse<ValidatedSetModel> {
  if (!isValidModelStep(step)) {
    return err("Validation", `Invalid model step: ${step}`);
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return err("Validation", "Request body must be an object");
  }
  const parsed = parseInputDto(
    SetModelRequestSchema,
    input as Record<string, string | number | boolean | null | undefined | object>,
    "SetModelRequest",
  );
  if (!parsed.ok) return parsed;

  if (parsed.data.provider === "mock" && stage === "live") {
    return err("Policy", "The mock provider is not allowed on live");
  }

  const paramsCheck = validateModelParams(parsed.data.params as JsonValue);
  if (!paramsCheck.ok) {
    return err("Validation", paramsCheck.message);
  }

  return ok({
    step,
    provider: parsed.data.provider,
    model: parsed.data.model,
    params: paramsCheck.value,
    ...(parsed.data.fallbackModel ? { fallbackModel: parsed.data.fallbackModel } : {}),
  });
}
