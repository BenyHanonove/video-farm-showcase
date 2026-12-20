// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// GET /costs — retrieve production costs summary
export const costsGetRoute: RouteDefinition = {
  method: "GET",
  path: "/costs",
  async handler({ query, invoker, ctx }) {
    const bounds: { from?: number; to?: number } = {};
    for (const key of ["from", "to"] as const) {
      const raw = query[key];
      if (raw === undefined) continue;
      if (!/^\d{1,15}$/.test(raw)) return toHttpResponse(StatusCodes.BAD_REQUEST, `Invalid ${key}`, null);
      bounds[key] = Number(raw);
    }
    const res = await invoker.call(
      "application",
      "production.query.costs",
      { channelId: query.channelId, ...bounds },
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    return toHttpResponse(StatusCodes.OK, "Costs retrieved", res.data);
  },
};
