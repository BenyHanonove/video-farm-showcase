// External Pulumi AWS provider and output combinators
import * as aws from "@pulumi/aws";
import { all } from "@pulumi/pulumi";

// Shared stage type and HTTP API builder
import type { Stage } from "@vf/shared";
import { createServiceHttpApi } from "@vf/runtime/infra/index";

const PROTECTED_ROUTES = [
  "POST /channels/{channelId}/pitches/generate",
  "GET /pitches",
  "GET /pitches/{id}",
  "POST /pitches/{id}/comment",
  "POST /pitches/{id}/approve",
  "POST /pitches/{id}/reject",
  "POST /pitches/batch",
] as const;

// Provision HTTP API v2, EventBridge job rule with DLQ/retry, Lambda failure destination, and SSM api-url
export function createPitchesApi(
  stage: Stage,
  apiFn: sst.aws.Function,
  userPoolId: string,
  clientId: string,
  eventBusName: string,
) {
  const { api } = createServiceHttpApi({
    service: "pitches",
    resourcePrefix: "Pitches",
    stage,
    apiFn,
    userPoolId,
    clientId,
    protectedRoutes: PROTECTED_ROUTES,
  });

  // SQS dead-letter queue (14-day retention) for failed async job deliveries and executions
  const jobsDlq = new aws.sqs.Queue("PitchesJobsDlq", {
    name: `vf-${stage}-pitches-jobs-dlq`,
    messageRetentionSeconds: 1_209_600,
  });

  const rule = new aws.cloudwatch.EventRule("PitchesJobRule", {
    name: stage === "live" ? "vf-pitches-jobs" : "vf-dev-pitches-jobs",
    eventBusName,
    eventPattern: JSON.stringify({
      source: ["vf.pitches"],
      "detail-type": ["pitches.job.requested"],
    }),
  });

  new aws.sqs.QueuePolicy("PitchesJobsDlqPolicy", {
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

  new aws.cloudwatch.EventTarget("PitchesJobTarget", {
    rule: rule.name,
    eventBusName,
    arn: apiFn.arn,
    deadLetterConfig: { arn: jobsDlq.arn },
    retryPolicy: {
      maximumRetryAttempts: 2,
      maximumEventAgeInSeconds: 3600,
    },
  });

  new aws.lambda.Permission("AllowEventBridgeInvokePitchesApi", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "events.amazonaws.com",
    sourceArn: rule.arn,
  });

  // Grant API Lambda role permission to deliver failed async invocations to the DLQ
  new aws.iam.RolePolicy("PitchesApiDlqSendPolicy", {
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

  new aws.lambda.FunctionEventInvokeConfig("PitchesApiEventInvokeConfig", {
    functionName: apiFn.name,
    maximumRetryAttempts: 1,
    destinationConfig: {
      onFailure: {
        destination: jobsDlq.arn,
      },
    },
  });

  return { api, jobsDlq };
}
