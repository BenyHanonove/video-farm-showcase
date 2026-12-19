// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

export interface ProductionUpstreamConfig {
  accountId: string;
  channelTableName: string;
  channelTableArn: string;
  modelTableName: string;
  modelTableArn: string;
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
  upstream: ProductionUpstreamConfig,
  alertsTopicArn?: aws.Output<string> | string,
) {
  const stateMachineArn = `arn:aws:states:eu-west-1:${upstream.accountId}:stateMachine:${
    stage === "live" ? "vf-build-video" : "vf-dev-build-video"
  }`;

  // Pure domain rules: zero IAM permissions beyond CloudWatch logs
  const domainFn = new sst.aws.Function("ProductionDomain", {
    handler: "domain/main.handler",
    timeout: "10 seconds",
    memory: "256 MB",
  });

  // Infrastructure adapter: Video RW, upstream Channel/ModelSetting/Pitch RO, S3 videos/*, SSM defaults, SFN, EventBridge
  const infraFn = new sst.aws.Function("ProductionInfrastructure", {
    handler: "infrastructure/main.handler",
    timeout: "300 seconds",
    memory: "1024 MB",
    environment: {
      VIDEO_TABLE_NAME: videoTable.name,
      CHANNEL_TABLE_NAME: upstream.channelTableName,
      MODEL_TABLE_NAME: upstream.modelTableName,
      PITCH_TABLE_NAME: upstream.pitchTableName,
      ASSETS_BUCKET: upstream.assetsBucket,
      EVENT_BUS_NAME: upstream.eventBusName,
      BUILD_STATE_MACHINE_ARN: stateMachineArn,
      RENDER_JOB_TABLE_NAME: stage === "live" ? "VF-RenderJob" : "VF-Dev-RenderJob",
      RENDER_QUEUE_URL: `https://sqs.eu-west-1.amazonaws.com/${upstream.accountId}/${stage === "live" ? "vf-live-render" : "vf-dev-render"}`,
      STAGE: stage,
    },
    permissions: [
      {
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query", "dynamodb:Scan"],
        resources: [
          videoTable.arn,
          `arn:aws:dynamodb:eu-west-1:${upstream.accountId}:table/${stage === "live" ? "VF-RenderJob" : "VF-Dev-RenderJob"}`,
        ],
      },
      {
        actions: ["sqs:SendMessage", "sqs:GetQueueAttributes"],
        resources: [`arn:aws:sqs:eu-west-1:${upstream.accountId}:${stage === "live" ? "vf-live-render" : "vf-dev-render"}`],
      },
      {
        actions: ["dynamodb:GetItem", "dynamodb:Query"],
        resources: [upstream.channelTableArn, upstream.modelTableArn, upstream.pitchTableArn],
      },
      {
        actions: ["s3:GetObject", "s3:PutObject"],
        resources: [`arn:aws:s3:::${upstream.assetsBucket}/videos/*`],
      },
      {
        actions: ["ssm:GetParameter"],
        resources: [`arn:aws:ssm:eu-west-1:${upstream.accountId}:parameter/vf/${stage}/defaults/*`],
      },
      {
        actions: ["states:StartExecution"],
        resources: [stateMachineArn],
      },
      {
        actions: ["events:PutEvents"],
        resources: [upstream.eventBusArn],
      },
    ],
  });

  // Application orchestration: invokes only its own infrastructure and domain Lambdas
  const appFn = new sst.aws.Function("ProductionApplication", {
    handler: "application/main.handler",
    timeout: "330 seconds",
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
    handler: "api/main.handler",
    timeout: "360 seconds",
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
