// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseLimit, pathId, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Production DTO contracts
import { VideoDtoSchema, VideoStatusSchema } from "@vf/production/domain/production.contract";

const VideoListResponseSchema = z
  .object({
    items: z.array(VideoDtoSchema),
    nextCursor: z.string().min(1).optional(),
  })
  .strict();

// GET /videos — list one page of videos with optional filters and cursor pagination
export const videosGetRoute: RouteDefinition = {
  method: "GET",
  path: "/videos",
  async handler({ query, invoker, ctx }) {
    const lim = parseLimit(query.limit, { default: 50, max: 100 });
    if (!lim.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, lim.message, null);

    let channelId: string | undefined;
    if (query.channelId !== undefined) {
      const validId = pathId(query.channelId);
      if (!validId) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid channelId", null);
      channelId = validId;
    }

    let status: string | undefined;
    if (query.status !== undefined) {
      const parsedStatus = VideoStatusSchema.safeParse(query.status);
      if (!parsedStatus.success) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid status", null);
      status = parsedStatus.data;
    }

    const res = await invoker.call(
      "application",
      "production.query.list",
      { channelId, status, limit: lim.value, cursor: query.cursor },
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      VideoListResponseSchema,
      res.data as z.input<typeof VideoListResponseSchema>,
      "VideoListResponse",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Videos retrieved", out.data);
  },
};
