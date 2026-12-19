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

// EventBridge async job envelope shape
interface JobEventEnvelope {
  source?: string;
  "detail-type"?: string;
  detail?: {
    op: string;
    payload: unknown;
    ctx: RequestContext;
  };
}

// Safely parse a JSON HTTP request body
function parseJsonBody(body?: string): { ok: true; data: Record<string, unknown> } | { ok: false } {
  if (!body) return { ok: true, data: {} };
  try {
    const parsed = JSON.parse(body) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { ok: false };
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

// Create the API layer handler accepting both HTTP requests and EventBridge async jobs
export function createChannelsApiHandler(invoker: Invoker, stage: Stage) {
  return async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer | JobEventEnvelope,
  ): Promise<APIGatewayProxyStructuredResultV2> => {
    // Handle async EventBridge job invocations trusted via IAM
    const job = event as JobEventEnvelope;
    if (job["detail-type"] === "channels.job.requested" && job.detail?.op && job.detail?.ctx) {
      const res = await invoker.call("application", job.detail.op, job.detail.payload, job.detail.ctx);
      if (!res.ok) {
        logger.error(new Error(res.error.message), { op: job.detail.op, type: res.error.type });
      }
      return toHttpResponse(res.ok ? StatusCodes.OK : StatusCodes.BAD_GATEWAY, res.ok ? "Job completed" : res.error.message, null);
    }

    const httpEvent = event as APIGatewayProxyEventV2WithJWTAuthorizer;
    const method = httpEvent.requestContext.http.method.toUpperCase();
    const path = httpEvent.requestContext.http.path;

    // Public health check touches no downstream layers
    if (method === "GET" && path === "/health") {
      return toHttpResponse(StatusCodes.OK, "ok", { status: "ok", stage });
    }

    // Require valid JWT and ADMIN group on every other route
    const auth = requireAdmin(httpEvent);
    if (!auth.ok) return auth.response;

    const ctx: RequestContext = {
      requestId: httpEvent.requestContext.requestId,
      ownerId: auth.claims.ownerId,
      stage,
      callerIp: httpEvent.requestContext.http.sourceIp,
    };

    try {
      if (method === "POST" && path === "/channels") {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const res = await invoker.call("application", "channels.command.create", parsed.data, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.CREATED, "Channel created", res.data);
      }

      if (method === "GET" && path === "/channels") {
        const res = await invoker.call("application", "channels.query.list", {}, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Channels retrieved", res.data);
      }

      if (method === "GET" && path === "/models") {
        const output = httpEvent.queryStringParameters?.output;
        const res = await invoker.call("application", "channels.query.listModels", { output }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Models retrieved", res.data);
      }

      const idMatch = path.match(/^\/channels\/([^/]+)$/);
      if (method === "GET" && idMatch) {
        const res = await invoker.call("application", "channels.query.get", { id: idMatch[1] }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Channel retrieved", res.data);
      }

      const genMatch = path.match(/^\/channels\/([^/]+)\/bible\/generate$/);
      if (method === "POST" && genMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const res = await invoker.call("application", "channels.command.generateBible", { id: genMatch[1], ...parsed.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.ACCEPTED, "Bible generation started", res.data);
      }

      const commentMatch = path.match(/^\/channels\/([^/]+)\/bible\/comment$/);
      if (method === "POST" && commentMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const res = await invoker.call("application", "channels.command.reviseBible", { id: commentMatch[1], ...parsed.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.ACCEPTED, "Bible revision started", res.data);
      }

      const editBibleMatch = path.match(/^\/channels\/([^/]+)\/bible$/);
      if (method === "PUT" && editBibleMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const res = await invoker.call("application", "channels.command.editBible", { id: editBibleMatch[1], ...parsed.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Bible updated", res.data);
      }

      const approveMatch = path.match(/^\/channels\/([^/]+)\/bible\/approve$/);
      if (method === "POST" && approveMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const res = await invoker.call("application", "channels.command.approveBible", { id: approveMatch[1], ...parsed.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Bible approved", res.data);
      }

      const setModelMatch = path.match(/^\/channels\/([^/]+)\/models\/([^/]+)$/);
      if (method === "PUT" && setModelMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const res = await invoker.call("application", "channels.command.setModel", {
          channelId: setModelMatch[1],
          step: setModelMatch[2],
          ...parsed.data,
        }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Model setting saved", res.data);
      }

      const modelsMatch = path.match(/^\/channels\/([^/]+)\/models$/);
      if (method === "GET" && modelsMatch) {
        const res = await invoker.call("application", "channels.query.models", { channelId: modelsMatch[1] }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Channel models retrieved", res.data);
      }

      return toHttpResponse(StatusCodes.NOT_FOUND, "Route not found", null);
    } catch (error) {
      logger.error(error, { method, path, requestId: ctx.requestId });
      return toHttpResponse(StatusCodes.INTERNAL_SERVER_ERROR, "Internal server error", null);
    }
  };
}
