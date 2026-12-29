// External Pulumi AWS provider and output combinators
import * as aws from "@pulumi/aws";
import { all, interpolate } from "@pulumi/pulumi";

// Shared stage type, env keys, Cognito issuer and CORS builders
import { buildCognitoIssuer, EnvKey, type Stage } from "@vf/shared";
import { buildCorsConfiguration } from "@vf/runtime/infra/index";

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
  "POST /art-styles",
  "GET /art-styles",
  "PATCH /art-styles/{id}",
  "DELETE /art-styles/{id}",
  "GET /prompts",
  "PUT /prompts/{key}",
  "DELETE /prompts/{key}",
  "PUT /channels/{id}/models/{step}",
  "GET /channels/{id}/models",
  "GET /models",
  "GET /models/catalog",
  "POST /models/catalog",
  "GET /me/models",
  "PUT /me/models",
  "GET /me/openrouter-key",
  "PUT /me/openrouter-key",
  "DELETE /me/openrouter-key",
  "GET /me/drive",
  "DELETE /me/drive",
  "POST /me/drive/authorize",
  "POST /me/drive/complete",
] as const;

// Provision HTTP API v2 with default throttling & access logs, EventBridge job DLQ/retry, Lambda failure destination, and SSM api-url
export function createChannelsApi(
  stage: Stage,
  apiFn: sst.aws.Function,
  userPoolId: string,
  clientId: string,
  eventBusName: string,
) {
  const region = aws.getRegionOutput().region;

  const api = new aws.apigatewayv2.Api("ChannelsHttpApi", {
    name: stage === "live" ? "vf-channels-api" : "vf-dev-channels-api",
    protocolType: "HTTP",
    corsConfiguration: buildCorsConfiguration(process.env[EnvKey.WebOrigins]),
  });

  const authorizer = new aws.apigatewayv2.Authorizer("ChannelsJwtAuthorizer", {
    apiId: api.id,
    authorizerType: "JWT",
    identitySources: ["$request.header.Authorization"],
    name: "cognito-jwt",
    jwtConfiguration: {
      audiences: [clientId],
      issuer: region.apply((r) => buildCognitoIssuer(r, userPoolId)),
    },
  });

  const integration = new aws.apigatewayv2.Integration("ChannelsApiIntegration", {
    apiId: api.id,
    integrationType: "AWS_PROXY",
    integrationUri: apiFn.arn,
    payloadFormatVersion: "2.0",
  });

  // Public health route (no JWT authorizer)
  new aws.apigatewayv2.Route("RouteHealth", {
    apiId: api.id,
    routeKey: "GET /health",
    target: interpolate`integrations/${integration.id}`,
  });

  // JWT-protected routes
  for (const routeKey of PROTECTED_ROUTES) {
    const id = routeKey.replace(/[^a-zA-Z0-9]/g, "");
    new aws.apigatewayv2.Route(`Route${id}`, {
      apiId: api.id,
      routeKey,
      authorizationType: "JWT",
      authorizerId: authorizer.id,
      target: interpolate`integrations/${integration.id}`,
    });
  }

  // CloudWatch access-log group (1 week dev, 1 month live)
  const accessLogGroup = new aws.cloudwatch.LogGroup("ChannelsApiAccessLogs", {
    name: `/aws/apigateway/vf-${stage}-channels-api`,
    retentionInDays: stage === "live" ? 30 : 7,
  });

  // Default stage with throttling caps and structured access logs
  new aws.apigatewayv2.Stage("ChannelsApiStage", {
    apiId: api.id,
    name: "$default",
    autoDeploy: true,
    defaultRouteSettings: {
      throttlingBurstLimit: 20,
      throttlingRateLimit: 10,
    },
    accessLogSettings: {
      destinationArn: accessLogGroup.arn,
      format: JSON.stringify({
        requestId: "$context.requestId",
        ip: "$context.identity.sourceIp",
        method: "$context.httpMethod",
        routeKey: "$context.routeKey",
        status: "$context.status",
        latencyMs: "$context.responseLatency",
        error: "$context.integrationErrorMessage",
      }),
    },
  });

  new aws.lambda.Permission("AllowApiGatewayInvokeChannelsApi", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "apigateway.amazonaws.com",
    sourceArn: interpolate`${api.executionArn}/*/*`,
  });

  // Publish base URL to SSM for CLI, smoke checks, and lifecycles
  new aws.ssm.Parameter("SsmChannelsApiUrl", {
    name: `/vf/${stage}/channels/api-url`,
    type: "String",
    value: api.apiEndpoint,
    overwrite: true,
  });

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

  return { api, jobsDlq };
}
