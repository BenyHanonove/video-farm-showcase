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
} from "@vf/shared";

// Model schema and types
import { SetModelRequestSchema } from "@vf/channels/domain/model/model.schema";
import type { ValidatedSetModel } from "@vf/channels/domain/model/model.types";

// All valid model configuration steps
export const MODEL_STEPS: readonly ModelStep[] = MODEL_STEP_VALUES;

// Check whether a string is a valid pipeline model step
export function isValidModelStep(step: string): step is ModelStep {
  return (MODEL_STEPS as readonly string[]).includes(step);
}

// Validate PUT /channels/{id}/models/{step} input
export function validateSetModel(step: string, input: JsonValue | object): LayerResponse<ValidatedSetModel> {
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

  return ok({
    step,
    provider: parsed.data.provider,
    model: parsed.data.model,
    params: parsed.data.params as JsonObject,
    ...(parsed.data.fallbackModel ? { fallbackModel: parsed.data.fallbackModel } : {}),
  });
}
