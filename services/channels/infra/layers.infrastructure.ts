// External Pulumi AWS provider and core types
import * as aws from "@pulumi/aws";
import type { Output } from "@pulumi/pulumi";

// Shared stage type, ARN builders, and OpenRouter secret parameter path
import { buildLambdaFunctionArn, buildSsmParameterArn, type Stage } from "@vf/shared";
import { openRouterKeyParam, serviceFunctionName } from "@vf/runtime";

// Provision the 4 layer Lambdas with strict nested timeouts and least-privilege IAM
export function createChannelsLayers(
  stage: Stage,
  accountId: string,
  channelTable: aws.dynamodb.Table,
  modelSettingTable: aws.dynamodb.Table,
  modelCatalogTable: aws.dynamodb.Table,
  userSettingsTable: aws.dynamodb.Table,
  artStyleTable: aws.dynamodb.Table,
  promptTable: aws.dynamodb.Table,
  eventBusName: string,
  eventBusArn: string,
  alertsTopicArn?: Output<string> | string,
) {
  const region = aws.getRegionOutput().region;
  const defaultsParamArn = region.apply((r) =>
    buildSsmParameterArn(r, accountId, `/vf/${stage}/defaults/*`),
  );
  const openRouterKeyArn = region.apply((r) =>
    buildSsmParameterArn(r, accountId, openRouterKeyParam(stage)),
  );
  // User-owned secrets live outside /vf, so the CI deploy roles cannot read them
  const userSecretArns = ["openrouter-key", "google-drive", "google-drive-pending"].map((name) =>
    region.apply((r) => buildSsmParameterArn(r, accountId, `/vf-secrets/${stage}/users/*/${name}`)),
  );

  const stylesInternalArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "styles", "internal")),
  );

  // Pure domain rules: zero IAM permissions beyond CloudWatch logs
  const domainFn = new sst.aws.Function("ChannelsDomain", {
    handler: "domain/index.handler",
    timeout: "10 seconds",
    memory: "256 MB",
  });

  // Infrastructure adapter: owned tables, SSM defaults read, user key and Drive link storage, and EventBridge publish
  const infraFn = new sst.aws.Function("ChannelsInfrastructure", {
    handler: "infrastructure/index.handler",
    timeout: "540 seconds",
    memory: "1024 MB",
    environment: {
      CHANNEL_TABLE_NAME: channelTable.name,
      MODEL_TABLE_NAME: modelSettingTable.name,
      MODEL_CATALOG_TABLE_NAME: modelCatalogTable.name,
      USER_SETTINGS_TABLE_NAME: userSettingsTable.name,
      ART_STYLE_TABLE_NAME: artStyleTable.name,
      PROMPT_TABLE_NAME: promptTable.name,
      EVENT_BUS_NAME: eventBusName,
      STAGE: stage,
    },
    permissions: [
      {
        actions: [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:Query",
        ],
        resources: [
          channelTable.arn,
          modelSettingTable.arn,
          modelCatalogTable.arn,
          userSettingsTable.arn,
          artStyleTable.arn,
          promptTable.arn,
        ],
      },
      // Renaming moves the channel name guard item; unused art styles can be removed; resetting a prompt deletes it
      { actions: ["dynamodb:DeleteItem"], resources: [channelTable.arn, artStyleTable.arn, promptTable.arn] },
      {
        actions: ["ssm:GetParameter"],
        resources: [defaultsParamArn, openRouterKeyArn],
      },
      {
        actions: ["ssm:GetParameter", "ssm:PutParameter", "ssm:DeleteParameter"],
        resources: userSecretArns,
      },
      // A channel's default style is checked with the styles service
      { actions: ["lambda:InvokeFunction"], resources: [stylesInternalArn] },
    ],
  });

  // Restrict EventBridge PutEvents to this service's source string only
  new aws.iam.RolePolicy("ChannelsPutEventsSourcePolicy", {
    role: infraFn.nodes.role.name,
    policy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Action: ["events:PutEvents"],
          Resource: eventBusArn,
          Condition: {
            StringEquals: { "events:source": "vf.channels" },
          },
        },
      ],
    }),
  });

  // Application orchestration: invokes only its own infrastructure and domain Lambdas
  const appFn = new sst.aws.Function("ChannelsApplication", {
    handler: "application/index.handler",
    timeout: "840 seconds",
    memory: "512 MB",
    environment: {
      INFRASTRUCTURE_ARN: infraFn.arn,
      DOMAIN_ARN: domainFn.arn,
    },
    permissions: [
      {
        actions: ["lambda:InvokeFunction"],
        resources: [infraFn.arn, domainFn.arn],
      },
    ],
  });

  // API entry point: invokes only its own application Lambda
  const apiFn = new sst.aws.Function("ChannelsApi", {
    handler: "api/index.handler",
    timeout: "870 seconds",
    memory: "256 MB",
    environment: {
      APPLICATION_ARN: appFn.arn,
      STAGE: stage,
    },
    permissions: [
      {
        actions: ["lambda:InvokeFunction"],
        resources: [appFn.arn],
      },
    ],
  });

  // CloudWatch Errors and Throttles alarms per layer function
  const alarmActions = alertsTopicArn ? { alarmActions: [alertsTopicArn] } : {};
  const layerFns = [
    ["Domain", domainFn],
    ["Infrastructure", infraFn],
    ["Application", appFn],
    ["Api", apiFn],
  ] as const;
  for (const [label, fn] of layerFns) {
    const slug = label.toLowerCase();
    new aws.cloudwatch.MetricAlarm(`Channels${label}ErrorsAlarm`, {
      name: `vf-${stage}-channels-${slug}-errors`,
      comparisonOperator: "GreaterThanThreshold",
      evaluationPeriods: 1,
      metricName: "Errors",
      namespace: "AWS/Lambda",
      period: 60,
      statistic: "Sum",
      threshold: 0,
      treatMissingData: "notBreaching",
      dimensions: { FunctionName: fn.name },
      alarmDescription: `Channels ${label} Lambda errors > 0`,
      ...alarmActions,
    });
    new aws.cloudwatch.MetricAlarm(`Channels${label}ThrottlesAlarm`, {
      name: `vf-${stage}-channels-${slug}-throttles`,
      comparisonOperator: "GreaterThanThreshold",
      evaluationPeriods: 1,
      metricName: "Throttles",
      namespace: "AWS/Lambda",
      period: 60,
      statistic: "Sum",
      threshold: 0,
      treatMissingData: "notBreaching",
      dimensions: { FunctionName: fn.name },
      alarmDescription: `Channels ${label} Lambda throttles > 0`,
      ...alarmActions,
    });
  }

  return { domainFn, infraFn, appFn, apiFn };
}
