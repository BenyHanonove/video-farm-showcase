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

// Channels DTO contracts
import {
  ApproveBibleRequestSchema,
  ChannelDtoSchema,
  CreateChannelRequestSchema,
  GenerateBibleRequestSchema,
  ModelSettingDtoSchema,
  ReviseBibleRequestSchema,
  SetModelRequestSchema,
  UpdateBibleRequestSchema,
} from "@vf/channels/domain/contracts";

const ChannelDtoListSchema = z.array(ChannelDtoSchema);
const ModelSettingDtoListSchema = z.array(ModelSettingDtoSchema);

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

// Create the API layer handler accepting both HTTP requests and EventBridge async jobs
export function createChannelsApiHandler(invoker: Invoker, stage: Stage) {
  return async (
    event: APIGatewayProxyEventV2WithJWTAuthorizer | JobEventEnvelope,
  ): Promise<APIGatewayProxyStructuredResultV2> => {
    // Handle async EventBridge job invocations trusted via IAM
    const job = event as JobEventEnvelope;
    if (job["detail-type"] === "channels.job.requested" && job.detail?.op && job.detail?.ctx) {
      const res = await invoker.call("application", job.detail.op, job.detail.payload as object, job.detail.ctx);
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
        const dto = parseInputDto(CreateChannelRequestSchema, parsed.data, "CreateChannelRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "channels.command.create", dto.data, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(ChannelDtoSchema, res.data as z.input<typeof ChannelDtoSchema>, "ChannelDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.CREATED, "Channel created", out.data);
      }

      if (method === "GET" && path === "/channels") {
        const res = await invoker.call("application", "channels.query.list", {}, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(
          ChannelDtoListSchema,
          res.data as z.input<typeof ChannelDtoListSchema>,
          "ChannelDto[]",
        );
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Channels retrieved", out.data);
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
        const out = validateOutputDto(ChannelDtoSchema, res.data as z.input<typeof ChannelDtoSchema>, "ChannelDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Channel retrieved", out.data);
      }

      const genMatch = path.match(/^\/channels\/([^/]+)\/bible\/generate$/);
      if (method === "POST" && genMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(GenerateBibleRequestSchema, parsed.data, "GenerateBibleRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "channels.command.generateBible", { id: genMatch[1], ...dto.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(ChannelDtoSchema, res.data as z.input<typeof ChannelDtoSchema>, "ChannelDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.ACCEPTED, "Bible generation started", out.data);
      }

      const commentMatch = path.match(/^\/channels\/([^/]+)\/bible\/comment$/);
      if (method === "POST" && commentMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(ReviseBibleRequestSchema, parsed.data, "ReviseBibleRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "channels.command.reviseBible", { id: commentMatch[1], ...dto.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(ChannelDtoSchema, res.data as z.input<typeof ChannelDtoSchema>, "ChannelDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.ACCEPTED, "Bible revision started", out.data);
      }

      const editBibleMatch = path.match(/^\/channels\/([^/]+)\/bible$/);
      if (method === "PUT" && editBibleMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(UpdateBibleRequestSchema, parsed.data, "UpdateBibleRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "channels.command.editBible", { id: editBibleMatch[1], ...dto.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(ChannelDtoSchema, res.data as z.input<typeof ChannelDtoSchema>, "ChannelDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Bible updated", out.data);
      }

      const approveMatch = path.match(/^\/channels\/([^/]+)\/bible\/approve$/);
      if (method === "POST" && approveMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(ApproveBibleRequestSchema, parsed.data, "ApproveBibleRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "channels.command.approveBible", { id: approveMatch[1], ...dto.data }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(ChannelDtoSchema, res.data as z.input<typeof ChannelDtoSchema>, "ChannelDto");
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Bible approved", out.data);
      }

      const setModelMatch = path.match(/^\/channels\/([^/]+)\/models\/([^/]+)$/);
      if (method === "PUT" && setModelMatch) {
        const parsed = parseJsonBody(httpEvent.body);
        if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);
        const dto = parseInputDto(SetModelRequestSchema, parsed.data, "SetModelRequest");
        if (!dto.ok) return layerErrorToHttp(dto);
        const res = await invoker.call("application", "channels.command.setModel", {
          channelId: setModelMatch[1],
          step: setModelMatch[2],
          ...dto.data,
        }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(
          ModelSettingDtoSchema,
          res.data as z.input<typeof ModelSettingDtoSchema>,
          "ModelSettingDto",
        );
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Model setting saved", out.data);
      }

      const modelsMatch = path.match(/^\/channels\/([^/]+)\/models$/);
      if (method === "GET" && modelsMatch) {
        const res = await invoker.call("application", "channels.query.models", { channelId: modelsMatch[1] }, ctx);
        if (!res.ok) return layerErrorToHttp(res);
        const out = validateOutputDto(
          ModelSettingDtoListSchema,
          res.data as z.input<typeof ModelSettingDtoListSchema>,
          "ModelSettingDto[]",
        );
        if (!out.ok) return layerErrorToHttp(out);
        return toHttpResponse(StatusCodes.OK, "Channel models retrieved", out.data);
      }

      return toHttpResponse(StatusCodes.NOT_FOUND, "Route not found", null);
    } catch (error) {
      logger.error(error instanceof Error ? error : new Error(String(error)), { method, path, requestId: ctx.requestId });
      return toHttpResponse(StatusCodes.INTERNAL_SERVER_ERROR, "Internal server error", null);
    }
  };
}
