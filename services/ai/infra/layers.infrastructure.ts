// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type, ARN builders and the name of another service's function
import { buildLambdaFunctionArn, buildSsmParameterArn, type Stage } from "@vf/shared";
import { serviceFunctionName } from "@vf/runtime";

// Tables of the service
import type { AiTableResources } from "@vf/ai/infra/tables.infrastructure";

// Provision the layer Lambdas with nested timeouts and least-privilege IAM
export function createAiLayers(stage: Stage, accountId: string, tables: AiTableResources) {
  const region = aws.getRegionOutput().region;
  const defaultsArn = region.apply((r) => buildSsmParameterArn(r, accountId, `/vf/${stage}/defaults/*`));
  const channelsInternalArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "channels", "internal")),
  );

  // Pure domain rules: no permissions beyond CloudWatch logs
  const domainFn = new sst.aws.Function("AiDomain", {
    handler: "domain/index.handler",
    timeout: "10 seconds",
    memory: "256 MB",
  });

  // Infrastructure adapter: own tables, stage defaults, model lists, and the channel owner check
  const infraFn = new sst.aws.Function("AiInfrastructure", {
    handler: "infrastructure/index.handler",
    timeout: "25 seconds",
    memory: "512 MB",
    environment: {
      AI_SELECTION_TABLE_NAME: tables.selection.name,
      AI_CATALOG_TABLE_NAME: tables.catalog.name,
      AI_CHANNEL_MODEL_TABLE_NAME: tables.channelModel.name,
      AI_PROMPT_TABLE_NAME: tables.prompt.name,
      STAGE: stage,
    },
    permissions: [
      { actions: ["dynamodb:GetItem", "dynamodb:UpdateItem"], resources: [tables.selection.arn] },
      { actions: ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:Query"], resources: [tables.catalog.arn] },
      { actions: ["dynamodb:PutItem", "dynamodb:Query", "dynamodb:GetItem"], resources: [tables.channelModel.arn] },
      // Resetting a prompt deletes it
      {
        actions: ["dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"],
        resources: [tables.prompt.arn],
      },
      { actions: ["ssm:GetParameter"], resources: [defaultsArn] },
      { actions: ["lambda:InvokeFunction"], resources: [channelsInternalArn] },
    ],
  });

  // Application orchestration: invokes only its own infrastructure and domain Lambdas
  const appFn = new sst.aws.Function("AiApplication", {
    handler: "application/index.handler",
    timeout: "28 seconds",
    memory: "256 MB",
    environment: { INFRASTRUCTURE_ARN: infraFn.arn, DOMAIN_ARN: domainFn.arn },
    permissions: [{ actions: ["lambda:InvokeFunction"], resources: [infraFn.arn, domainFn.arn] }],
  });

  // API entry point: invokes only its own application Lambda
  const apiFn = new sst.aws.Function("AiApi", {
    handler: "api/index.handler",
    timeout: "30 seconds",
    memory: "256 MB",
    environment: { APPLICATION_ARN: appFn.arn, STAGE: stage },
    permissions: [{ actions: ["lambda:InvokeFunction"], resources: [appFn.arn] }],
  });

  return { domainFn, infraFn, appFn, apiFn };
}

// CloudWatch Errors and Throttles alarms per function
export function createAiAlarms(stage: Stage, functions: Record<string, sst.aws.Function>, alertsTopicArn: string) {
  for (const [label, fn] of Object.entries(functions)) {
    for (const metric of ["Errors", "Throttles"]) {
      new aws.cloudwatch.MetricAlarm(`Ai${label}${metric}Alarm`, {
        name: `vf-${stage}-ai-${label.toLowerCase()}-${metric.toLowerCase()}`,
        comparisonOperator: "GreaterThanThreshold",
        evaluationPeriods: 1,
        metricName: metric,
        namespace: "AWS/Lambda",
        period: 60,
        statistic: "Sum",
        threshold: 0,
        treatMissingData: "notBreaching",
        dimensions: { FunctionName: fn.name },
        alarmDescription: `Ai ${label} Lambda ${metric.toLowerCase()} > 0`,
        alarmActions: [alertsTopicArn],
      });
    }
  }
}
