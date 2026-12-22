// External Pulumi AWS provider and core types
import * as aws from "@pulumi/aws";
import type { Output } from "@pulumi/pulumi";

// Shared stage type and SSM ARN builder
import { buildSsmParameterArn, type Stage } from "@vf/shared";

// Provision the 4 layer Lambdas for insights with strict IAM boundaries
export function createInsightsLayers(
  stage: Stage,
  tables: {
    youtubeLinkTable: aws.dynamodb.Table;
    oauthStateTable: aws.dynamodb.Table;
    channelMetricTable: aws.dynamodb.Table;
    videoMetricTable: aws.dynamodb.Table;
  },
  upstream: {
    channelTableName: string;
    channelTableArn: string;
    eventBusName: string;
    eventBusArn: string;
  },
  alertsTopicArn?: Output<string> | string,
) {
  const region = aws.getRegionOutput().region;
  const accountId = aws.getCallerIdentityOutput().accountId;
  const googleClientIdParamArn = $util
    .all([region, accountId])
    .apply(([r, a]) => buildSsmParameterArn(r, a, `/vf/${stage}/google/oauth-client-id`));

  // Dev runs YouTube in fixture mode but linking still reads a client id; live is set by the owner
  if (stage === "dev") {
    new aws.ssm.Parameter(
      "SsmDevGoogleOauthClientId",
      { name: "/vf/dev/google/oauth-client-id", type: "String", value: "dev-fixture-client-id" },
      { ignoreChanges: ["value"] },
    );
  }

  // Pure domain rules: zero IAM permissions beyond CloudWatch logs
  const domainFn = new sst.aws.Function("InsightsDomain", {
    handler: "domain/domain.handler.handler",
    timeout: "10 seconds",
    memory: "256 MB",
  });

  // Infrastructure adapter: owned tables RW, upstream Channel RO, SSM Google OAuth client id, EventBridge publish
  const infraFn = new sst.aws.Function("InsightsInfrastructure", {
    handler: "infrastructure/index.handler",
    timeout: "120 seconds",
    memory: "1024 MB",
    environment: {
      YOUTUBE_LINK_TABLE_NAME: tables.youtubeLinkTable.name,
      OAUTH_STATE_TABLE_NAME: tables.oauthStateTable.name,
      CHANNEL_METRIC_TABLE_NAME: tables.channelMetricTable.name,
      VIDEO_METRIC_TABLE_NAME: tables.videoMetricTable.name,
      CHANNEL_TABLE_NAME: upstream.channelTableName,
      EVENT_BUS_NAME: upstream.eventBusName,
      STAGE: stage,
      YOUTUBE_FIXTURE: stage === "dev" ? "1" : "0",
    },
    permissions: [
      {
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"],
        resources: [
          tables.youtubeLinkTable.arn,
          tables.oauthStateTable.arn,
          tables.channelMetricTable.arn,
          tables.videoMetricTable.arn,
          $interpolate`${tables.videoMetricTable.arn}/index/*`,
        ],
      },
      {
        actions: ["dynamodb:GetItem", "dynamodb:Query"],
        resources: [upstream.channelTableArn],
      },
      {
        actions: ["ssm:GetParameter"],
        resources: [googleClientIdParamArn],
      },
    ],
  });

  // Restrict EventBridge PutEvents to this service's source string only
  new aws.iam.RolePolicy("InsightsPutEventsSourcePolicy", {
    role: infraFn.nodes.role.name,
    policy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Action: ["events:PutEvents"],
          Resource: upstream.eventBusArn,
          Condition: {
            StringEquals: { "events:source": "vf.insights" },
          },
        },
      ],
    }),
  });

  // Application orchestration: invokes only its own infrastructure and domain Lambdas
  const appFn = new sst.aws.Function("InsightsApplication", {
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
  const apiFn = new sst.aws.Function("InsightsApi", {
    handler: "api/index.handler",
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
    new aws.cloudwatch.MetricAlarm(`Insights${label}ErrorsAlarm`, {
      name: `vf-${stage}-insights-${slug}-errors`,
      comparisonOperator: "GreaterThanThreshold",
      evaluationPeriods: 1,
      metricName: "Errors",
      namespace: "AWS/Lambda",
      period: 60,
      statistic: "Sum",
      threshold: 0,
      treatMissingData: "notBreaching",
      dimensions: { FunctionName: fn.name },
      alarmDescription: `Insights ${label} Lambda errors > 0`,
      ...alarmActions,
    });
    new aws.cloudwatch.MetricAlarm(`Insights${label}ThrottlesAlarm`, {
      name: `vf-${stage}-insights-${slug}-throttles`,
      comparisonOperator: "GreaterThanThreshold",
      evaluationPeriods: 1,
      metricName: "Throttles",
      namespace: "AWS/Lambda",
      period: 60,
      statistic: "Sum",
      threshold: 0,
      treatMissingData: "notBreaching",
      dimensions: { FunctionName: fn.name },
      alarmDescription: `Insights ${label} Lambda throttles > 0`,
      ...alarmActions,
    });
  }

  return { domainFn, infraFn, appFn, apiFn };
}
