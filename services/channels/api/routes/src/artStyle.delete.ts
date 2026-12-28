// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Runtime HTTP helpers
import { layerErrorToHttp, pathId, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// DELETE /art-styles/:id — remove a style no channel uses
export const deleteArtStyleRoute: RouteDefinition = {
  method: "DELETE",
  path: "/art-styles/:id",
  async handler({ params, invoker, ctx }) {
    const id = pathId(params.id);
    if (!id) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const res = await invoker.call("application", "channels.command.deleteArtStyle", { id }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    return toHttpResponse(StatusCodes.OK, "Art style deleted", null);
  },
};
