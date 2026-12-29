// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Shared env keys and DTO validation helper
import { EnvKey, parseInputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// YouTube DTO contracts
import { LinkYoutubeRequestSchema } from "@vf/youtube/domain/insights.contract";

// POST /channels/:channelId/youtube/link — create YouTube OAuth link URL
export const youtubeLinkPostRoute: RouteDefinition = {
  method: "POST",
  path: "/channels/:channelId/youtube/link",
  async handler({ params, invoker, ctx }) {
    const dto = parseInputDto(LinkYoutubeRequestSchema, { channelId: params.channelId }, "LinkYoutubeRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    // Shared API URL comes from core's SSM parameter /vf/<stage>/api/url via API_URL
    const baseUrl = (process.env[EnvKey.ApiUrl] ?? "").trim().replace(/\/+$/, "");
    if (!baseUrl) {
      return toHttpResponse(StatusCodes.BAD_GATEWAY, "Shared API URL is not configured", null);
    }
    const redirectUri = `${baseUrl}/youtube/oauth/callback`;

    const res = await invoker.call(
      "application",
      "youtube.command.startLink",
      { channelId: dto.data.channelId, redirectUri },
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    return toHttpResponse(StatusCodes.OK, "OAuth link URL created", res.data);
  },
};
