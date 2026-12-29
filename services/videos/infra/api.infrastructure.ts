// External Pulumi AWS provider and output combinators
import * as aws from "@pulumi/aws";
import { all } from "@pulumi/pulumi";

// Shared stage type and shared API route attacher
import type { Stage } from "@vf/shared";
import { attachServiceRoutes } from "@vf/runtime/infra/index";

const PROTECTED_ROUTES = [
  "GET /videos",
  "GET /videos/{id}",
  "POST /videos/{id}/approve",
  "POST /videos/{id}/changes",
  "POST /videos/{id}/reject",
  "POST /videos/{id}/retry",
  "POST /videos/{id}/mark-published",
  "POST /videos/{id}/archive",
  "GET /videos/{id}/script",
  "PUT /videos/{id}/script",
  "POST /videos/{id}/script/approve",
  "POST /videos/{id}/script/rewrite",
  "POST /videos/{id}/rerender",
  "GET /videos/{id}/chat",
  "POST /videos/{id}/chat",
  "POST /videos/{id}/chat/{messageId}/apply",
  "POST /videos/{id}/chat/{messageId}/undo",
  "GET /costs",
  "GET /render/fleet",
] as const;

const PUBLIC_ROUTES = ["GET /videos/health"] as const;

export interface SharedApiConfig {
  apiId: string;
  authorizerId: string;
  executionArn: string;
}

// Attach videos routes to the shared HTTP API and wire pitch.approved and videos.job.requested rules with retry + DLQ
export function createVideosApi(
  stage: Stage,
  apiFn: sst.aws.Function,
  sharedApi: SharedApiConfig,
  eventBusName: string,
) {
  attachServiceRoutes({
    service: "videos",
    stage,
    apiId: sharedApi.apiId,
    authorizerId: sharedApi.authorizerId,
    executionArn: sharedApi.executionArn,
    apiFn,
    protectedRoutes: PROTECTED_ROUTES,
    publicRoutes: PUBLIC_ROUTES,
  });

  // SQS dead-letter queue (14-day retention) for events and async invocations that keep failing
  const eventsDlq = new aws.sqs.Queue("VideosEventsDlq", {
    name: `vf-${stage}-videos-events-dlq`,
    messageRetentionSeconds: 1_209_600,
  });

  const pitchRule = new aws.cloudwatch.EventRule("PitchApprovedRule", {
    name: stage === "live" ? "vf-videos-pitch-approved" : "vf-dev-videos-pitch-approved",
    eventBusName,
    eventPattern: JSON.stringify({ source: ["vf.pitches"], "detail-type": ["pitch.approved"] }),
  });
  const jobRule = new aws.cloudwatch.EventRule("VideosJobRule", {
    name: stage === "live" ? "vf-videos-jobs" : "vf-dev-videos-jobs",
    eventBusName,
    eventPattern: JSON.stringify({ source: ["vf.videos"], "detail-type": ["videos.job.requested"] }),
  });

  new aws.sqs.QueuePolicy("VideosEventsDlqPolicy", {
    queueUrl: eventsDlq.url,
    policy: all([eventsDlq.arn, pitchRule.arn, jobRule.arn]).apply(([queueArn, pitchArn, jobArn]) =>
      JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Principal: { Service: "events.amazonaws.com" },
            Action: "sqs:SendMessage",
            Resource: queueArn,
            Condition: { ArnEquals: { "aws:SourceArn": [pitchArn, jobArn] } },
          },
        ],
      }),
    ),
  });

  // Both rules retry for up to an hour, then park the event in the DLQ
  const targetConfig = {
    deadLetterConfig: { arn: eventsDlq.arn },
    retryPolicy: { maximumRetryAttempts: 2, maximumEventAgeInSeconds: 3600 },
  };
  new aws.cloudwatch.EventTarget("PitchApprovedTarget", { rule: pitchRule.name, eventBusName, arn: apiFn.arn, ...targetConfig });
  new aws.cloudwatch.EventTarget("VideosJobTarget", { rule: jobRule.name, eventBusName, arn: apiFn.arn, ...targetConfig });

  new aws.lambda.Permission("AllowEventBridgeInvokeVideosApi", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "events.amazonaws.com",
    sourceArn: pitchRule.arn,
  });
  new aws.lambda.Permission("AllowEventBridgeInvokeVideosApiJobs", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "events.amazonaws.com",
    sourceArn: jobRule.arn,
  });

  // Let the API Lambda role deliver failed async invocations to the DLQ
  new aws.iam.RolePolicy("VideosApiDlqSendPolicy", {
    role: apiFn.nodes.role.name,
    policy: eventsDlq.arn.apply((queueArn) =>
      JSON.stringify({
        Version: "2012-10-17",
        Statement: [{ Effect: "Allow", Action: ["sqs:SendMessage"], Resource: queueArn }],
      }),
    ),
  });

  new aws.lambda.FunctionEventInvokeConfig("VideosApiEventInvokeConfig", {
    functionName: apiFn.name,
    maximumRetryAttempts: 1,
    destinationConfig: { onFailure: { destination: eventsDlq.arn } },
  });

  return { eventsDlq };
}
