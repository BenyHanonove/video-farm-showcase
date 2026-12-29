// External Pulumi AWS and core SDK providers
import * as aws from "@pulumi/aws";
import { interpolate, type Input } from "@pulumi/pulumi";

// Shared service and stage types
import type { ServiceName, Stage } from "@vf/shared";

// The shared API's identifiers come from SSM: /vf/<stage>/api/{id,authorizer-id,execution-arn}
export interface ServiceRoutesArgs {
  service: ServiceName;
  stage: Stage;
  apiId: Input<string>;
  authorizerId: Input<string>;
  executionArn: Input<string>;
  apiFn: {
    arn: Input<string>;
    name: Input<string>;
  };
  protectedRoutes: readonly string[];
  publicRoutes: readonly string[];
}

// Attach one service's Lambda and routes to the shared HTTP API
export function attachServiceRoutes(args: ServiceRoutesArgs): void {
  const { service, stage, apiId, authorizerId, executionArn, apiFn } = args;
  const prefix = `${service.charAt(0).toUpperCase()}${service.slice(1)}`;

  const integration = new aws.apigatewayv2.Integration(`${prefix}ApiIntegration`, {
    apiId,
    description: `vf-${stage}-${service}`,
    integrationType: "AWS_PROXY",
    integrationUri: apiFn.arn,
    payloadFormatVersion: "2.0",
  });
  const target = interpolate`integrations/${integration.id}`;
  const routeName = (routeKey: string): string => `Route${routeKey.replace(/[^a-zA-Z0-9]/g, "")}`;

  // JWT-protected routes
  for (const routeKey of args.protectedRoutes) {
    new aws.apigatewayv2.Route(routeName(routeKey), { apiId, routeKey, authorizationType: "JWT", authorizerId, target });
  }

  // Public routes (no JWT authorizer)
  for (const routeKey of args.publicRoutes) {
    new aws.apigatewayv2.Route(routeName(routeKey), { apiId, routeKey, authorizationType: "NONE", target });
  }

  new aws.lambda.Permission(`AllowApiGatewayInvoke${prefix}Api`, {
    action: "lambda:InvokeFunction",
    function: apiFn.name,
    principal: "apigateway.amazonaws.com",
    sourceArn: interpolate`${executionArn}/*/*`,
  });
}
