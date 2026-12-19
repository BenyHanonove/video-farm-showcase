// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared model step and stage types
import type { ModelStep, Stage } from "@vf/shared";

// All configurable AI pipeline steps
const MODEL_STEPS: readonly ModelStep[] = [
  "bible",
  "pitch",
  "revision",
  "research",
  "script",
  "scenes",
  "imagePrompt",
  "image",
  "voice",
  "metadata",
  "thumbnail",
];

// Seed default mock model settings in SSM without overwriting owner edits
export function createDefaultsInfrastructure(stage: Stage) {
  const defaultValue = JSON.stringify({
    provider: "mock",
    model: "mock",
    params: {},
  });

  for (const step of MODEL_STEPS) {
    new aws.ssm.Parameter(
      `SsmDefault-${step}`,
      {
        name: `/vf/${stage}/defaults/${step}`,
        type: "String",
        value: defaultValue,
        overwrite: true,
      },
      { ignoreChanges: ["value"] },
    );
  }
}
