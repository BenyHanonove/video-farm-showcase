// Shared model and prompt types
import type { ModelStep, ModelStepConfig, PromptKey } from "@vf/shared";

// What a job asks the ai service for; without a prompt key only the model is needed
export interface PitchStepRequest {
  channelId: string;
  step: ModelStep;
  promptKey?: PromptKey;
}

// Model of a job step, with the owner's own instructions when there are any
export interface PitchStep {
  setting: ModelStepConfig;
  instructions?: string;
}
