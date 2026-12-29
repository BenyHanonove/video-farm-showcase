// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Runtime HTTP helpers
import { toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Public health check touches no downstream layers
export const healthGetRoute: RouteDefinition = {
  method: "GET",
  path: "/channels/health",
  auth: false,
  async handler({ stage }) {
    return toHttpResponse(StatusCodes.OK, "ok", { status: "ok", stage });
  },
};
