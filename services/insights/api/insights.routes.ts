// External AWS Lambda types, HTTP status codes, and Zod
import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from "aws-lambda";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

// Shared contracts, DTO validation helpers, and logger
import {
  logger,
  parseInputDto,
  validateOutputDto,
  type Invoker,
  type RequestContext,
  type Stage,
} from "@vf/shared";

// Runtime auth guard and HTTP response helpers
import { layerErrorToHttp, RolesGuard, toHttpResponse } from "@vf/runtime";

// Insights DTO contracts
import {
  ChannelMetricDtoSchema,
  InsightsSummaryDtoSchema,
  LinkYoutubeRequestSchema,
  MetricsQuerySchema,
  SummaryQuerySchema,
  VideoMetricDtoSchema,
} from "@vf/insights/domain/insights.contract";

const ChannelMetricDtoListSchema = z.array(ChannelMetricDtoSchema);
const VideoMetricDtoListSchema = z.array(VideoMetricDtoSchema);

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
        const dto = parseInputDto(LinkYoutubeRequestSchema, { channelId: linkMatch[1] }, "LinkYoutubeRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "insights.command.startLink", dto.data, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "OAuth link URL created", res.data);
      }
      if (method === "DELETE" && linkMatch) {
        const dto = parseInputDto(LinkYoutubeRequestSchema, { channelId: linkMatch[1] }, "LinkYoutubeRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "insights.command.unlink", dto.data, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "YouTube channel unlinked", res.data);
      }

      const syncMatch = path.match(/^\/channels\/([^/]+)\/youtube\/sync$/);
      if (method === "POST" && syncMatch) {
        const dto = parseInputDto(LinkYoutubeRequestSchema, { channelId: syncMatch[1] }, "LinkYoutubeRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "insights.command.syncNow", dto.data, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.ACCEPTED, "YouTube sync started", res.data);
      }

      const chMetricsMatch = path.match(/^\/channels\/([^/]+)\/metrics$/);
      if (method === "GET" && chMetricsMatch) {
        const q = event.queryStringParameters ?? {};
        const queryDto = parseInputDto(
          MetricsQuerySchema,
          {
            ...(q.from !== undefined ? { from: q.from } : {}),
            ...(q.to !== undefined ? { to: q.to } : {}),
          },
          "MetricsQuery",
        );
        if (!queryDto.ok) return layerErrorToHttp(queryDto);
        const res = await invoker.call(
          "application",
          "insights.query.channelMetrics",
          { channelId: chMetricsMatch[1], ...queryDto.data },
          ctx,
        );
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(
          ChannelMetricDtoListSchema,
          res.data as z.input<typeof ChannelMetricDtoListSchema>,
          "ChannelMetricDto[]",
        );
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Channel metrics retrieved", out.data);
      }

      const vidMetricsMatch = path.match(/^\/videos\/([^/]+)\/metrics$/);
      if (method === "GET" && vidMetricsMatch) {
        const q = event.queryStringParameters ?? {};
        const queryDto = parseInputDto(
          MetricsQuerySchema,
          {
            ...(q.channelId !== undefined ? { channelId: q.channelId } : {}),
            ...(q.from !== undefined ? { from: q.from } : {}),
            ...(q.to !== undefined ? { to: q.to } : {}),
          },
          "MetricsQuery",
        );
        if (!queryDto.ok) return layerErrorToHttp(queryDto);
        const res = await invoker.call(
          "application",
          "insights.query.videoMetrics",
          { videoId: vidMetricsMatch[1], ...queryDto.data },
          ctx,
        );
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(
          VideoMetricDtoListSchema,
          res.data as z.input<typeof VideoMetricDtoListSchema>,
          "VideoMetricDto[]",
        );
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Video metrics retrieved", out.data);
      }

      if (method === "GET" && path === "/insights/summary") {
        const q = event.queryStringParameters ?? {};
        const queryDto = parseInputDto(
          SummaryQuerySchema,
          {
            ...(q.days !== undefined ? { days: Number(q.days) } : {}),
            ...(q.channelIds !== undefined
              ? { channelIds: q.channelIds.split(",").map((id) => id.trim()) }
              : {}),
          },
          "SummaryQuery",
        );
        if (!queryDto.ok) return layerErrorToHttp(queryDto);
        const res = await invoker.call("application", "insights.query.summary", queryDto.data, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(
          InsightsSummaryDtoSchema,
          res.data as z.input<typeof InsightsSummaryDtoSchema>,
          "InsightsSummaryDto",
        );
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Insights summary retrieved", out.data);
      }

      return toHttpResponse(StatusCodes.NOT_FOUND, "Route not found", null);
    } catch (error) {
      logger.error(error instanceof Error ? error : new Error(String(error)), { method, path, requestId: ctx.requestId });
      return toHttpResponse(StatusCodes.INTERNAL_SERVER_ERROR, "Internal server error", null);
    }
  };
}
