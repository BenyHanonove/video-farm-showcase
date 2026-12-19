// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type and Cognito issuer helper
import { buildCognitoIssuer, type Stage } from "@vf/shared";

const PROTECTED_ROUTES = [
  "POST /channels/{channelId}/pitches/generate",
  "GET /pitches",
  "GET /pitches/{id}",
  "POST /pitches/{id}/comment",
  "POST /pitches/{id}/approve",
  "POST /pitches/{id}/reject",
  "POST /pitches/batch",
] as const;

// Provision HTTP API v2, EventBridge job rule, and publish api-url to SSM
export function createPitchesApi(
  stage: Stage,
  apiFn: sst.aws.Function,
  userPoolId: string,
  clientId: string,
  eventBusName: string,
) {
  const region = aws.getRegionOutput().region;
  const api = new aws.apigatewayv2.Api("PitchesHttpApi", {
    name: stage === "live" ? "vf-pitches-api" : "vf-dev-pitches-api",
    protocolType: "HTTP",
  });

  const authorizer = new aws.apigatewayv2.Authorizer("PitchesJwtAuthorizer", {
    apiId: api.id,
    authorizerType: "JWT",
    identitySources: ["$request.header.Authorization"],
    name: "cognito-jwt",
    jwtConfiguration: {
      audiences: [clientId],
      issuer: region.apply((r) => buildCognitoIssuer(r, userPoolId)),
    },
  });

  const integration = new aws.apigatewayv2.Integration("PitchesApiIntegration", {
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

  new aws.apigatewayv2.Stage("PitchesApiStage", {
    apiId: api.id,
    name: "$default",
    autoDeploy: true,
  });

  new aws.lambda.Permission("AllowApiGatewayInvokePitchesApi", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "apigateway.amazonaws.com",
    sourceArn: $interpolate`${api.executionArn}/*/*`,
  });

  // Route async pitch jobs from EventBridge back into PitchesApi
  const jobRule = new aws.cloudwatch.EventRule("PitchesJobRule", {
    name: stage === "live" ? "vf-pitches-jobs" : "vf-dev-pitches-jobs",
    eventBusName,
    eventPattern: JSON.stringify({
      source: ["vf.pitches"],
      "detail-type": ["pitches.job.requested"],
    }),
  });

  new aws.cloudwatch.EventTarget("PitchesJobTarget", {
    rule: jobRule.name,
    eventBusName,
    arn: apiFn.arn,
  });

  new aws.lambda.Permission("AllowEventBridgeInvokePitchesApi", {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "events.amazonaws.com",
    sourceArn: jobRule.arn,
  });

  new aws.ssm.Parameter("SsmPitchesApiUrl", {
    name: `/vf/${stage}/pitches/api-url`,
    type: "String",
    value: api.apiEndpoint,
    overwrite: true,
  });

  return { api };
}
