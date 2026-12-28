// External Pulumi AWS and core SDK providers
import * as aws from "@pulumi/aws";
import { interpolate } from "@pulumi/pulumi";

// Shared Cognito issuer helper, env keys and typed config error
import { buildCognitoIssuer, ConfigError, EnvKey } from "@vf/shared";

// Internal config types
import type { HttpApiCorsConfiguration, ServiceHttpApiConfig } from "@vf/runtime/infra/httpApi.types";

// https with a plain host name, or http on localhost; no wildcard, userinfo, path or IPv6
const WEB_ORIGIN_PATTERN = /^(?:https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*|http:\/\/localhost)(?::\d+)?$/;

// Return the origin exactly as a browser sends it; the error omits the value because it may hold credentials
function parseWebOrigin(entry: string, position: number): string {
  const origin = entry.toLowerCase().replace(/\/$/, "");
  if (!WEB_ORIGIN_PATTERN.test(origin) || !URL.canParse(origin) || new URL(origin).origin !== origin) {
    throw new ConfigError(
      `${EnvKey.WebOrigins} entry ${position} is not an allowed origin. Use https://host[:port] or http://localhost[:port], with no wildcard, path or default port.`,
      [EnvKey.WebOrigins],
    );
  }
  return origin;
}

// Build the CORS block from a comma-separated origin list; no origins means no CORS
export function buildCorsConfiguration(raw: string | undefined): HttpApiCorsConfiguration | undefined {
  const entries = (raw ?? "").split(",").map((entry) => entry.trim()).filter((entry) => entry !== "");
  if (entries.length === 0) return undefined;
  return {
    allowOrigins: [...new Set(entries.map((entry, index) => parseWebOrigin(entry, index + 1)))],
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowHeaders: ["authorization", "content-type"],
    maxAge: 3600,
  };
}

// Provision a standard JWT-protected HTTP API v2, optional public routes, EventBridge rule, and SSM api-url
export function createServiceHttpApi(config: ServiceHttpApiConfig) {
  const { service, resourcePrefix, stage, apiFn, userPoolId, clientId, protectedRoutes } = config;
  const region = aws.getRegionOutput().region;

  const api = new aws.apigatewayv2.Api(`${resourcePrefix}HttpApi`, {
    name: stage === "live" ? `vf-${service}-api` : `vf-dev-${service}-api`,
    protocolType: "HTTP",
    corsConfiguration: buildCorsConfiguration(process.env[EnvKey.WebOrigins]),
  });

  const authorizer = new aws.apigatewayv2.Authorizer(`${resourcePrefix}JwtAuthorizer`, {
    apiId: api.id,
    authorizerType: "JWT",
    identitySources: ["$request.header.Authorization"],
    name: "cognito-jwt",
    jwtConfiguration: {
      audiences: [clientId],
      issuer: region.apply((r) => buildCognitoIssuer(r, userPoolId)),
    },
  });

  const integration = new aws.apigatewayv2.Integration(`${resourcePrefix}ApiIntegration`, {
    apiId: api.id,
    integrationType: "AWS_PROXY",
    integrationUri: apiFn.arn,
    payloadFormatVersion: "2.0",
  });

  // Public routes (no JWT authorizer)
  const routeSettings: Array<{
    routeKey: string;
    throttlingBurstLimit: number;
    throttlingRateLimit: number;
  }> = [];

  const publicRouteResources: aws.apigatewayv2.Route[] = [];

  for (const pub of config.publicRoutes ?? []) {
    publicRouteResources.push(new aws.apigatewayv2.Route(pub.resourceName, {
      apiId: api.id,
      routeKey: pub.routeKey,
      target: interpolate`integrations/${integration.id}`,
    }));
    if (pub.throttling) {
      routeSettings.push({
        routeKey: pub.routeKey,
        throttlingBurstLimit: pub.throttling.burstLimit,
        throttlingRateLimit: pub.throttling.rateLimit,
      });
    }
  }

  // JWT-protected routes
  for (const routeKey of protectedRoutes) {
    const id = routeKey.replace(/[^a-zA-Z0-9]/g, "");
    new aws.apigatewayv2.Route(`Route${id}`, {
      apiId: api.id,
      routeKey,
      authorizationType: "JWT",
      authorizerId: authorizer.id,
      target: interpolate`integrations/${integration.id}`,
    });
  }

  const defaults = config.stageDefaults;
  const accessLogGroup = defaults?.accessLogs
    ? new aws.cloudwatch.LogGroup(`${resourcePrefix}ApiAccessLogs`, {
        name: `/aws/vendedlogs/apigw/vf-${stage}-${service}`,
        retentionInDays: stage === "live" ? 30 : 7,
      })
    : undefined;

  // Route settings name specific routes, so those routes must exist first
  new aws.apigatewayv2.Stage(`${resourcePrefix}ApiStage`, {
    apiId: api.id,
    name: "$default",
    autoDeploy: true,
    ...(routeSettings.length > 0 ? { routeSettings } : {}),
    ...(defaults
      ? {
          defaultRouteSettings: {
            throttlingBurstLimit: defaults.burstLimit,
            throttlingRateLimit: defaults.rateLimit,
          },
        }
      : {}),
    ...(accessLogGroup
      ? {
          accessLogSettings: {
            destinationArn: accessLogGroup.arn,
            format: JSON.stringify({
              requestId: "$context.requestId",
              ip: "$context.identity.sourceIp",
              routeKey: "$context.routeKey",
              status: "$context.status",
              responseLength: "$context.responseLength",
              latencyMs: "$context.responseLatency",
            }),
          },
        }
      : {}),
  }, { dependsOn: publicRouteResources });

  new aws.lambda.Permission(`AllowApiGatewayInvoke${resourcePrefix}Api`, {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "apigateway.amazonaws.com",
    sourceArn: interpolate`${api.executionArn}/*/*`,
  });

  // Optional EventBridge rule routing events back into the API Lambda
  if (config.eventRule) {
    const er = config.eventRule;
    const rule = new aws.cloudwatch.EventRule(er.ruleResourceName, {
      name: stage === "live" ? `vf-${er.ruleNamePrefix}` : `vf-dev-${er.ruleNamePrefix}`,
      eventBusName: er.eventBusName,
      eventPattern: JSON.stringify({
        source: [er.source],
        "detail-type": [er.detailType],
      }),
    });

    new aws.cloudwatch.EventTarget(er.targetResourceName, {
      rule: rule.name,
      eventBusName: er.eventBusName,
      arn: apiFn.arn,
    });

    new aws.lambda.Permission(er.permissionResourceName, {
      action: "lambda:InvokeFunction",
      function: apiFn.name,
      principal: "events.amazonaws.com",
      sourceArn: rule.arn,
    });
  }

  // Publish base URL to SSM for CLI, smoke checks, and lifecycles
  new aws.ssm.Parameter(`Ssm${resourcePrefix}ApiUrl`, {
    name: `/vf/${stage}/${service}/api-url`,
    type: "String",
    value: api.apiEndpoint,
    overwrite: true,
  });

  return { api };
}
