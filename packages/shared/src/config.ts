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

export type ProviderName = "openrouter" | "mock";

export type LastEditor = "api" | "workflow" | "system";

export interface ModelStepConfig {
  provider: ProviderName;
  model: string;
  params: Record<string, unknown>;
  fallbackModel?: string;
}
