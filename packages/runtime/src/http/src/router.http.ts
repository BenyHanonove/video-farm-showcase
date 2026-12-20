// External AWS Lambda types and HTTP status codes
import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from "aws-lambda";
import { StatusCodes } from "http-status-codes";

// Shared contracts, JSON parsing, logger, and types
import {
  logger,
  parseJsonValue,
  type Invoker,
  type JsonObject,
  type JsonValue,
  type RequestContext,
  type Stage,
} from "@vf/shared";

// Runtime auth guard and HTTP response helpers
import { RolesGuard, UserRole, type RoleList } from "@vf/runtime/auth/index";
import { toHttpResponse } from "@vf/runtime/http/src/response.http";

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

// Safely parse a JSON HTTP request body
export function parseJsonBody(body?: string): { ok: true; data: JsonObject } | { ok: false } {
  if (!body) return { ok: true, data: {} };
  try {
    const parsed = parseJsonValue(body);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false };
  }
}

// Compile an Express-style path pattern into a RegExp and param key list
function compilePathPattern(pattern: string): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];
  const escaped = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/:([a-zA-Z0-9_]+)/g, (_match, key: string) => {
      keys.push(key);
      return "([^/]+)";
    });
  return { regex: new RegExp(`^${escaped}$`), keys };
}

// Match an incoming path against a compiled route pattern
function matchPath(
  path: string,
  regex: RegExp,
  keys: string[],
): Record<string, string> | null {
  const match = path.match(regex);
  if (!match) return null;
  const params: Record<string, string> = {};
  keys.forEach((key, index) => {
    params[key] = match[index + 1] ?? "";
  });
  return params;
}

// Build a Lambda API handler from individual RouteDefinition entries
export function createHttpRouter(options: HttpRouterOptions) {
  const requireAuth = RolesGuard(options.allowedRoles ?? [UserRole.Admin]);
  const compiled = options.routes.map((route) => ({
    route,
    ...compilePathPattern(route.path),
  }));

  return (invoker: Invoker, stage: Stage) => {
    return async (
      event: APIGatewayProxyEventV2WithJWTAuthorizer | JobEventEnvelope,
    ): Promise<APIGatewayProxyStructuredResultV2> => {
      // Handle async EventBridge job invocations trusted via IAM
      const job = event as JobEventEnvelope;
      if (
        options.jobDetailType &&
        job["detail-type"] === options.jobDetailType &&
        job.detail?.op &&
        job.detail?.ctx
      ) {
        const res = await invoker.call(
          "application",
          job.detail.op,
          job.detail.payload as object,
          job.detail.ctx,
        );
        if (!res.ok) {
          logger.error(new Error(res.error.message), { op: job.detail.op, type: res.error.type });
        }
        return toHttpResponse(
          res.ok ? StatusCodes.OK : StatusCodes.BAD_GATEWAY,
          res.ok ? "Job completed" : res.error.message,
          null,
        );
      }

      const httpEvent = event as APIGatewayProxyEventV2WithJWTAuthorizer;
      const method = httpEvent.requestContext.http.method.toUpperCase();
      const path = httpEvent.requestContext.http.path;

      // Match route before auth so public routes bypass JWT checks
      let matched: { route: RouteDefinition; params: Record<string, string> } | null = null;
      for (const entry of compiled) {
        if (entry.route.method !== method) continue;
        const params = matchPath(path, entry.regex, entry.keys);
        if (params) {
          matched = { route: entry.route, params };
          break;
        }
      }

      // Enforce auth for protected routes (and unknown routes, preserving 401/403 before 404)
      let ctx: RequestContext | null = null;
      const requiresAuth = matched ? matched.route.auth !== false : true;
      if (requiresAuth) {
        const auth = requireAuth(httpEvent);
        if (!auth.ok) return auth.response;
        ctx = {
          requestId: httpEvent.requestContext.requestId,
          ownerId: auth.claims.ownerId,
          stage,
          callerIp: httpEvent.requestContext.http.sourceIp,
        };
      }

      if (!matched) {
        return toHttpResponse(StatusCodes.NOT_FOUND, "Route not found", null);
      }

      try {
        return await matched.route.handler({
          event: httpEvent,
          method,
          path,
          params: matched.params,
          query: httpEvent.queryStringParameters ?? {},
          invoker,
          stage,
          ctx,
        });
      } catch (error) {
        logger.error(error instanceof Error ? error : new Error(String(error)), {
          method,
          path,
          requestId: ctx?.requestId ?? httpEvent.requestContext.requestId,
        });
        return toHttpResponse(StatusCodes.INTERNAL_SERVER_ERROR, "Internal server error", null);
      }
    };
  };
}
