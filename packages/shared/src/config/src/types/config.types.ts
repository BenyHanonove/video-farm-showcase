// Shared JSON value types
import type { JsonObject } from "@vf/shared/json/index";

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

// Field specification for a single environment variable
export interface ConfigFieldSpec {
  required: boolean;
  default?: string;
  allowedEmpty?: false;
}

// Map of output config keys to their validation specs
export type ConfigSpec<T extends Record<string, string>> = {
  [K in keyof T]: ConfigFieldSpec;
};
