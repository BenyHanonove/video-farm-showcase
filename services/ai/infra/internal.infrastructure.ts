// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type and SSM ARN builder
import { buildSsmParameterArn, type Stage } from "@vf/shared";

// Tables of the service
import type { AiTableResources } from "@vf/ai/infra/tables.infrastructure";

// Provision the function other services call: it can read models and prompts, never write them
export function createAiInternal(stage: Stage, accountId: string, tables: AiTableResources) {
  const region = aws.getRegionOutput().region;
  const defaultsArn = region.apply((r) => buildSsmParameterArn(r, accountId, `/vf/${stage}/defaults/*`));

  // ai.resolve, invoked by channels, pitches and videos
  const internalFn = new sst.aws.Function("AiInternal", {
    handler: "internal/internal.handler.handler",
    timeout: "15 seconds",
    memory: "256 MB",
    environment: {
      AI_SELECTION_TABLE_NAME: tables.selection.name,
      AI_CATALOG_TABLE_NAME: tables.catalog.name,
      AI_CHANNEL_MODEL_TABLE_NAME: tables.channelModel.name,
      AI_PROMPT_TABLE_NAME: tables.prompt.name,
      STAGE: stage,
    },
    permissions: [
      {
        actions: ["dynamodb:GetItem"],
        resources: [tables.selection.arn, tables.catalog.arn, tables.channelModel.arn, tables.prompt.arn],
      },
      { actions: ["ssm:GetParameter"], resources: [defaultsArn] },
    ],
  });

  return { internalFn };
}
