// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

export interface PitchesUpstreamConfig {
  accountId: string;
  channelTableName: string;
  channelTableArn: string;
  modelTableName: string;
  modelTableArn: string;
  assetsBucket: string;
  eventBusName: string;
  eventBusArn: string;
}

// Provision the 4 layer Lambdas for pitches with strict IAM boundaries
export function createPitchesLayers(
  stage: Stage,
  pitchTable: aws.dynamodb.Table,
  upstream: PitchesUpstreamConfig,
) {
  // Pure domain rules: zero IAM permissions beyond CloudWatch logs
  const domainFn = new sst.aws.Function("PitchesDomain", {
    handler: "domain/main.handler",
    timeout: "10 seconds",
    memory: "256 MB",
  });

  // Infrastructure adapter: Pitch RW, upstream Channel/ModelSetting RO, S3 pitches/*, SSM defaults, EventBridge
  const infraFn = new sst.aws.Function("PitchesInfrastructure", {
    handler: "infrastructure/main.handler",
    timeout: "300 seconds",
    memory: "1024 MB",
    environment: {
      PITCH_TABLE_NAME: pitchTable.name,
      CHANNEL_TABLE_NAME: upstream.channelTableName,
      MODEL_TABLE_NAME: upstream.modelTableName,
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
        actions: ["dynamodb:GetItem", "dynamodb:Query"],
        resources: [upstream.channelTableArn, upstream.modelTableArn],
      },
      {
        actions: ["s3:PutObject", "s3:GetObject"],
        resources: [`arn:aws:s3:::${upstream.assetsBucket}/pitches/*`],
      },
      {
        actions: ["ssm:GetParameter"],
        resources: [`arn:aws:ssm:eu-west-1:${upstream.accountId}:parameter/vf/${stage}/defaults/*`],
      },
      {
        actions: ["events:PutEvents"],
        resources: [upstream.eventBusArn],
      },
    ],
  });

  // Application orchestration: invokes only its own infrastructure and domain Lambdas
  const appFn = new sst.aws.Function("PitchesApplication", {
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
  const apiFn = new sst.aws.Function("PitchesApi", {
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

  return { domainFn, infraFn, appFn, apiFn };
}
