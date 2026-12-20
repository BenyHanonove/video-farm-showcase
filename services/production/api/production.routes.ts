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
  parseJsonValue,
  validateOutputDto,
  type Invoker,
  type JsonObject,
  type JsonValue,
  type RequestContext,
  type Stage,
} from "@vf/shared";

// Runtime auth guard and HTTP response helpers
import { layerErrorToHttp, RolesGuard, toHttpResponse } from "@vf/runtime";

// Production DTO contracts
import {
  ApproveRejectVideoRequestSchema,
  ChangesRequestSchema,
  MarkPublishedRequestSchema,
  RetryVideoRequestSchema,
  VideoDtoSchema,
} from "@vf/production/domain/production.contract";

const VideoDtoListSchema = z.array(VideoDtoSchema);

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
  payload?: JsonValue;
  ctx?: RequestContext;
}

export type ProductionApiEvent =
  | APIGatewayProxyEventV2WithJWTAuthorizer
  | PitchApprovedEvent
  | StepTaskEvent;

function isStepTaskEvent(event: ProductionApiEvent): event is StepTaskEvent & { op: string; ctx: RequestContext } {
  return "op" in event && typeof event.op === "string" && event.op.startsWith("production.step.") && Boolean(event.ctx);
}

function isPitchApprovedEvent(
  event: ProductionApiEvent,
): event is PitchApprovedEvent & { "detail-type": "pitch.approved"; detail: NonNullable<PitchApprovedEvent["detail"]> } {
  return (
    "detail-type" in event &&
    event["detail-type"] === "pitch.approved" &&
    Boolean(event.detail?.channelId && event.detail?.pitchId)
  );
}

function isHttpEvent(event: ProductionApiEvent): event is APIGatewayProxyEventV2WithJWTAuthorizer {
  return "requestContext" in event && Boolean(event.requestContext?.http);
}

// Safely parse a JSON HTTP request body
function parseJsonBody(body?: string): { ok: true; data: JsonObject } | { ok: false } {
  if (!body) return { ok: true, data: {} };
  try {
    const parsed = parseJsonValue(body);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { ok: false };
    return { ok: true, data: parsed };
  } catch {
    return { ok: false };
  }
}

// Create API layer handler accepting HTTP, EventBridge pitch.approved, and Step Functions tasks
export function createProductionApiHandler(invoker: Invoker, stage: Stage) {
  return async (
    event: ProductionApiEvent,
  ): Promise<APIGatewayProxyStructuredResultV2 | JsonObject> => {
    // Handle Step Functions task invocations
    if (isStepTaskEvent(event)) {
      const res = await invoker.call<JsonValue>("application", event.op, event.payload ?? {}, event.ctx);
      if (!res.ok) {
        throw new Error(`${res.error.type}: ${res.error.message}`);
      }
      return { ok: true, data: res.data };
    }

    // Handle EventBridge pitch.approved event to start a build idempotently
    if (isPitchApprovedEvent(event)) {
      const ctx: RequestContext = {
        requestId: `eb-${event.detail.pitchId}`,
        ownerId: event.detail.ownerId ?? "system",
        stage,
      };
      const res = await invoker.call("application", "production.command.startBuild", event.detail, ctx);
      if (!res.ok) {
        logger.error(new Error(res.error.message), { op: "production.command.startBuild", type: res.error.type });
      }
      return toHttpResponse(res.ok ? StatusCodes.OK : StatusCodes.BAD_GATEWAY, res.ok ? "Build triggered" : res.error.message, res.ok ? res.data : null);
    }

    if (!isHttpEvent(event)) {
      return toHttpResponse(StatusCodes.BAD_REQUEST, "Unsupported event shape", null);
    }

    const httpEvent = event;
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
        const out = validateOutputDto(
          VideoDtoListSchema,
          res.data as z.input<typeof VideoDtoListSchema>,
          "VideoDto[]",
        );
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Videos retrieved", out.data);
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
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(RetryVideoRequestSchema, parsed.data, "RetryVideoRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "production.command.retry", { id: retryMatch[1], ...dto.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.ACCEPTED, "Video retry started", res.data);
      }

      const approveMatch = path.match(/^\/videos\/([^/]+)\/approve$/);
      if (method === "POST" && approveMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(ApproveRejectVideoRequestSchema, parsed.data, "ApproveRejectVideoRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "production.command.approve", { id: approveMatch[1], ...dto.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(VideoDtoSchema, res.data as z.input<typeof VideoDtoSchema>, "VideoDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Video approved", out.data);
      }

      const changesMatch = path.match(/^\/videos\/([^/]+)\/changes$/);
      if (method === "POST" && changesMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(ChangesRequestSchema, parsed.data, "ChangesRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "production.command.requestChanges", { id: changesMatch[1], ...dto.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(VideoDtoSchema, res.data as z.input<typeof VideoDtoSchema>, "VideoDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Changes processed", out.data);
      }

      const rejectMatch = path.match(/^\/videos\/([^/]+)\/reject$/);
      if (method === "POST" && rejectMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(ApproveRejectVideoRequestSchema, parsed.data, "ApproveRejectVideoRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "production.command.reject", { id: rejectMatch[1], ...dto.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(VideoDtoSchema, res.data as z.input<typeof VideoDtoSchema>, "VideoDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Video rejected", out.data);
      }

      const publishMatch = path.match(/^\/videos\/([^/]+)\/mark-published$/);
      if (method === "POST" && publishMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(MarkPublishedRequestSchema, parsed.data, "MarkPublishedRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "production.command.markPublished", { id: publishMatch[1], ...dto.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(VideoDtoSchema, res.data as z.input<typeof VideoDtoSchema>, "VideoDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Video marked published", out.data);
      }

      const idMatch = path.match(/^\/videos\/([^/]+)$/);
      if (method === "GET" && idMatch) {
        const res = await invoker.call("application", "production.query.get", { id: idMatch[1] }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(VideoDtoSchema, res.data as z.input<typeof VideoDtoSchema>, "VideoDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Video retrieved", out.data);
      }

      return toHttpResponse(StatusCodes.NOT_FOUND, "Route not found", null);
    } catch (error) {
      logger.error(error instanceof Error ? error : new Error(String(error)), { method, path, requestId: ctx.requestId });
      return toHttpResponse(StatusCodes.INTERNAL_SERVER_ERROR, "Internal server error", null);
    }
  };
}
