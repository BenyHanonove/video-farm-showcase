// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// GET /models — list available AI models
export const listModelsGetRoute: RouteDefinition = {
  method: "GET",
  path: "/models",
  async handler({ query, invoker, ctx }) {
    const res = await invoker.call("application", "channels.query.listModels", { output: query.output }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    return toHttpResponse(StatusCodes.OK, "Models retrieved", res.data);
  },
};
