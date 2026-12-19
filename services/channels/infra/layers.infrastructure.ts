// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision the 4 layer Lambdas with strict nested timeouts and least-privilege IAM
export function createChannelsLayers(
  stage: Stage,
  accountId: string,
  channelTable: aws.dynamodb.Table,
  modelSettingTable: aws.dynamodb.Table,
  eventBusName: string,
  eventBusArn: string,
) {
  // Pure domain rules: zero IAM permissions beyond CloudWatch logs
  const domainFn = new sst.aws.Function("ChannelsDomain", {
    handler: "domain/main.handler",
    timeout: "10 seconds",
    memory: "256 MB",
  });

  // Infrastructure adapter: owned tables, SSM defaults read, and EventBridge publish
  const infraFn = new sst.aws.Function("ChannelsInfrastructure", {
    handler: "infrastructure/main.handler",
    timeout: "120 seconds",
    memory: "1024 MB",
    environment: {
      CHANNEL_TABLE_NAME: channelTable.name,
      MODEL_TABLE_NAME: modelSettingTable.name,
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
        resources: [channelTable.arn, modelSettingTable.arn],
      },
      {
        actions: ["ssm:GetParameter"],
        resources: [`arn:aws:ssm:eu-west-1:${accountId}:parameter/vf/${stage}/defaults/*`],
      },
      {
        actions: ["events:PutEvents"],
        resources: [eventBusArn],
      },
    ],
  });

  // Application orchestration: invokes only its own infrastructure and domain Lambdas
  const appFn = new sst.aws.Function("ChannelsApplication", {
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
  const apiFn = new sst.aws.Function("ChannelsApi", {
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
