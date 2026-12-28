// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Production DTO contracts
import { ArchiveAcceptedDtoSchema } from "@vf/production/domain/production.contract";

// Validated path id
import { videoIdFromPath } from "@vf/production/api/routes/src/videoPath.helper";

// POST /videos/:id/archive — copy a finished video to Drive in the background
export const videoArchivePostRoute: RouteDefinition = {
  method: "POST",
  path: "/videos/:id/archive",
  async handler({ params, invoker, ctx }) {
    const vid = videoIdFromPath(params.id);
    if (!vid.ok) return vid.response;

    const res = await invoker.call("application", "production.command.archive", { id: vid.id }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(ArchiveAcceptedDtoSchema, res.data as z.input<typeof ArchiveAcceptedDtoSchema>, "ArchiveAcceptedDto");
    if (!out.ok) return layerErrorToHttp(out);
    return toHttpResponse(StatusCodes.ACCEPTED, "Archive started", out.data);
  },
};
