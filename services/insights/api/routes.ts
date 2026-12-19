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

// Create API layer handler for insights (OAuth callback is public; all others ADMIN-only)
export function createInsightsApiHandler(invoker: Invoker, stage: Stage) {
  return async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer,
  ): Promise<APIGatewayProxyStructuredResultV2> => {
    const method = event.requestContext.http.method.toUpperCase();
    const path = event.requestContext.http.path;

    // Public single-use OAuth callback route
    if (method === "GET" && path === "/youtube/oauth/callback") {
      const q = event.queryStringParameters ?? {};
      const ctx: RequestContext = {
        requestId: event.requestContext.requestId,
        ownerId: "oauth-callback",
        stage,
      };
      const res = await invoker.call("application", "insights.command.completeLink", { code: q.code, state: q.state }, ctx);
      if (!res.ok) return layerErrorToHttp(res);
      return {
        statusCode: StatusCodes.OK,
        headers: { "content-type": "text/html; charset=utf-8" },
        body: "<html><body><h1>YouTube linked</h1><p>You can close this tab.</p></body></html>",
      };
    }

    const auth = requireAdmin(event);
    if (!auth.ok) return auth.response;

    const ctx: RequestContext = {
      requestId: event.requestContext.requestId,
      ownerId: auth.claims.ownerId,
      stage,
      callerIp: event.requestContext.http.sourceIp,
    };

    try {
      const linkMatch = path.match(/^\/channels\/([^/]+)\/youtube\/link$/);
      if (method === "POST" && linkMatch) {
        const res = await invoker.call("application", "insights.command.startLink", { channelId: linkMatch[1] }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "OAuth link URL created", res.data);
      }
      if (method === "DELETE" && linkMatch) {
        const res = await invoker.call("application", "insights.command.unlink", { channelId: linkMatch[1] }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "YouTube channel unlinked", res.data);
      }

      const syncMatch = path.match(/^\/channels\/([^/]+)\/youtube\/sync$/);
      if (method === "POST" && syncMatch) {
        const res = await invoker.call("application", "insights.command.syncNow", { channelId: syncMatch[1] }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.ACCEPTED, "YouTube sync started", res.data);
      }

      const chMetricsMatch = path.match(/^\/channels\/([^/]+)\/metrics$/);
      if (method === "GET" && chMetricsMatch) {
        const q = event.queryStringParameters ?? {};
        const res = await invoker.call("application", "insights.query.channelMetrics", { channelId: chMetricsMatch[1], from: q.from, to: q.to }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Channel metrics retrieved", res.data);
      }

      const vidMetricsMatch = path.match(/^\/videos\/([^/]+)\/metrics$/);
      if (method === "GET" && vidMetricsMatch) {
        const q = event.queryStringParameters ?? {};
        const res = await invoker.call("application", "insights.query.videoMetrics", { videoId: vidMetricsMatch[1], channelId: q.channelId, from: q.from, to: q.to }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Video metrics retrieved", res.data);
      }

      if (method === "GET" && path === "/insights/summary") {
        const q = event.queryStringParameters ?? {};
        const days = q.days ? Number(q.days) : 28;
        const channelIds = q.channelIds
          ? q.channelIds.split(",").map((id) => id.trim()).filter(Boolean)
          : undefined;
        const res = await invoker.call(
          "application",
          "insights.query.summary",
          { days, ...(channelIds ? { channelIds } : {}) },
          ctx,
        );
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Insights summary retrieved", res.data);
      }

      return toHttpResponse(StatusCodes.NOT_FOUND, "Route not found", null);
    } catch (error) {
      logger.error(error, { method, path, requestId: ctx.requestId });
      return toHttpResponse(StatusCodes.INTERNAL_SERVER_ERROR, "Internal server error", null);
    }
  };
}
