// Shared model step and provider types
import type { JsonObject, ModelStep, ProviderName } from "@vf/shared";

// Validated input for setting a per-channel model override
export interface ValidatedSetModel {
  step: ModelStep;
  provider: ProviderName;
  model: string;
  params: JsonObject;
  fallbackModel?: string;
}
