// External Pulumi AWS provider and output combinators
import * as aws from "@pulumi/aws";
import { all, type Input } from "@pulumi/pulumi";

// Shared stage type, env keys, Cognito issuer and CORS builders
import { buildCognitoIssuer, EnvKey, type Stage } from "@vf/shared";
import { buildCorsConfiguration } from "@vf/runtime/infra/index";

// Provision the one HTTP API of the system; each service attaches its own routes with attachServiceRoutes
export function createSharedApi(stage: Stage, userPoolId: Input<string>, clientId: Input<string>) {
  const region = aws.getRegionOutput().region;

  const api = new aws.apigatewayv2.Api("SharedHttpApi", {
    name: stage === "live" ? "vf-api" : "vf-dev-api",
    protocolType: "HTTP",
    corsConfiguration: buildCorsConfiguration(process.env[EnvKey.WebOrigins]),
  });

  const authorizer = new aws.apigatewayv2.Authorizer("SharedJwtAuthorizer", {
    apiId: api.id,
    authorizerType: "JWT",
    identitySources: ["$request.header.Authorization"],
    name: "cognito-jwt",
    jwtConfiguration: {
      audiences: [clientId],
      issuer: all([region, userPoolId]).apply(([r, pool]) => buildCognitoIssuer(r, pool)),
    },
  });

  // CloudWatch access-log group (1 week dev, 1 month live)
  const accessLogGroup = new aws.cloudwatch.LogGroup("SharedApiAccessLogs", {
    name: `/aws/apigateway/vf-${stage}-api`,
    retentionInDays: stage === "live" ? 30 : 7,
  });

  // Default stage with throttling caps for all services together and structured access logs
  new aws.apigatewayv2.Stage("SharedApiStage", {
    apiId: api.id,
    name: "$default",
    autoDeploy: true,
    defaultRouteSettings: {
      throttlingBurstLimit: 80,
      throttlingRateLimit: 40,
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

  // Publish the identifiers that services attach their routes to
  const params = [
    ["SsmApiId", "id", api.id],
    ["SsmApiUrl", "url", api.apiEndpoint],
    ["SsmApiAuthorizerId", "authorizer-id", authorizer.id],
    ["SsmApiExecutionArn", "execution-arn", api.executionArn],
  ] as const;
  for (const [resourceName, key, value] of params) {
    new aws.ssm.Parameter(resourceName, {
      name: `/vf/${stage}/api/${key}`,
      type: "String",
      value,
      overwrite: true,
    });
  }

  return { api, authorizer };
}
