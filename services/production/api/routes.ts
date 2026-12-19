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

interface PitchApprovedEvent {
  source?: string;
  "detail-type"?: string;
  detail?: {
    channelId: string;
    pitchId: string;
    revision?: number;
    ownerId?: string;
  };
}

interface StepTaskEvent {
  op?: string;
  payload?: unknown;
  ctx?: RequestContext;
}

// Create API layer handler accepting HTTP, EventBridge pitch.approved, and Step Functions tasks
export function createProductionApiHandler(invoker: Invoker, stage: Stage) {
  return async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer | PitchApprovedEvent | StepTaskEvent,
  ): Promise<APIGatewayProxyStructuredResultV2 | Record<string, unknown>> => {
    // Handle Step Functions task invocations
    const task = event as StepTaskEvent;
    if (typeof task.op === "string" && task.op.startsWith("production.step.") && task.ctx) {
      const res = await invoker.call("application", task.op, task.payload, task.ctx);
      if (!res.ok) {
        throw new Error(`${res.error.type}: ${res.error.message}`);
      }
      return { ok: true, data: res.data };
    }

    // Handle EventBridge pitch.approved event to start a build idempotently
    const eb = event as PitchApprovedEvent;
    if (eb["detail-type"] === "pitch.approved" && eb.detail?.channelId && eb.detail?.pitchId) {
      const ctx: RequestContext = {
        requestId: `eb-${eb.detail.pitchId}`,
        ownerId: eb.detail.ownerId ?? "system",
        stage,
      };
      const res = await invoker.call("application", "production.command.startBuild", eb.detail, ctx);
      if (!res.ok) {
        logger.error(new Error(res.error.message), { op: "production.command.startBuild", type: res.error.type });
      }
      return toHttpResponse(res.ok ? StatusCodes.OK : StatusCodes.BAD_GATEWAY, res.ok ? "Build triggered" : res.error.message, res.ok ? res.data : null);
    }

    const httpEvent = event as APIGatewayProxyEventV2WithJWTAuthorizer;
    const method = httpEvent.requestContext.http.method.toUpperCase();
    const path = httpEvent.requestContext.http.path;

    // Require valid JWT and ADMIN group on every route
    const auth = requireAdmin(httpEvent);
    if (!auth.ok) return auth.response;

    const ctx: RequestContext = {
      requestId: httpEvent.requestContext.requestId,
      ownerId: auth.claims.ownerId,
      stage,
      callerIp: httpEvent.requestContext.http.sourceIp,
    };

    try {
      if (method === "GET" && path === "/videos") {
        const q = httpEvent.queryStringParameters ?? {};
        const res = await invoker.call("application", "production.query.list", { channelId: q.channelId, status: q.status }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Videos retrieved", res.data);
      }

      if (method === "GET" && path === "/costs") {
        const q = httpEvent.queryStringParameters ?? {};
        const res = await invoker.call("application", "production.query.costs", { channelId: q.channelId, from: q.from, to: q.to }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Costs retrieved", res.data);
      }

      if (method === "GET" && path === "/render/fleet") {
        const res = await invoker.call("application", "production.query.fleet", {}, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Render fleet status retrieved", res.data);
      }

      const retryMatch = path.match(/^\/videos\/([^/]+)\/retry$/);
      if (method === "POST" && retryMatch) {
        const res = await invoker.call("application", "production.command.retry", { id: retryMatch[1] }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.ACCEPTED, "Video retry started", res.data);
      }

      const approveMatch = path.match(/^\/videos\/([^/]+)\/approve$/);
      if (method === "POST" && approveMatch) {
        const body = httpEvent.body ? (JSON.parse(httpEvent.body) as Record<string, unknown>) : {};
        const res = await invoker.call("application", "production.command.approve", { id: approveMatch[1], ...body }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Video approved", res.data);
      }

      const changesMatch = path.match(/^\/videos\/([^/]+)\/changes$/);
      if (method === "POST" && changesMatch) {
        const body = httpEvent.body ? (JSON.parse(httpEvent.body) as Record<string, unknown>) : {};
        const res = await invoker.call("application", "production.command.requestChanges", { id: changesMatch[1], ...body }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Changes processed", res.data);
      }

      const rejectMatch = path.match(/^\/videos\/([^/]+)\/reject$/);
      if (method === "POST" && rejectMatch) {
        const body = httpEvent.body ? (JSON.parse(httpEvent.body) as Record<string, unknown>) : {};
        const res = await invoker.call("application", "production.command.reject", { id: rejectMatch[1], ...body }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Video rejected", res.data);
      }

      const publishMatch = path.match(/^\/videos\/([^/]+)\/mark-published$/);
      if (method === "POST" && publishMatch) {
        const body = httpEvent.body ? (JSON.parse(httpEvent.body) as Record<string, unknown>) : {};
        const res = await invoker.call("application", "production.command.markPublished", { id: publishMatch[1], ...body }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Video marked published", res.data);
      }

      const idMatch = path.match(/^\/videos\/([^/]+)$/);
      if (method === "GET" && idMatch) {
        const res = await invoker.call("application", "production.query.get", { id: idMatch[1] }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Video retrieved", res.data);
      }

      return toHttpResponse(StatusCodes.NOT_FOUND, "Route not found", null);
    } catch (error) {
      logger.error(error, { method, path, requestId: ctx.requestId });
      return toHttpResponse(StatusCodes.INTERNAL_SERVER_ERROR, "Internal server error", null);
    }
  };
}
