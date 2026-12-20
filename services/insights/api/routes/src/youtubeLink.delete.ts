// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Shared DTO validation helper
import { parseInputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Insights DTO contracts
import { LinkYoutubeRequestSchema } from "@vf/insights/domain/insights.contract";

// DELETE /channels/:channelId/youtube/link — unlink YouTube channel
export const youtubeLinkDeleteRoute: RouteDefinition = {
  method: "DELETE",
  path: "/channels/:channelId/youtube/link",
  async handler({ params, invoker, ctx }) {
    const dto = parseInputDto(LinkYoutubeRequestSchema, { channelId: params.channelId }, "LinkYoutubeRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "insights.command.unlink", dto.data, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    return toHttpResponse(StatusCodes.OK, "YouTube channel unlinked", res.data);
  },
};
