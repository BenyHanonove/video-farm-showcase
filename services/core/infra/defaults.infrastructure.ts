// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Canonical pipeline step list
import { MODEL_STEPS } from "@vf/core/infra/defaultModels.infrastructure";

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
