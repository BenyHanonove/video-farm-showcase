// External Pulumi AWS provider and output combinators
import * as aws from "@pulumi/aws";
import { all } from "@pulumi/pulumi";

// Shared stage type and HTTP API builder
import type { Stage } from "@vf/shared";
import { createServiceHttpApi } from "@vf/runtime/infra/index";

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

// Provision HTTP API v2, then the pitch.approved and production job rules with retry, DLQ and a failure destination
export function createProductionApi(
  stage: Stage,
  apiFn: sst.aws.Function,
  userPoolId: string,
  clientId: string,
  eventBusName: string,
) {
  const { api } = createServiceHttpApi({
    service: "production",
    resourcePrefix: "Production",
    stage,
    apiFn,
    userPoolId,
    clientId,
    protectedRoutes: PROTECTED_ROUTES,
    publicRoutes: [{ resourceName: "RouteHealth", routeKey: "GET /health" }],
    stageDefaults: { burstLimit: 20, rateLimit: 10, accessLogs: true },
  });

  // SQS dead-letter queue (14-day retention) for events and async invocations that keep failing
  const eventsDlq = new aws.sqs.Queue("ProductionEventsDlq", {
    name: `vf-${stage}-production-events-dlq`,
    messageRetentionSeconds: 1_209_600,
  });

  const pitchRule = new aws.cloudwatch.EventRule("PitchApprovedRule", {
    name: stage === "live" ? "vf-production-pitch-approved" : "vf-dev-production-pitch-approved",
    eventBusName,
    eventPattern: JSON.stringify({ source: ["vf.pitches"], "detail-type": ["pitch.approved"] }),
  });
  const jobRule = new aws.cloudwatch.EventRule("ProductionJobRule", {
    name: stage === "live" ? "vf-production-jobs" : "vf-dev-production-jobs",
    eventBusName,
    eventPattern: JSON.stringify({ source: ["vf.production"], "detail-type": ["production.job.requested"] }),
  });

  new aws.sqs.QueuePolicy("ProductionEventsDlqPolicy", {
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
  new aws.cloudwatch.EventTarget("ProductionJobTarget", { rule: jobRule.name, eventBusName, arn: apiFn.arn, ...targetConfig });

  new aws.lambda.Permission("AllowEventBridgeInvokeProductionApi", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "events.amazonaws.com",
    sourceArn: pitchRule.arn,
  });
  new aws.lambda.Permission("AllowEventBridgeInvokeProductionApiJobs", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "events.amazonaws.com",
    sourceArn: jobRule.arn,
  });

  // Let the API Lambda role deliver failed async invocations to the DLQ
  new aws.iam.RolePolicy("ProductionApiDlqSendPolicy", {
    role: apiFn.nodes.role.name,
    policy: eventsDlq.arn.apply((queueArn) =>
      JSON.stringify({
        Version: "2012-10-17",
        Statement: [{ Effect: "Allow", Action: ["sqs:SendMessage"], Resource: queueArn }],
      }),
    ),
  });

  new aws.lambda.FunctionEventInvokeConfig("ProductionApiEventInvokeConfig", {
    functionName: apiFn.name,
    maximumRetryAttempts: 1,
    destinationConfig: { onFailure: { destination: eventsDlq.arn } },
  });

  return { api, eventsDlq };
}
