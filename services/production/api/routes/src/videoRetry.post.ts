// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Shared DTO validation helper
import { parseInputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Production DTO contracts
import { RetryVideoRequestSchema } from "@vf/production/domain/production.contract";

// POST /videos/:id/retry — retry a failed video build
export const videoRetryPostRoute: RouteDefinition = {
  method: "POST",
  path: "/videos/:id/retry",
  async handler({ event, params, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);

    const dto = parseInputDto(RetryVideoRequestSchema, parsed.data, "RetryVideoRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "production.command.retry", { id: params.id, ...dto.data }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    return toHttpResponse(StatusCodes.ACCEPTED, "Video retry started", res.data);
  },
};
