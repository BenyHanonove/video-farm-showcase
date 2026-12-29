// External Pulumi AWS provider and core types
import * as aws from "@pulumi/aws";
import type { Output } from "@pulumi/pulumi";

// Shared stage type and ARN builders
import { buildLambdaFunctionArn, buildSsmParameterArn, type Stage } from "@vf/shared";

// Runtime helper for cross-service Lambda function names
import { serviceFunctionName } from "@vf/runtime";

// Provision the 4 layer Lambdas for youtube with strict IAM boundaries and zero upstream tables
export function createYoutubeLayers(
  stage: Stage,
  accountId: string,
  tables: {
    youtubeLinkTable: aws.dynamodb.Table;
    oauthStateTable: aws.dynamodb.Table;
    channelMetricTable: aws.dynamodb.Table;
    videoMetricTable: aws.dynamodb.Table;
  },
  upstream: {
    eventBusName: string;
    eventBusArn: string;
    sharedApiUrl: string;
  },
  alertsTopicArn?: Output<string> | string,
) {
  const region = aws.getRegionOutput().region;
  const googleClientIdParamArn = region.apply((r) =>
    buildSsmParameterArn(r, accountId, `/vf/${stage}/google/oauth-client-id`),
  );
  const channelsInternalArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "channels", "internal")),
  );

  // Dev runs YouTube in fixture mode but linking still reads a client id; live is set by the owner
  if (stage === "dev") {
    new aws.ssm.Parameter(
      "SsmDevGoogleOauthClientId",
      { name: "/vf/dev/google/oauth-client-id", type: "String", value: "dev-fixture-client-id" },
      { ignoreChanges: ["value"] },
    );
  }

  // Pure domain rules: zero IAM permissions beyond CloudWatch logs
  const domainFn = new sst.aws.Function("YoutubeDomain", {
    handler: "domain/domain.handler.handler",
    timeout: "10 seconds",
    memory: "256 MB",
  });

  // Infrastructure adapter: owned tables RW, SSM Google OAuth client id, channels-internal invoke, EventBridge publish
  const infraFn = new sst.aws.Function("YoutubeInfrastructure", {
    handler: "infrastructure/index.handler",
    timeout: "120 seconds",
    memory: "1024 MB",
    environment: {
      YOUTUBE_LINK_TABLE_NAME: tables.youtubeLinkTable.name,
      OAUTH_STATE_TABLE_NAME: tables.oauthStateTable.name,
      CHANNEL_METRIC_TABLE_NAME: tables.channelMetricTable.name,
      VIDEO_METRIC_TABLE_NAME: tables.videoMetricTable.name,
      EVENT_BUS_NAME: upstream.eventBusName,
      STAGE: stage,
      YOUTUBE_FIXTURE: stage === "dev" ? "1" : "0",
    },
    permissions: [
      {
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"],
        resources: [
          tables.youtubeLinkTable.arn,
          $interpolate`${tables.youtubeLinkTable.arn}/index/*`,
          tables.oauthStateTable.arn,
          tables.channelMetricTable.arn,
          tables.videoMetricTable.arn,
          $interpolate`${tables.videoMetricTable.arn}/index/*`,
        ],
      },
      {
        actions: ["ssm:GetParameter"],
        resources: [googleClientIdParamArn],
      },
      {
        actions: ["lambda:InvokeFunction"],
        resources: [channelsInternalArn],
      },
    ],
  });

  // Restrict EventBridge PutEvents to this service's source string only
  new aws.iam.RolePolicy("YoutubePutEventsSourcePolicy", {
    role: infraFn.nodes.role.name,
    policy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Action: ["events:PutEvents"],
          Resource: upstream.eventBusArn,
          Condition: {
            StringEquals: { "events:source": "vf.youtube" },
          },
        },
      ],
    }),
  });

  // Application orchestration: invokes only its own infrastructure and domain Lambdas
  const appFn = new sst.aws.Function("YoutubeApplication", {
    handler: "application/index.handler",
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
  const apiFn = new sst.aws.Function("YoutubeApi", {
    handler: "api/index.handler",
    timeout: "360 seconds",
    memory: "256 MB",
    environment: {
      APPLICATION_ARN: appFn.arn,
      API_URL: upstream.sharedApiUrl,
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
    new aws.cloudwatch.MetricAlarm(`Youtube${label}ErrorsAlarm`, {
      name: `vf-${stage}-youtube-${slug}-errors`,
      comparisonOperator: "GreaterThanThreshold",
      evaluationPeriods: 1,
      metricName: "Errors",
      namespace: "AWS/Lambda",
      period: 60,
      statistic: "Sum",
      threshold: 0,
      treatMissingData: "notBreaching",
      dimensions: { FunctionName: fn.name },
      alarmDescription: `Youtube ${label} Lambda errors > 0`,
      ...alarmActions,
    });
    new aws.cloudwatch.MetricAlarm(`Youtube${label}ThrottlesAlarm`, {
      name: `vf-${stage}-youtube-${slug}-throttles`,
      comparisonOperator: "GreaterThanThreshold",
      evaluationPeriods: 1,
      metricName: "Throttles",
      namespace: "AWS/Lambda",
      period: 60,
      statistic: "Sum",
      threshold: 0,
      treatMissingData: "notBreaching",
      dimensions: { FunctionName: fn.name },
      alarmDescription: `Youtube ${label} Lambda throttles > 0`,
      ...alarmActions,
    });
  }

  return { domainFn, infraFn, appFn, apiFn };
}
