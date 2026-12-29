// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type, ARN builder and the name of another service's function
import { buildLambdaFunctionArn, type Stage } from "@vf/shared";
import { serviceFunctionName } from "@vf/runtime";

// Provision the layer Lambdas with nested timeouts and least-privilege IAM (domain/ runs in process, so it has no Lambda)
export function createStylesLayers(stage: Stage, accountId: string, styleTable: aws.dynamodb.Table) {
  const region = aws.getRegionOutput().region;
  const channelsInternalArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "channels", "internal")),
  );

  // Infrastructure adapter: own table and the count of channels that use a style
  const infraFn = new sst.aws.Function("StylesInfrastructure", {
    handler: "infrastructure/index.handler",
    timeout: "25 seconds",
    memory: "512 MB",
    environment: {
      STYLES_STYLE_TABLE_NAME: styleTable.name,
      STAGE: stage,
    },
    permissions: [
      {
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"],
        resources: [styleTable.arn],
      },
      { actions: ["lambda:InvokeFunction"], resources: [channelsInternalArn] },
    ],
  });

  // Application orchestration: invokes only its own infrastructure Lambda
  const appFn = new sst.aws.Function("StylesApplication", {
    handler: "application/index.handler",
    timeout: "28 seconds",
    memory: "256 MB",
    environment: { INFRASTRUCTURE_ARN: infraFn.arn },
    permissions: [{ actions: ["lambda:InvokeFunction"], resources: [infraFn.arn] }],
  });

  // API entry point: invokes only its own application Lambda
  const apiFn = new sst.aws.Function("StylesApi", {
    handler: "api/index.handler",
    timeout: "30 seconds",
    memory: "256 MB",
    environment: { APPLICATION_ARN: appFn.arn, STAGE: stage },
    permissions: [{ actions: ["lambda:InvokeFunction"], resources: [appFn.arn] }],
  });

  return { infraFn, appFn, apiFn };
}

// CloudWatch Errors and Throttles alarms per function
export function createStylesAlarms(stage: Stage, functions: Record<string, sst.aws.Function>, alertsTopicArn: string) {
  for (const [label, fn] of Object.entries(functions)) {
    for (const metric of ["Errors", "Throttles"]) {
      new aws.cloudwatch.MetricAlarm(`Styles${label}${metric}Alarm`, {
        name: `vf-${stage}-styles-${label.toLowerCase()}-${metric.toLowerCase()}`,
        comparisonOperator: "GreaterThanThreshold",
        evaluationPeriods: 1,
        metricName: metric,
        namespace: "AWS/Lambda",
        period: 60,
        statistic: "Sum",
        threshold: 0,
        treatMissingData: "notBreaching",
        dimensions: { FunctionName: fn.name },
        alarmDescription: `Styles ${label} Lambda ${metric.toLowerCase()} > 0`,
        alarmActions: [alertsTopicArn],
      });
    }
  }
}
