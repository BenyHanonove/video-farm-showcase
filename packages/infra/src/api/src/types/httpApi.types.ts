// External Pulumi AWS types
import type * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Optional public route definition with optional throttling
export interface PublicHttpRoute {
  resourceName: string;
  routeKey: string;
  throttling?: {
    burstLimit: number;
    rateLimit: number;
  };
}

// Optional EventBridge rule wiring back to the API Lambda
export interface EventRuleConfig {
  ruleResourceName: string;
  targetResourceName: string;
  permissionResourceName: string;
  ruleNamePrefix: string;
  source: string;
  detailType: string;
  eventBusName: string;
}

// Parameters for creating a service HTTP API v2 preserving exact Pulumi logical names
export interface ServiceHttpApiConfig {
  service: string;
  resourcePrefix: string;
  stage: Stage;
  apiFn: {
    arn: aws.Input<string>;
    name: aws.Input<string>;
  };
  userPoolId: string;
  clientId: string;
  protectedRoutes: readonly string[];
  publicRoutes?: readonly PublicHttpRoute[];
  eventRule?: EventRuleConfig;
}
