// External Pulumi types
import type { Input } from "@pulumi/pulumi";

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

// API Gateway CORS block (never a wildcard, never credentials mode)
export interface HttpApiCorsConfiguration {
  allowOrigins: string[];
  allowMethods: string[];
  allowHeaders: string[];
  maxAge: number;
}

// Parameters for creating a service HTTP API v2 preserving exact Pulumi logical names
export interface ServiceHttpApiConfig {
  service: string;
  resourcePrefix: string;
  stage: Stage;
  apiFn: {
    arn: Input<string>;
    name: Input<string>;
  };
  userPoolId: string;
  clientId: string;
  protectedRoutes: readonly string[];
  publicRoutes?: readonly PublicHttpRoute[];
  eventRule?: EventRuleConfig;
  // Default throttling and structured access logs for the whole stage
  stageDefaults?: { burstLimit: number; rateLimit: number; accessLogs: boolean };
}
