// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Tables of the service
import type { PitchesTableResources } from "@vf/pitches/infra/tables.infrastructure";

// Shared stage type, ARN builder and the names of other services' functions
import { buildLambdaFunctionArn, type Stage } from "@vf/shared";
import { serviceFunctionName } from "@vf/runtime";

// Provision the 4 layer Lambdas with strict nested timeouts and least-privilege IAM
export function createPitchesLayers(
  stage: Stage,
  accountId: string,
  tables: PitchesTableResources,
  bucket: aws.s3.BucketV2,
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
  const channelsInternalArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "channels", "internal")),
  );

  // Pure domain rules: zero IAM permissions beyond CloudWatch logs
  const domainFn = new sst.aws.Function("PitchesDomain", {
    handler: "domain/domain.handler.handler",
    timeout: "10 seconds",
    memory: "256 MB",
  });

  // Infrastructure adapter: own tables and bucket, paid AI calls, event publish, and reads from account, ai, styles and channels
  const infraFn = new sst.aws.Function("PitchesInfrastructure", {
    handler: "infrastructure/index.handler",
    timeout: "540 seconds",
    memory: "1024 MB",
    environment: {
      PITCHES_PITCH_TABLE_NAME: tables.pitch.name,
      PITCHES_CHAT_TABLE_NAME: tables.chat.name,
      ASSETS_BUCKET: bucket.bucket,
      EVENT_BUS_NAME: eventBusName,
      STAGE: stage,
    },
    permissions: [
      {
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"],
        resources: [tables.pitch.arn, $interpolate`${tables.pitch.arn}/index/*`],
      },
      {
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"],
        resources: [tables.chat.arn],
      },
      { actions: ["s3:PutObject", "s3:GetObject"], resources: [$interpolate`${bucket.arn}/pitches/*`] },
      { actions: ["lambda:InvokeFunction"], resources: [openRouterKeyFnArn, aiInternalArn, stylesInternalArn, channelsInternalArn] },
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
          Resource: eventBusArn,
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

  return { domainFn, infraFn, appFn, apiFn };
}

// CloudWatch Errors and Throttles alarms per function
export function createPitchesAlarms(stage: Stage, functions: Record<string, sst.aws.Function>, alertsTopicArn: string) {
  for (const [label, fn] of Object.entries(functions)) {
    for (const metric of ["Errors", "Throttles"]) {
      new aws.cloudwatch.MetricAlarm(`Pitches${label}${metric}Alarm`, {
        name: `vf-${stage}-pitches-${label.toLowerCase()}-${metric.toLowerCase()}`,
        comparisonOperator: "GreaterThanThreshold",
        evaluationPeriods: 1,
        metricName: metric,
        namespace: "AWS/Lambda",
        period: 60,
        statistic: "Sum",
        threshold: 0,
        treatMissingData: "notBreaching",
        dimensions: { FunctionName: fn.name },
        alarmDescription: `Pitches ${label} Lambda ${metric.toLowerCase()} > 0`,
        alarmActions: [alertsTopicArn],
      });
    }
  }
}
