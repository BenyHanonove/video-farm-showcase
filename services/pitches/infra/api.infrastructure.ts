// External Pulumi AWS provider and output combinator
import * as aws from "@pulumi/aws";
import { all } from "@pulumi/pulumi";

// Shared stage type and the route builder of the shared HTTP API
import type { Stage } from "@vf/shared";
import { attachServiceRoutes } from "@vf/runtime/infra/index";

// All JWT-protected routes for the pitches service
const PROTECTED_ROUTES = [
  "POST /channels/{channelId}/pitches/generate",
  "POST /channels/{channelId}/pitches",
  "GET /pitches",
  "GET /pitches/{id}",
  "PATCH /pitches/{id}",
  "DELETE /pitches/{id}",
  "POST /pitches/{id}/thumbnail",
  "GET /pitches/{id}/chat",
  "POST /pitches/{id}/chat",
  "POST /pitches/{id}/chat/{messageId}/apply",
  "POST /pitches/{id}/chat/{messageId}/undo",
  "POST /pitches/{id}/comment",
  "POST /pitches/{id}/approve",
  "POST /pitches/{id}/reject",
  "POST /pitches/batch",
] as const;

// Identifiers of the shared API that core publishes to SSM
export interface SharedApiIds {
  apiId: string;
  authorizerId: string;
  executionArn: string;
}

// Attach the pitches routes to the shared HTTP API
export function createPitchesApi(stage: Stage, apiFn: sst.aws.Function, shared: SharedApiIds): void {
  attachServiceRoutes({
    service: "pitches",
    stage,
    ...shared,
    apiFn: { arn: apiFn.arn, name: apiFn.name },
    protectedRoutes: PROTECTED_ROUTES,
    publicRoutes: ["GET /pitches/health"],
  });
}

// Route the service's own job events to the API Lambda, with a dead-letter queue for deliveries and executions
export function createPitchesJobs(stage: Stage, apiFn: sst.aws.Function, eventBusName: string) {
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
}
