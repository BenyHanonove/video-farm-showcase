// External AWS Lambda types
import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from "aws-lambda";

// Shared types
import type { Invoker, JsonValue, RequestContext, Stage } from "@vf/shared";

// Runtime auth role types
import type { RoleList } from "@vf/runtime/auth/index";

// Supported HTTP methods for API routes
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

// EventBridge async job envelope shape
export interface JobEventEnvelope {
  source?: string;
  "detail-type"?: string;
  detail?: {
    op: string;
    payload: JsonValue | object;
    ctx: RequestContext;
  };
}

// Parsed request passed to individual route handlers
export interface RouteRequest {
  event: APIGatewayProxyEventV2WithJWTAuthorizer;
  method: string;
  path: string;
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  invoker: Invoker;
  stage: Stage;
  ctx: RequestContext | null;
}

// Single HTTP route definition
export interface RouteDefinition {
  method: HttpMethod;
  /** Path pattern using Express-style params, e.g. "/channels/:id/models/:step" */
  path: string;
  /** Set to false for public routes such as /health or OAuth callbacks */
  auth?: boolean;
  handler: (req: RouteRequest) => Promise<APIGatewayProxyStructuredResultV2>;
}

// Configuration for createHttpRouter
export interface HttpRouterOptions {
  routes: readonly RouteDefinition[];
  /** Optional EventBridge detail-type routed straight to the application layer */
  jobDetailType?: string;
  /** Allowed Cognito groups for authenticated routes (defaults to [UserRole.Admin]) */
  allowedRoles?: RoleList;
}
