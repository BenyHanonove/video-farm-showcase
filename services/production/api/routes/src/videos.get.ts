// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Production DTO contracts
import { VideoDtoSchema } from "@vf/production/domain/production.contract";

const VideoDtoListSchema = z.array(VideoDtoSchema);

// GET /videos — list videos with optional filters
export const videosGetRoute: RouteDefinition = {
  method: "GET",
  path: "/videos",
  async handler({ query, invoker, ctx }) {
    const res = await invoker.call(
      "application",
      "production.query.list",
      { channelId: query.channelId, status: query.status },
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      VideoDtoListSchema,
      res.data as z.input<typeof VideoDtoListSchema>,
      "VideoDto[]",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Videos retrieved", out.data);
  },
};
