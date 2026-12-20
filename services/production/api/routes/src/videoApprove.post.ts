// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Production DTO contracts
import { ApproveRejectVideoRequestSchema, VideoDtoSchema } from "@vf/production/domain/production.contract";

// POST /videos/:id/approve — approve a finished video
export const videoApprovePostRoute: RouteDefinition = {
  method: "POST",
  path: "/videos/:id/approve",
  async handler({ event, params, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);

    const dto = parseInputDto(ApproveRejectVideoRequestSchema, parsed.data, "ApproveRejectVideoRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call(
      "application",
      "production.command.approve",
      { id: params.id, ...dto.data },
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(VideoDtoSchema, res.data as z.input<typeof VideoDtoSchema>, "VideoDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Video approved", out.data);
  },
};
