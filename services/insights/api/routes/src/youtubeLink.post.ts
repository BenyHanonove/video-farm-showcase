// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Shared DTO validation helper
import { parseInputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Insights DTO contracts
import { LinkYoutubeRequestSchema } from "@vf/insights/domain/insights.contract";

// POST /channels/:channelId/youtube/link — create YouTube OAuth link URL
export const youtubeLinkPostRoute: RouteDefinition = {
  method: "POST",
  path: "/channels/:channelId/youtube/link",
  async handler({ params, invoker, ctx }) {
    const dto = parseInputDto(LinkYoutubeRequestSchema, { channelId: params.channelId }, "LinkYoutubeRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "insights.command.startLink", dto.data, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    return toHttpResponse(StatusCodes.OK, "OAuth link URL created", res.data);
  },
};
