// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type and Cognito issuer helper
import { buildCognitoIssuer, type Stage } from "@vf/shared";

const PROTECTED_ROUTES = [
  "POST /channels/{channelId}/youtube/link",
  "DELETE /channels/{channelId}/youtube/link",
  "POST /channels/{channelId}/youtube/sync",
  "GET /channels/{channelId}/metrics",
  "GET /videos/{videoId}/metrics",
  "GET /insights/summary",
] as const;

// Provision HTTP API v2 (OAuth callback public; all others JWT-protected)
export function createInsightsApi(
  stage: Stage,
  apiFn: sst.aws.Function,
  userPoolId: string,
  clientId: string,
) {
  const region = aws.getRegionOutput().region;
  const api = new aws.apigatewayv2.Api("InsightsHttpApi", {
    name: stage === "live" ? "vf-insights-api" : "vf-dev-insights-api",
    protocolType: "HTTP",
  });

  const authorizer = new aws.apigatewayv2.Authorizer("InsightsJwtAuthorizer", {
    apiId: api.id,
    authorizerType: "JWT",
    identitySources: ["$request.header.Authorization"],
    name: "cognito-jwt",
    jwtConfiguration: {
      audiences: [clientId],
      issuer: region.apply((r) => buildCognitoIssuer(r, userPoolId)),
    },
  });

  const integration = new aws.apigatewayv2.Integration("InsightsApiIntegration", {
    apiId: api.id,
    integrationType: "AWS_PROXY",
    integrationUri: apiFn.arn,
    payloadFormatVersion: "2.0",
  });

  // Public single-use OAuth callback
  new aws.apigatewayv2.Route("RouteYoutubeCallback", {
    apiId: api.id,
    routeKey: "GET /youtube/oauth/callback",
    target: $interpolate`integrations/${integration.id}`,
  });

  for (const routeKey of PROTECTED_ROUTES) {
    const id = routeKey.replace(/[^a-zA-Z0-9]/g, "");
    new aws.apigatewayv2.Route(`Route${id}`, {
      apiId: api.id,
      routeKey,
      authorizationType: "JWT",
      authorizerId: authorizer.id,
      target: $interpolate`integrations/${integration.id}`,
    });
  }

  new aws.apigatewayv2.Stage("InsightsApiStage", {
    apiId: api.id,
    name: "$default",
    autoDeploy: true,
    routeSettings: [
      {
        routeKey: "GET /youtube/oauth/callback",
        throttlingBurstLimit: 10,
        throttlingRateLimit: 5,
      },
    ],
  });

  new aws.lambda.Permission("AllowApiGatewayInvokeInsightsApi", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "apigateway.amazonaws.com",
    sourceArn: $interpolate`${api.executionArn}/*/*`,
  });

  new aws.ssm.Parameter("SsmInsightsApiUrl", {
    name: `/vf/${stage}/insights/api-url`,
    type: "String",
    value: api.apiEndpoint,
    overwrite: true,
  });

  return { api };
}
