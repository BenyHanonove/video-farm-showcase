// Shared JSON value types
import type { JsonObject } from "@vf/shared/json.types";

// Pipeline step identifiers configurable per channel
export type ModelStep =
  | "bible"
  | "pitch"
  | "revision"
  | "research"
  | "script"
  | "scenes"
  | "imagePrompt"
  | "image"
  | "voice"
  | "metadata"
  | "thumbnail";

// Supported AI provider backends
export type ProviderName = "openrouter" | "mock";

// Origin actor recorded on DynamoDB item writes
export type LastEditor = "api" | "workflow" | "system";

// Effective model configuration stored in ModelSetting or SSM defaults
export interface ModelStepConfig {
  provider: ProviderName;
  model: string;
  params: JsonObject;
  fallbackModel?: string;
}
