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

// Pitches DTO contracts
import {
  ApproveRejectPitchRequestSchema,
  BatchPitchesRequestSchema,
  CommentPitchRequestSchema,
  GeneratePitchesRequestSchema,
  PitchDtoSchema,
} from "@vf/pitches/domain/contracts";

const PitchDtoListSchema = z.array(PitchDtoSchema);

// Only the ADMIN group may call protected routes
const requireAdmin = RolesGuard(["ADMIN"]);

interface JobEventEnvelope {
  source?: string;
  "detail-type"?: string;
  detail?: {
    op: string;
    payload: unknown;
    ctx: RequestContext;
  };
}

type JsonObject = Record<string, string | number | boolean | null | undefined | object>;

// Safely parse a JSON HTTP request body
function parseJsonBody(body?: string): { ok: true; data: JsonObject } | { ok: false } {
  if (!body) return { ok: true, data: {} };
  try {
    const parsed = JSON.parse(body) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { ok: false };
    return { ok: true, data: parsed as JsonObject };
  } catch {
    return { ok: false };
  }
}

// Create API layer handler for pitches HTTP routes and EventBridge async jobs
export function createPitchesApiHandler(invoker: Invoker, stage: Stage) {
  return async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer | JobEventEnvelope,
  ): Promise<APIGatewayProxyStructuredResultV2> => {
    // Handle async EventBridge job invocations trusted via IAM
    const job = event as JobEventEnvelope;
    if (job["detail-type"] === "pitches.job.requested" && job.detail?.op && job.detail?.ctx) {
      const res = await invoker.call("application", job.detail.op, job.detail.payload as object, job.detail.ctx);
      if (!res.ok) {
        logger.error(new Error(res.error.message), { op: job.detail.op, type: res.error.type });
      }
      return toHttpResponse(res.ok ? StatusCodes.OK : StatusCodes.BAD_GATEWAY, res.ok ? "Job completed" : res.error.message, null);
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
      const genMatch = path.match(/^\/channels\/([^/]+)\/pitches\/generate$/);
      if (method === "POST" && genMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(GeneratePitchesRequestSchema, parsed.data, "GeneratePitchesRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "pitches.command.generate", { channelId: genMatch[1], ...dto.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.ACCEPTED, "Pitch generation started", res.data);
      }

      if (method === "GET" && path === "/pitches") {
        const q = httpEvent.queryStringParameters ?? {};
        const limit = q.limit ? Number(q.limit) : undefined;
        const res = await invoker.call("application", "pitches.query.list", { status: q.status, channelId: q.channelId, limit }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(
          PitchDtoListSchema,
          res.data as z.input<typeof PitchDtoListSchema>,
          "PitchDto[]",
        );
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Pitches retrieved", out.data);
      }

      if (method === "POST" && path === "/pitches/batch") {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(BatchPitchesRequestSchema, parsed.data, "BatchPitchesRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "pitches.command.batch", dto.data, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        return toHttpResponse(StatusCodes.OK, "Batch processed", res.data);
      }

      const commentMatch = path.match(/^\/pitches\/([^/]+)\/comment$/);
      if (method === "POST" && commentMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(CommentPitchRequestSchema, parsed.data, "CommentPitchRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "pitches.command.comment", { id: commentMatch[1], ...dto.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(PitchDtoSchema, res.data as z.input<typeof PitchDtoSchema>, "PitchDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.ACCEPTED, "Pitch revision started", out.data);
      }

      const approveMatch = path.match(/^\/pitches\/([^/]+)\/approve$/);
      if (method === "POST" && approveMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(ApproveRejectPitchRequestSchema, parsed.data, "ApproveRejectPitchRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "pitches.command.approve", { id: approveMatch[1], ...dto.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(PitchDtoSchema, res.data as z.input<typeof PitchDtoSchema>, "PitchDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Pitch approved", out.data);
      }

      const rejectMatch = path.match(/^\/pitches\/([^/]+)\/reject$/);
      if (method === "POST" && rejectMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(ApproveRejectPitchRequestSchema, parsed.data, "ApproveRejectPitchRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "pitches.command.reject", { id: rejectMatch[1], ...dto.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(PitchDtoSchema, res.data as z.input<typeof PitchDtoSchema>, "PitchDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Pitch rejected", out.data);
      }

      const idMatch = path.match(/^\/pitches\/([^/]+)$/);
      if (method === "GET" && idMatch) {
        const res = await invoker.call("application", "pitches.query.get", { id: idMatch[1] }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(PitchDtoSchema, res.data as z.input<typeof PitchDtoSchema>, "PitchDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Pitch retrieved", out.data);
      }

      return toHttpResponse(StatusCodes.NOT_FOUND, "Route not found", null);
    } catch (error) {
      logger.error(error instanceof Error ? error : new Error(String(error)), { method, path, requestId: ctx.requestId });
      return toHttpResponse(StatusCodes.INTERNAL_SERVER_ERROR, "Internal server error", null);
    }
  };
}
