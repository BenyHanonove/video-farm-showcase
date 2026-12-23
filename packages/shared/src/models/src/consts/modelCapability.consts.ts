// Shared model step type
import type { ModelStep } from "@vf/shared/config/index";

// What a catalog model can produce
export const ModelCapability = { Text: "text", Image: "image", Speech: "speech", Video: "video" } as const;
export type ModelCapability = (typeof ModelCapability)[keyof typeof ModelCapability];

// UserSettings field and pipeline steps served by each capability
export const MODEL_CAPABILITIES = {
  text: {
    field: "textModelId",
    steps: ["bible", "pitch", "revision", "research", "script", "scenes", "imagePrompt", "metadata"],
  },
  image: { field: "imageModelId", steps: ["image", "thumbnail"] },
  speech: { field: "speechModelId", steps: ["voice"] },
  // Not a pipeline step: clips have no default model, only the one the user selected
  video: { field: "videoModelId", steps: [] },
} as const satisfies Record<ModelCapability, { field: string; steps: readonly ModelStep[] }>;

// Capability that serves a pipeline step
export function capabilityForStep(step: ModelStep): ModelCapability {
  const found = Object.values(ModelCapability).find((capability) => {
    const steps: readonly ModelStep[] = MODEL_CAPABILITIES[capability].steps;
    return steps.includes(step);
  });
  if (!found) throw new Error(`No model capability for step ${step}`);
  return found;
}
