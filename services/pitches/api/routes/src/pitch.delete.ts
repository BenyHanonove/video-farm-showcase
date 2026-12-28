// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Runtime HTTP helpers
import { layerErrorToHttp, pathId, requireTimestamp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// DELETE /pitches/:id?timestamp= — delete a pitch in review
export const pitchDeleteRoute: RouteDefinition = {
  method: "DELETE",
  path: "/pitches/:id",
  async handler({ params, query, invoker, ctx }) {
    const id = pathId(params.id);
    if (!id) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const ts = requireTimestamp(Number(query.timestamp));
    if (!ts.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, ts.message, null);

    const res = await invoker.call("application", "pitches.command.delete", { id, timestamp: ts.value }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    return toHttpResponse(StatusCodes.OK, "Pitch deleted", null);
  },
};
