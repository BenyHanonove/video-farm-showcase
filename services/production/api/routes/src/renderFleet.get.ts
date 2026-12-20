// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// GET /render/fleet — retrieve render fleet status
export const renderFleetGetRoute: RouteDefinition = {
  method: "GET",
  path: "/render/fleet",
  async handler({ invoker, ctx }) {
    const res = await invoker.call("application", "production.query.fleet", {}, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    return toHttpResponse(StatusCodes.OK, "Render fleet status retrieved", res.data);
  },
};
