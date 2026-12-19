// External AWS Lambda types and HTTP status codes
import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from "aws-lambda";
import { StatusCodes } from "http-status-codes";

// Shared contracts and logger
import { logger, type Invoker, type RequestContext, type Stage } from "@vf/shared";

// Runtime auth guard and HTTP response helpers
import { layerErrorToHttp, RolesGuard, toHttpResponse } from "@vf/runtime";

// Only the ADMIN group may call protected routes
const requireAdmin = RolesGuard(["ADMIN"]);

// Safely parse a JSON HTTP request body
function parseJsonBody(body?: string): { ok: true; data: unknown } | { ok: false } {
  if (!body) return { ok: false };
  try {
    return { ok: true, data: JSON.parse(body) as unknown };
  } catch {
    return { ok: false };
  }
}

// Create the API layer handler backed by an injected application Invoker
export function createChannelsApiHandler(invoker: Invoker, stage: Stage) {
  return async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
  ): Promise<APIGatewayProxyStructuredResultV2> => {
    const method = event.requestContext.http.method.toUpperCase();
    const path = event.requestContext.http.path;

    // Public health check touches no downstream layers
    if (method === "GET" && path === "/health") {
      return toHttpResponse(StatusCodes.OK, "ok", { status: "ok", stage });
    }

    // Require valid JWT and ADMIN group on every other route
    const auth = requireAdmin(event);
    if (!auth.ok) return auth.response;

    const ctx: RequestContext = {
      requestId: event.requestContext.requestId,
      ownerId: auth.claims.ownerId,
      stage,
      callerIp: event.requestContext.http.sourceIp,
    };

    try {
      if (method === "POST" && path === "/channels") {
        const parsed = parseJsonBody(event.body);
        if (!parsed.ok) {
          return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        }
        const res = await invoker.call("application", "channels.command.create", parsed.data, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.CREATED, "Channel created", res.data);
      }

      if (method === "GET" && path === "/channels") {
        const res = await invoker.call("application", "channels.query.list", {}, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Channels retrieved", res.data);
      }

      return toHttpResponse(StatusCodes.NOT_FOUND, "Route not found", null);
    } catch (error) {
      logger.error(error, { method, path, requestId: ctx.requestId });
      return toHttpResponse(StatusCodes.INTERNAL_SERVER_ERROR, "Internal server error", null);
    }
  };
}
