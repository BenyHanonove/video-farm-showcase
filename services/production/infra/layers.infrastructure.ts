// External Pulumi AWS provider and core types
import * as aws from "@pulumi/aws";
import type { Output } from "@pulumi/pulumi";

// Shared stage type and ARN builders
import { buildDynamoTableArn, buildSsmParameterArn, type Stage } from "@vf/shared";
import { openRouterKeyParam } from "@vf/runtime";

// Render fleet output contract
import type { RenderResources } from "@vf/production/infra/render.infrastructure";

export interface ProductionUpstreamConfig {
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
  pitchTableName: string;
  pitchTableArn: string;
  assetsBucket: string;
  eventBusName: string;
  eventBusArn: string;
}

// Provision the 4 layer Lambdas for production with strict IAM boundaries
export function createProductionLayers(
  stage: Stage,
  videoTable: aws.dynamodb.Table,
  videoChatTable: aws.dynamodb.Table,
  upstream: ProductionUpstreamConfig,
  renderResources: RenderResources,
  alertsTopicArn?: Output<string> | string,
) {
  const region = aws.getRegionOutput().region;
  const accountId = aws.getCallerIdentityOutput().accountId;
  const renderJobTableArn =
    renderResources.jobTableArn ??
    $util
      .all([region, accountId, renderResources.jobTableName])
      .apply(([r, a, name]) => buildDynamoTableArn(r, a, name));
  const defaultsParamArn = $util
    .all([region, accountId])
    .apply(([r, a]) => buildSsmParameterArn(r, a, `/vf/${stage}/defaults/*`));

  const openRouterKeyArn = $util
    .all([region, accountId])
    .apply(([r, a]) => buildSsmParameterArn(r, a, openRouterKeyParam(stage)));

  const capParamArn = $util
    .all([region, accountId])
    .apply(([r, a]) => buildSsmParameterArn(r, a, `/vf/${stage}/limits/video-max-usd*`));

  const scriptApprovalArn = $util
    .all([region, accountId])
    .apply(([r, a]) => buildSsmParameterArn(r, a, `/vf/${stage}/production/script-approval`));

  // Keys that users store themselves (read-only here; channels writes them)
  const userKeysArn = $util
    .all([region, accountId])
    .apply(([r, a]) => buildSsmParameterArn(r, a, `/vf-secrets/${stage}/users/*`));

  // The Drive secret; Secrets Manager adds six random characters to its ARN
  const driveSecretArn = $util
    .all([region, accountId])
    .apply(([r, a]) => `arn:aws:secretsmanager:${r}:${a}:secret:vf/${stage}/drive/refresh-token-??????`);

  // Pure domain rules: zero IAM permissions beyond CloudWatch logs
  const domainFn = new sst.aws.Function("ProductionDomain", {
    handler: "domain/domain.handler.handler",
    timeout: "10 seconds",
    memory: "256 MB",
  });

  // Infrastructure adapter: Video RW, upstream Channel/ModelSetting/Pitch RO, S3 work/* and videos/*, SSM defaults, SFN, EventBridge
  const infraFn = new sst.aws.Function("ProductionInfrastructure", {
    handler: "infrastructure/index.handler",
    timeout: "540 seconds",
    memory: "1024 MB",
    environment: {
      VIDEO_TABLE_NAME: videoTable.name,
      VIDEO_CHAT_TABLE_NAME: videoChatTable.name,
      CHANNEL_TABLE_NAME: upstream.channelTableName,
      ART_STYLE_TABLE_NAME: upstream.artStyleTableName,
      PROMPT_TABLE_NAME: upstream.promptTableName,
      MODEL_TABLE_NAME: upstream.modelTableName,
      MODEL_CATALOG_TABLE_NAME: upstream.modelCatalogTableName,
      USER_SETTINGS_TABLE_NAME: upstream.userSettingsTableName,
      PITCH_TABLE_NAME: upstream.pitchTableName,
      ASSETS_BUCKET: upstream.assetsBucket,
      EVENT_BUS_NAME: upstream.eventBusName,
      BUILD_STATE_MACHINE_ARN: renderResources.stateMachineArn,
      RENDER_JOB_TABLE_NAME: renderResources.jobTableName,
      RENDER_QUEUE_URL: renderResources.queueUrl,
      STAGE: stage,
    },
    permissions: [
      {
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query", "dynamodb:Scan"],
        resources: [videoTable.arn, $util.interpolate`${videoTable.arn}/index/*`, renderJobTableArn],
      },
      {
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"],
        resources: [videoChatTable.arn],
      },
      {
        actions: ["sqs:GetQueueAttributes"],
        resources: [renderResources.queueArn],
      },
      {
        actions: ["dynamodb:GetItem", "dynamodb:Query"],
        resources: [upstream.channelTableArn, upstream.modelTableArn, upstream.pitchTableArn],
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
        // The approved pitch thumbnail
        actions: ["s3:GetObject"],
        resources: [`arn:aws:s3:::${upstream.assetsBucket}/pitches/*`],
      },
      {
        actions: ["s3:GetObject", "s3:PutObject"],
        resources: [
          `arn:aws:s3:::${upstream.assetsBucket}/work/*`,
          `arn:aws:s3:::${upstream.assetsBucket}/videos/*`,
        ],
      },
      {
        // Without ListBucket a missing key answers 403 instead of 404
        actions: ["s3:ListBucket"],
        resources: [`arn:aws:s3:::${upstream.assetsBucket}`],
        conditions: [{ test: "StringLike", variable: "s3:prefix", values: ["work/*", "videos/*"] }],
      },
      {
        actions: ["ssm:GetParameter"],
        resources: [defaultsParamArn, openRouterKeyArn, capParamArn, scriptApprovalArn, userKeysArn],
      },
      {
        actions: ["secretsmanager:GetSecretValue"],
        resources: [driveSecretArn],
      },
      {
        actions: ["states:StartExecution"],
        resources: [renderResources.stateMachineArn],
      },
      {
        actions: ["events:PutEvents"],
        resources: [upstream.eventBusArn],
        conditions: [{ test: "StringEquals", variable: "events:source", values: ["vf.production"] }],
      },
    ],
  });

  // Application orchestration: invokes only its own infrastructure and domain Lambdas
  const appFn = new sst.aws.Function("ProductionApplication", {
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
  const apiFn = new sst.aws.Function("ProductionApi", {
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
    new aws.cloudwatch.MetricAlarm(`Production${label}ErrorsAlarm`, {
      name: `vf-${stage}-production-${slug}-errors`,
      comparisonOperator: "GreaterThanThreshold",
      evaluationPeriods: 1,
      metricName: "Errors",
      namespace: "AWS/Lambda",
      period: 60,
      statistic: "Sum",
      threshold: 0,
      treatMissingData: "notBreaching",
      dimensions: { FunctionName: fn.name },
      alarmDescription: `Production ${label} Lambda errors > 0`,
      ...alarmActions,
    });
    new aws.cloudwatch.MetricAlarm(`Production${label}ThrottlesAlarm`, {
      name: `vf-${stage}-production-${slug}-throttles`,
      comparisonOperator: "GreaterThanThreshold",
      evaluationPeriods: 1,
      metricName: "Throttles",
      namespace: "AWS/Lambda",
      period: 60,
      statistic: "Sum",
      threshold: 0,
      treatMissingData: "notBreaching",
      dimensions: { FunctionName: fn.name },
      alarmDescription: `Production ${label} Lambda throttles > 0`,
      ...alarmActions,
    });
  }

  return { domainFn, infraFn, appFn, apiFn };
}

// Errors > 0 alarm for an ops Lambda (render machine, DLQ handler, reconciler)
export function createOpsLambdaAlarm(
  stage: Stage,
  slug: string,
  label: string,
  fn: { name: Output<string> },
  alertsTopicArn?: string,
) {
  return new aws.cloudwatch.MetricAlarm(`Production${label}ErrorsAlarm`, {
    name: `vf-${stage}-production-${slug}-errors`,
    comparisonOperator: "GreaterThanThreshold",
    evaluationPeriods: 1,
    metricName: "Errors",
    namespace: "AWS/Lambda",
    period: 300,
    statistic: "Sum",
    threshold: 0,
    treatMissingData: "notBreaching",
    dimensions: { FunctionName: fn.name },
    alarmDescription: `Production ${label} Lambda errors > 0`,
    ...(alertsTopicArn ? { alarmActions: [alertsTopicArn] } : {}),
  });
}
