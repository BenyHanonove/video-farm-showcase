// External Pulumi AWS provider
import * as aws from "@pulumi/aws";
import type { Output } from "@pulumi/pulumi";

// Shared stage type, ARN builders and cross-service function naming
import { buildLambdaFunctionArn, buildSsmParameterArn, type Stage } from "@vf/shared";
import { serviceFunctionName } from "@vf/runtime";

export interface VideosInfraConfig {
  assetsBucket: string;
  eventBusName: string;
  eventBusArn: string;
  stateMachineArn: Output<string> | string;
}

// Provision the 4 layer Lambdas plus internal render endpoint for videos with strict IAM boundaries
export function createVideosLayers(
  stage: Stage,
  accountId: string,
  videoTable: aws.dynamodb.Table,
  videoChatTable: aws.dynamodb.Table,
  config: VideosInfraConfig,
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

  // Infrastructure adapter: own tables and bucket, cross-service invokes, SFN, EventBridge
  const infraFn = new sst.aws.Function("VideosInfrastructure", {
    handler: "infrastructure/index.handler",
    timeout: "540 seconds",
    memory: "1024 MB",
    environment: {
      VIDEO_TABLE_NAME: videoTable.name,
      VIDEO_CHAT_TABLE_NAME: videoChatTable.name,
      ASSETS_BUCKET: config.assetsBucket,
      EVENT_BUS_NAME: config.eventBusName,
      BUILD_STATE_MACHINE_ARN: config.stateMachineArn,
      STAGE: stage,
    },
    permissions: [
      {
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query", "dynamodb:Scan"],
        resources: [videoTable.arn, $util.interpolate`${videoTable.arn}/index/*`],
      },
      {
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"],
        resources: [videoChatTable.arn],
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
        resources: [config.stateMachineArn],
      },
      {
        actions: ["events:PutEvents"],
        resources: [config.eventBusArn],
        conditions: [{ test: "StringEquals", variable: "events:source", values: ["vf.videos"] }],
      },
    ],
  });

  // Internal endpoint invoked only by the render worker machine (presigned GET/PUT URLs)
  const renderFn = new sst.aws.Function("VideosRender", {
    handler: "internal/render.handler.handler",
    timeout: "30 seconds",
    memory: "256 MB",
    environment: {
      VIDEO_TABLE_NAME: videoTable.name,
      ASSETS_BUCKET: config.assetsBucket,
    },
    permissions: [
      {
        actions: ["dynamodb:GetItem"],
        resources: [videoTable.arn],
      },
      {
        actions: ["s3:GetObject"],
        resources: [`arn:aws:s3:::${config.assetsBucket}/work/*`],
      },
      {
        actions: ["s3:PutObject"],
        resources: [`arn:aws:s3:::${config.assetsBucket}/videos/*`],
      },
      {
        actions: ["s3:ListBucket"],
        resources: [`arn:aws:s3:::${config.assetsBucket}`],
        conditions: [{ test: "StringLike", variable: "s3:prefix", values: ["work/*"] }],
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
    ["Render", renderFn],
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

  return { domainFn, infraFn, renderFn, appFn, apiFn };
}

// Errors > 0 alarm for an ops Lambda (reconciler)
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
