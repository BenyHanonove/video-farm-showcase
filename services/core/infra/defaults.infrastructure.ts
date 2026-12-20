// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared model step constants and stage type
import { MODEL_STEP_VALUES, type Stage } from "@vf/shared";

// All configurable AI pipeline steps
const MODEL_STEPS = MODEL_STEP_VALUES;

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
