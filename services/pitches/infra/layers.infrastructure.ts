// External Pulumi AWS provider and core types
import * as aws from "@pulumi/aws";
import type { Output } from "@pulumi/pulumi";

// Shared stage type, SSM ARN builder, and OpenRouter secret parameter path
import { buildSsmParameterArn, type Stage } from "@vf/shared";
import { openRouterKeyParam } from "@vf/runtime";

export interface PitchesUpstreamConfig {
  accountId: string;
  channelTableName: string;
  channelTableArn: string;
  artStyleTableName: string;
  artStyleTableArn: string;
  promptTableName: string;
  promptTableArn: string;
  modelTableName: string;
  modelTableArn: string;
  modelCatalogTableName: string;
  modelCatalogTableArn: string;
  userSettingsTableName: string;
  userSettingsTableArn: string;
  assetsBucket: string;
  eventBusName: string;
  eventBusArn: string;
}

// Provision the 4 layer Lambdas for pitches with strict IAM boundaries
export function createPitchesLayers(
  stage: Stage,
  pitchTable: aws.dynamodb.Table,
  pitchChatTable: aws.dynamodb.Table,
  upstream: PitchesUpstreamConfig,
  alertsTopicArn?: Output<string> | string,
) {
  const region = aws.getRegionOutput().region;
  const defaultsParamArn = region.apply((r) =>
    buildSsmParameterArn(r, upstream.accountId, `/vf/${stage}/defaults/*`),
  );
  const openRouterKeyArn = region.apply((r) =>
    buildSsmParameterArn(r, upstream.accountId, openRouterKeyParam(stage)),
  );

  // Keys that users store themselves (read-only here; channels writes them)
  const userKeysArn = region.apply((r) =>
    buildSsmParameterArn(r, upstream.accountId, `/vf-secrets/${stage}/users/*/openrouter-key`),
  );

  // Pure domain rules: zero IAM permissions beyond CloudWatch logs
  const domainFn = new sst.aws.Function("PitchesDomain", {
    handler: "domain/domain.handler.handler",
    timeout: "10 seconds",
    memory: "256 MB",
  });

  // Infrastructure adapter: Pitch RW, upstream Channel/ModelSetting RO, S3 pitches/*, SSM defaults, EventBridge
  const infraFn = new sst.aws.Function("PitchesInfrastructure", {
    handler: "infrastructure/index.handler",
    timeout: "540 seconds",
    memory: "1024 MB",
    environment: {
      PITCH_TABLE_NAME: pitchTable.name,
      PITCH_CHAT_TABLE_NAME: pitchChatTable.name,
      CHANNEL_TABLE_NAME: upstream.channelTableName,
      ART_STYLE_TABLE_NAME: upstream.artStyleTableName,
      PROMPT_TABLE_NAME: upstream.promptTableName,
      MODEL_TABLE_NAME: upstream.modelTableName,
      MODEL_CATALOG_TABLE_NAME: upstream.modelCatalogTableName,
      USER_SETTINGS_TABLE_NAME: upstream.userSettingsTableName,
      ASSETS_BUCKET: upstream.assetsBucket,
      EVENT_BUS_NAME: upstream.eventBusName,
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
        resources: [pitchTable.arn, $interpolate`${pitchTable.arn}/index/*`],
      },
      {
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"],
        resources: [pitchChatTable.arn],
      },
      {
        actions: ["dynamodb:GetItem", "dynamodb:Query"],
        resources: [upstream.channelTableArn, upstream.modelTableArn],
      },
      {
        actions: ["dynamodb:GetItem"],
        resources: [upstream.modelCatalogTableArn, upstream.userSettingsTableArn],
      },
      // The channel's default art style
      { actions: ["dynamodb:GetItem"], resources: [upstream.artStyleTableArn] },
      // The owner's own prompts
      { actions: ["dynamodb:GetItem"], resources: [upstream.promptTableArn] },
      {
        actions: ["s3:PutObject", "s3:GetObject"],
        resources: [`arn:aws:s3:::${upstream.assetsBucket}/pitches/*`],
      },
      {
        actions: ["ssm:GetParameter"],
        resources: [defaultsParamArn, openRouterKeyArn, userKeysArn],
      },
    ],
  });

  // Restrict EventBridge PutEvents to this service's source string only
  new aws.iam.RolePolicy("PitchesPutEventsSourcePolicy", {
    role: infraFn.nodes.role.name,
    policy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Action: ["events:PutEvents"],
          Resource: upstream.eventBusArn,
          Condition: {
            StringEquals: { "events:source": "vf.pitches" },
          },
        },
      ],
    }),
  });

  // Application orchestration: invokes only its own infrastructure and domain Lambdas
  const appFn = new sst.aws.Function("PitchesApplication", {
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
  const apiFn = new sst.aws.Function("PitchesApi", {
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
    new aws.cloudwatch.MetricAlarm(`Pitches${label}ErrorsAlarm`, {
      name: `vf-${stage}-pitches-${slug}-errors`,
      comparisonOperator: "GreaterThanThreshold",
      evaluationPeriods: 1,
      metricName: "Errors",
      namespace: "AWS/Lambda",
      period: 60,
      statistic: "Sum",
      threshold: 0,
      treatMissingData: "notBreaching",
      dimensions: { FunctionName: fn.name },
      alarmDescription: `Pitches ${label} Lambda errors > 0`,
      ...alarmActions,
    });
    new aws.cloudwatch.MetricAlarm(`Pitches${label}ThrottlesAlarm`, {
      name: `vf-${stage}-pitches-${slug}-throttles`,
      comparisonOperator: "GreaterThanThreshold",
      evaluationPeriods: 1,
      metricName: "Throttles",
      namespace: "AWS/Lambda",
      period: 60,
      statistic: "Sum",
      threshold: 0,
      treatMissingData: "notBreaching",
      dimensions: { FunctionName: fn.name },
      alarmDescription: `Pitches ${label} Lambda throttles > 0`,
      ...alarmActions,
    });
  }

  return { domainFn, infraFn, appFn, apiFn };
}
