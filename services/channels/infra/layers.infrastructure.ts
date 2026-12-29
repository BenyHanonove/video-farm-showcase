// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type, ARN builder and the names of other services' functions
import { buildLambdaFunctionArn, type Stage } from "@vf/shared";
import { serviceFunctionName } from "@vf/runtime";

// Provision the 4 layer Lambdas with strict nested timeouts and least-privilege IAM
export function createChannelsLayers(
  stage: Stage,
  accountId: string,
  channelTable: aws.dynamodb.Table,
  eventBusName: string,
  eventBusArn: string,
) {
  const region = aws.getRegionOutput().region;
  const openRouterKeyFnArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "account", "openrouterkey")),
  );
  const aiInternalArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "ai", "internal")),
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

  // Infrastructure adapter: own table, paid bible calls, event publish, and reads from account, ai and styles
  const infraFn = new sst.aws.Function("ChannelsInfrastructure", {
    handler: "infrastructure/index.handler",
    timeout: "540 seconds",
    memory: "1024 MB",
    environment: {
      CHANNELS_CHANNEL_TABLE_NAME: channelTable.name,
      EVENT_BUS_NAME: eventBusName,
      STAGE: stage,
    },
    permissions: [
      // Renaming moves the channel name guard item, which deletes the old one
      {
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"],
        resources: [channelTable.arn],
      },
      { actions: ["lambda:InvokeFunction"], resources: [openRouterKeyFnArn, aiInternalArn, stylesInternalArn] },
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

  return { domainFn, infraFn, appFn, apiFn };
}

// CloudWatch Errors and Throttles alarms per function
export function createChannelsAlarms(stage: Stage, functions: Record<string, sst.aws.Function>, alertsTopicArn: string) {
  for (const [label, fn] of Object.entries(functions)) {
    for (const metric of ["Errors", "Throttles"]) {
      new aws.cloudwatch.MetricAlarm(`Channels${label}${metric}Alarm`, {
        name: `vf-${stage}-channels-${label.toLowerCase()}-${metric.toLowerCase()}`,
        comparisonOperator: "GreaterThanThreshold",
        evaluationPeriods: 1,
        metricName: metric,
        namespace: "AWS/Lambda",
        period: 60,
        statistic: "Sum",
        threshold: 0,
        treatMissingData: "notBreaching",
        dimensions: { FunctionName: fn.name },
        alarmDescription: `Channels ${label} Lambda ${metric.toLowerCase()} > 0`,
        alarmActions: [alertsTopicArn],
      });
    }
  }
}
