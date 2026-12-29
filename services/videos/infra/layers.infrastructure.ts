// External Pulumi AWS provider
import * as aws from "@pulumi/aws";
import type { Output } from "@pulumi/pulumi";

// Shared stage type, ARN builders and cross-service function naming
import { buildDynamoTableArn, buildLambdaFunctionArn, buildSsmParameterArn, type Stage } from "@vf/shared";
import { serviceFunctionName } from "@vf/runtime";

// Render fleet output contract
import type { RenderResources } from "@vf/videos/infra/render.infrastructure";

export interface VideosInfraConfig {
  assetsBucket: string;
  eventBusName: string;
  eventBusArn: string;
}

// Provision the 4 layer Lambdas for videos with strict IAM boundaries and cross-service invoke grants
export function createVideosLayers(
  stage: Stage,
  accountId: string,
  videoTable: aws.dynamodb.Table,
  videoChatTable: aws.dynamodb.Table,
  config: VideosInfraConfig,
  renderResources: RenderResources,
  alertsTopicArn?: Output<string> | string,
) {
  const region = aws.getRegionOutput().region;
  const openRouterKeyFnArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "account", "openrouterkey")),
  );
  const driveTokenFnArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "account", "drivetoken")),
  );
  const aiInternalArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "ai", "internal")),
  );
  const stylesInternalArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "styles", "internal")),
  );
  const channelsInternalArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "channels", "internal")),
  );
  const pitchesInternalArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "pitches", "internal")),
  );

  const renderJobTableArn =
    renderResources.jobTableArn ??
    $util
      .all([region, renderResources.jobTableName])
      .apply(([r, name]) => buildDynamoTableArn(r, accountId, name));

  const capParamArn = region.apply((r) =>
    buildSsmParameterArn(r, accountId, `/vf/${stage}/limits/video-max-usd*`),
  );

  const scriptApprovalArn = region.apply((r) =>
    buildSsmParameterArn(r, accountId, `/vf/${stage}/videos/script-approval`),
  );

  // Pure domain rules: zero IAM permissions beyond CloudWatch logs
  const domainFn = new sst.aws.Function("VideosDomain", {
    handler: "domain/domain.handler.handler",
    timeout: "10 seconds",
    memory: "256 MB",
  });

  // Infrastructure adapter: own tables and bucket, render job/queue, cross-service invokes, SFN, EventBridge
  const infraFn = new sst.aws.Function("VideosInfrastructure", {
    handler: "infrastructure/index.handler",
    timeout: "540 seconds",
    memory: "1024 MB",
    environment: {
      VIDEO_TABLE_NAME: videoTable.name,
      VIDEO_CHAT_TABLE_NAME: videoChatTable.name,
      ASSETS_BUCKET: config.assetsBucket,
      EVENT_BUS_NAME: config.eventBusName,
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
        actions: ["lambda:InvokeFunction"],
        resources: [openRouterKeyFnArn, driveTokenFnArn, aiInternalArn, stylesInternalArn, channelsInternalArn, pitchesInternalArn],
      },
      {
        actions: ["s3:GetObject", "s3:PutObject"],
        resources: [
          `arn:aws:s3:::${config.assetsBucket}/work/*`,
          `arn:aws:s3:::${config.assetsBucket}/videos/*`,
        ],
      },
      {
        // Without ListBucket a missing key answers 403 instead of 404
        actions: ["s3:ListBucket"],
        resources: [`arn:aws:s3:::${config.assetsBucket}`],
        conditions: [{ test: "StringLike", variable: "s3:prefix", values: ["work/*", "videos/*"] }],
      },
      {
        actions: ["ssm:GetParameter"],
        resources: [capParamArn, scriptApprovalArn],
      },
      {
        actions: ["states:StartExecution"],
        resources: [renderResources.stateMachineArn],
      },
      {
        actions: ["events:PutEvents"],
        resources: [config.eventBusArn],
        conditions: [{ test: "StringEquals", variable: "events:source", values: ["vf.videos"] }],
      },
    ],
  });

  // Application orchestration: invokes only its own infrastructure and domain Lambdas
  const appFn = new sst.aws.Function("VideosApplication", {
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
  const apiFn = new sst.aws.Function("VideosApi", {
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
    new aws.cloudwatch.MetricAlarm(`Videos${label}ErrorsAlarm`, {
      name: `vf-${stage}-videos-${slug}-errors`,
      comparisonOperator: "GreaterThanThreshold",
      evaluationPeriods: 1,
      metricName: "Errors",
      namespace: "AWS/Lambda",
      period: 60,
      statistic: "Sum",
      threshold: 0,
      treatMissingData: "notBreaching",
      dimensions: { FunctionName: fn.name },
      alarmDescription: `Videos ${label} Lambda errors > 0`,
      ...alarmActions,
    });
    new aws.cloudwatch.MetricAlarm(`Videos${label}ThrottlesAlarm`, {
      name: `vf-${stage}-videos-${slug}-throttles`,
      comparisonOperator: "GreaterThanThreshold",
      evaluationPeriods: 1,
      metricName: "Throttles",
      namespace: "AWS/Lambda",
      period: 60,
      statistic: "Sum",
      threshold: 0,
      treatMissingData: "notBreaching",
      dimensions: { FunctionName: fn.name },
      alarmDescription: `Videos ${label} Lambda throttles > 0`,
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
  return new aws.cloudwatch.MetricAlarm(`Videos${label}ErrorsAlarm`, {
    name: `vf-${stage}-videos-${slug}-errors`,
    comparisonOperator: "GreaterThanThreshold",
    evaluationPeriods: 1,
    metricName: "Errors",
    namespace: "AWS/Lambda",
    period: 300,
    statistic: "Sum",
    threshold: 0,
    treatMissingData: "notBreaching",
    dimensions: { FunctionName: fn.name },
    alarmDescription: `Videos ${label} Lambda errors > 0`,
    ...(alertsTopicArn ? { alarmActions: [alertsTopicArn] } : {}),
  });
}
