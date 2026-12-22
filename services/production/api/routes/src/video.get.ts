// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Production DTO contracts
import { VideoDtoSchema } from "@vf/production/domain/production.contract";

// Validated path id
import { videoIdFromPath } from "@vf/production/api/routes/src/videoPath.helper";

// GET /videos/:id — retrieve a single video
export const videoGetRoute: RouteDefinition = {
  method: "GET",
  path: "/videos/:id",
  async handler({ params, invoker, ctx }) {
    const vid = videoIdFromPath(params.id);
    if (!vid.ok) return vid.response;
    const res = await invoker.call("application", "production.query.get", { id: vid.id }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(VideoDtoSchema, res.data as z.input<typeof VideoDtoSchema>, "VideoDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Video retrieved", out.data);
  },
};
