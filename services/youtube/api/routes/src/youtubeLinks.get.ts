// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// YouTube DTO contracts
import { YoutubeLinksResponseSchema } from "@vf/youtube/domain/insights.contract";

// GET /youtube/links — list active YouTube channel links owned by the caller
export const youtubeLinksGetRoute: RouteDefinition = {
  method: "GET",
  path: "/youtube/links",
  async handler({ invoker, ctx }) {
    const res = await invoker.call("application", "youtube.query.links", {}, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      YoutubeLinksResponseSchema,
      res.data as z.input<typeof YoutubeLinksResponseSchema>,
      "YoutubeLinksResponse",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "YouTube links retrieved", out.data);
  },
};
