// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type and Cognito issuer helper
import { buildCognitoIssuer, type Stage } from "@vf/shared";

// All JWT-protected routes for the channels service
const PROTECTED_ROUTES = [
  "POST /channels",
  "GET /channels",
  "GET /channels/{id}",
  "POST /channels/{id}/bible/generate",
  "POST /channels/{id}/bible/comment",
  "PUT /channels/{id}/bible",
  "POST /channels/{id}/bible/approve",
  "PUT /channels/{id}/models/{step}",
  "GET /channels/{id}/models",
  "GET /models",
] as const;

// Provision HTTP API v2, EventBridge job rule, and publish api-url to SSM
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

  // Public health check route
  new aws.apigatewayv2.Route("RouteHealth", {
    apiId: api.id,
    routeKey: "GET /health",
    target: $interpolate`integrations/${integration.id}`,
  });

  // JWT-protected channel and model routes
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

  new aws.apigatewayv2.Stage("ChannelsApiStage", {
    apiId: api.id,
    name: "$default",
    autoDeploy: true,
  });

  new aws.lambda.Permission("AllowApiGatewayInvokeChannelsApi", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "apigateway.amazonaws.com",
    sourceArn: $interpolate`${api.executionArn}/*/*`,
  });

  // Route async bible jobs from EventBridge back into ChannelsApi
  const jobRule = new aws.cloudwatch.EventRule("ChannelsJobRule", {
    name: stage === "live" ? "vf-channels-jobs" : "vf-dev-channels-jobs",
    eventBusName,
    eventPattern: JSON.stringify({
      source: ["vf.channels"],
      "detail-type": ["channels.job.requested"],
    }),
  });

  new aws.cloudwatch.EventTarget("ChannelsJobTarget", {
    rule: jobRule.name,
    eventBusName,
    arn: apiFn.arn,
  });

  new aws.lambda.Permission("AllowEventBridgeInvokeChannelsApi", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "events.amazonaws.com",
    sourceArn: jobRule.arn,
  });

  // Publish base URL to SSM for CLI, smoke checks, and lifecycles
  new aws.ssm.Parameter("SsmChannelsApiUrl", {
    name: `/vf/${stage}/channels/api-url`,
    type: "String",
    value: api.apiEndpoint,
    overwrite: true,
  });

  return { api };
}
