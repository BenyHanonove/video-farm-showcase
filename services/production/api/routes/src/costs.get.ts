// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// GET /costs — retrieve production costs summary
export const costsGetRoute: RouteDefinition = {
  method: "GET",
  path: "/costs",
  async handler({ query, invoker, ctx }) {
    const res = await invoker.call(
      "application",
      "production.query.costs",
      { channelId: query.channelId, from: query.from, to: query.to },
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    return toHttpResponse(StatusCodes.OK, "Costs retrieved", res.data);
  },
};
