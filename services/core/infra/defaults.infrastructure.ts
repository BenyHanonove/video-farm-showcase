import * as aws from "@pulumi/aws";
import type { ModelStep, Stage } from "@vf/shared";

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
