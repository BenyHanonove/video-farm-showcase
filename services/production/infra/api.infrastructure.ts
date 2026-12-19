// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type and Cognito issuer helper
import { buildCognitoIssuer, type Stage } from "@vf/shared";

const PROTECTED_ROUTES = [
  "GET /videos",
  "GET /videos/{id}",
  "POST /videos/{id}/approve",
  "POST /videos/{id}/changes",
  "POST /videos/{id}/reject",
  "POST /videos/{id}/retry",
  "POST /videos/{id}/mark-published",
  "GET /costs",
  "GET /render/fleet",
] as const;

// Provision HTTP API v2, pitch.approved EventBridge rule, and publish api-url to SSM
export function createProductionApi(
  stage: Stage,
  apiFn: sst.aws.Function,
  userPoolId: string,
  clientId: string,
  eventBusName: string,
) {
  const region = aws.getRegionOutput().region;
  const api = new aws.apigatewayv2.Api("ProductionHttpApi", {
    name: stage === "live" ? "vf-production-api" : "vf-dev-production-api",
    protocolType: "HTTP",
  });

  const authorizer = new aws.apigatewayv2.Authorizer("ProductionJwtAuthorizer", {
    apiId: api.id,
    authorizerType: "JWT",
    identitySources: ["$request.header.Authorization"],
    name: "cognito-jwt",
    jwtConfiguration: {
      audiences: [clientId],
      issuer: region.apply((r) => buildCognitoIssuer(r, userPoolId)),
    },
  });

  const integration = new aws.apigatewayv2.Integration("ProductionApiIntegration", {
    apiId: api.id,
    integrationType: "AWS_PROXY",
    integrationUri: apiFn.arn,
    payloadFormatVersion: "2.0",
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

  new aws.apigatewayv2.Stage("ProductionApiStage", {
    apiId: api.id,
    name: "$default",
    autoDeploy: true,
  });

  new aws.lambda.Permission("AllowApiGatewayInvokeProductionApi", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "apigateway.amazonaws.com",
    sourceArn: $interpolate`${api.executionArn}/*/*`,
  });

  // Trigger build workflow on pitch.approved events from vf.pitches
  const pitchApprovedRule = new aws.cloudwatch.EventRule("PitchApprovedRule", {
    name: stage === "live" ? "vf-production-pitch-approved" : "vf-dev-production-pitch-approved",
    eventBusName,
    eventPattern: JSON.stringify({
      source: ["vf.pitches"],
      "detail-type": ["pitch.approved"],
    }),
  });

  new aws.cloudwatch.EventTarget("PitchApprovedTarget", {
    rule: pitchApprovedRule.name,
    eventBusName,
    arn: apiFn.arn,
  });

  new aws.lambda.Permission("AllowEventBridgeInvokeProductionApi", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "events.amazonaws.com",
    sourceArn: pitchApprovedRule.arn,
  });

  new aws.ssm.Parameter("SsmProductionApiUrl", {
    name: `/vf/${stage}/production/api-url`,
    type: "String",
    value: api.apiEndpoint,
    overwrite: true,
  });

  return { api };
}
