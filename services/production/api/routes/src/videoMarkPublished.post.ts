// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Production DTO contracts
import { MarkPublishedRequestSchema, VideoDtoSchema } from "@vf/production/domain/production.contract";

// Validated path id
import { videoIdFromPath } from "@vf/production/api/routes/src/videoPath.helper";

// POST /videos/:id/mark-published — mark a video as published
export const videoMarkPublishedPostRoute: RouteDefinition = {
  method: "POST",
  path: "/videos/:id/mark-published",
  async handler({ event, params, invoker, ctx }) {
    const vid = videoIdFromPath(params.id);
    if (!vid.ok) return vid.response;
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);

    const dto = parseInputDto(MarkPublishedRequestSchema, parsed.data, "MarkPublishedRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call(
      "application",
      "production.command.markPublished",
      { id: vid.id, ...dto.data },
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(VideoDtoSchema, res.data as z.input<typeof VideoDtoSchema>, "VideoDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Video marked published", out.data);
  },
};
