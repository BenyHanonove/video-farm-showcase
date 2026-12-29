// External Pulumi AWS provider and output combinator
import * as aws from "@pulumi/aws";
import { all } from "@pulumi/pulumi";

// Shared stage type and the route builder of the shared HTTP API
import type { Stage } from "@vf/shared";
import { attachServiceRoutes } from "@vf/runtime/infra/index";

// All JWT-protected routes for the channels service
const PROTECTED_ROUTES = [
  "POST /channels",
  "GET /channels",
  "GET /channels/{id}",
  "PATCH /channels/{id}",
  "POST /channels/{id}/pause",
  "POST /channels/{id}/resume",
  "POST /channels/{id}/archive",
  "POST /channels/{id}/unarchive",
  "POST /channels/{id}/bible/generate",
  "POST /channels/{id}/bible/comment",
  "PUT /channels/{id}/bible",
  "POST /channels/{id}/bible/approve",
] as const;

// Identifiers of the shared API that core publishes to SSM
export interface SharedApiIds {
  apiId: string;
  authorizerId: string;
  executionArn: string;
}

// Attach the channels routes to the shared HTTP API
export function createChannelsApi(stage: Stage, apiFn: sst.aws.Function, shared: SharedApiIds): void {
  attachServiceRoutes({
    service: "channels",
    stage,
    ...shared,
    apiFn: { arn: apiFn.arn, name: apiFn.name },
    protectedRoutes: PROTECTED_ROUTES,
    publicRoutes: ["GET /channels/health"],
  });
}

// Route the service's own job events to the API Lambda, with a dead-letter queue for deliveries and executions
export function createChannelsJobs(stage: Stage, apiFn: sst.aws.Function, eventBusName: string) {
  // SQS dead-letter queue (14-day retention) for failed async job deliveries and executions
  const jobsDlq = new aws.sqs.Queue("ChannelsJobsDlq", {
    name: `vf-${stage}-channels-jobs-dlq`,
    messageRetentionSeconds: 1_209_600,
  });

  const rule = new aws.cloudwatch.EventRule("ChannelsJobRule", {
    name: stage === "live" ? "vf-channels-jobs" : "vf-dev-channels-jobs",
    eventBusName,
    eventPattern: JSON.stringify({
      source: ["vf.channels"],
      "detail-type": ["channels.job.requested"],
    }),
  });

  new aws.sqs.QueuePolicy("ChannelsJobsDlqPolicy", {
    queueUrl: jobsDlq.url,
    policy: all([jobsDlq.arn, rule.arn]).apply(([queueArn, ruleArn]) =>
      JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Principal: { Service: "events.amazonaws.com" },
            Action: "sqs:SendMessage",
            Resource: queueArn,
            Condition: { ArnEquals: { "aws:SourceArn": ruleArn } },
          },
        ],
      }),
    ),
  });

  new aws.cloudwatch.EventTarget("ChannelsJobTarget", {
    rule: rule.name,
    eventBusName,
    arn: apiFn.arn,
    deadLetterConfig: { arn: jobsDlq.arn },
    retryPolicy: {
      maximumRetryAttempts: 2,
      maximumEventAgeInSeconds: 3600,
    },
  });

  new aws.lambda.Permission("AllowEventBridgeInvokeChannelsApi", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "events.amazonaws.com",
    sourceArn: rule.arn,
  });

  // Grant API Lambda role permission to deliver failed async invocations to the DLQ
  new aws.iam.RolePolicy("ChannelsApiDlqSendPolicy", {
    role: apiFn.nodes.role.name,
    policy: jobsDlq.arn.apply((queueArn) =>
      JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Action: ["sqs:SendMessage"],
            Resource: queueArn,
          },
        ],
      }),
    ),
  });

  new aws.lambda.FunctionEventInvokeConfig("ChannelsApiEventInvokeConfig", {
    functionName: apiFn.name,
    maximumRetryAttempts: 1,
    destinationConfig: {
      onFailure: {
        destination: jobsDlq.arn,
      },
    },
  });
}
