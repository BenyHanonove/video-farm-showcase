// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision the function other services call: it can read a style, never write one
export function createStylesInternal(stage: Stage, styleTable: aws.dynamodb.Table) {
  // style.get, invoked by channels, pitches and videos
  const internalFn = new sst.aws.Function("StylesInternal", {
    handler: "internal/internal.handler.handler",
    timeout: "15 seconds",
    memory: "256 MB",
    environment: {
      STYLES_STYLE_TABLE_NAME: styleTable.name,
      STAGE: stage,
    },
    permissions: [{ actions: ["dynamodb:GetItem"], resources: [styleTable.arn] }],
  });

  return { internalFn };
}
