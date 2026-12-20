// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Production DTO contracts
import { VideoDtoSchema } from "@vf/production/domain/production.contract";

// GET /videos/:id — retrieve a single video
export const videoGetRoute: RouteDefinition = {
  method: "GET",
  path: "/videos/:id",
  async handler({ params, invoker, ctx }) {
    const res = await invoker.call("application", "production.query.get", { id: params.id }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(VideoDtoSchema, res.data as z.input<typeof VideoDtoSchema>, "VideoDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Video retrieved", out.data);
  },
};
