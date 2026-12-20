// Shared model step constants, config types, and JSON types
import {
  MODEL_STEP_VALUES,
  type JsonObject,
  type JsonValue,
  type ModelStep,
  type ModelStepConfig,
  type ProviderName,
  type Stage,
} from "@vf/shared";

// Canonical 11 configurable AI pipeline steps
export const MODEL_STEPS: readonly ModelStep[] = MODEL_STEP_VALUES;

// Allow-listed model params keys (shared contract with H4 Task 1)
export const ALLOWED_PARAM_KEYS: ReadonlySet<string> = new Set([
  "temperature",
  "top_p",
  "max_tokens",
  "voice",
  "size",
]);

const MODEL_STEP_SET: ReadonlySet<string> = new Set(MODEL_STEPS);

// Type guard for non-null plain JSON objects
function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return value !== null && value !== undefined && typeof value === "object" && !Array.isArray(value);
}

// Validate a full 11-step defaults JSON payload for the target stage before any SSM write
export function validateDefaults(
  input: JsonValue,
  stage: Stage,
): Record<ModelStep, ModelStepConfig> {
  if (!isJsonObject(input)) {
    throw new Error("Model defaults input must be a JSON object keyed by pipeline step.");
  }

  // Reject any unknown step keys first
  for (const key of Object.keys(input)) {
    if (!MODEL_STEP_SET.has(key)) {
      throw new Error(`Unknown model step "${key}" in defaults payload.`);
    }
  }

  const validated: Partial<Record<ModelStep, ModelStepConfig>> = {};

  for (const step of MODEL_STEPS) {
    if (!Object.hasOwn(input, step)) {
      throw new Error(`Missing required model step "${step}" in defaults payload.`);
    }

    const rawEntry = input[step];
    if (!isJsonObject(rawEntry)) {
      throw new Error(`Step "${step}" must be an object with provider, model, and params.`);
    }

    const rawProvider = rawEntry["provider"];
    if (rawProvider !== "mock" && rawProvider !== "openrouter") {
      throw new Error(
        `Step "${step}" has invalid provider "${String(rawProvider)}"; expected "mock" or "openrouter".`,
      );
    }
    const provider: ProviderName = rawProvider;

    if (stage === "live" && provider === "mock") {
      throw new Error(`Step "${step}" cannot use provider "mock" on stage "live".`);
    }

    const rawModel = rawEntry["model"];
    if (typeof rawModel !== "string" || rawModel.trim() === "") {
      throw new Error(`Step "${step}" must specify a non-empty model string.`);
    }

    const rawParams = rawEntry["params"];
    if (!isJsonObject(rawParams)) {
      throw new Error(`Step "${step}" params must be a plain object.`);
    }

    const cleanParams: JsonObject = {};
    for (const [paramKey, paramVal] of Object.entries(rawParams)) {
      if (!ALLOWED_PARAM_KEYS.has(paramKey)) {
        throw new Error(
          `Step "${step}" has disallowed params key "${paramKey}"; allowed: ${Array.from(ALLOWED_PARAM_KEYS).join(", ")}.`,
        );
      }
      if (paramVal !== undefined) {
        cleanParams[paramKey] = paramVal;
      }
    }

    const rawFallback = rawEntry["fallbackModel"];
    if (rawFallback !== undefined && (typeof rawFallback !== "string" || rawFallback.trim() === "")) {
      throw new Error(`Step "${step}" fallbackModel must be a non-empty string when provided.`);
    }

    validated[step] = {
      provider,
      model: rawModel.trim(),
      params: cleanParams,
      ...(typeof rawFallback === "string" ? { fallbackModel: rawFallback.trim() } : {}),
    };
  }

  return validated as Record<ModelStep, ModelStepConfig>;
}
