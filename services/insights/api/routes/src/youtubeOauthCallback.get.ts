// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Shared request context type
import type { RequestContext } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, type RouteDefinition } from "@vf/runtime";

// GET /youtube/oauth/callback — public single-use OAuth callback route
export const youtubeOauthCallbackGetRoute: RouteDefinition = {
  method: "GET",
  path: "/youtube/oauth/callback",
  auth: false,
  async handler({ event, query, invoker, stage }) {
    // Public callback: ownerId is resolved inside completeLink from the consumed single-use OAuth state
    const ctx: RequestContext = {
      requestId: event.requestContext.requestId,
      ownerId: "",
      stage,
    };
    const res = await invoker.call(
      "application",
      "insights.command.completeLink",
      { code: query.code, state: query.state },
      ctx,
    );
    if (!res.ok) return layerErrorToHttp(res);

    return {
      statusCode: StatusCodes.OK,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: "<html><body><h1>YouTube linked</h1><p>You can close this tab.</p></body></html>",
    };
  },
};
