// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// AI DTO contracts
import { SelectionDtoSchema } from "@vf/ai/domain/user/user.schema";

// GET /me/models — get the caller's active models
export const getUserModelsGetRoute: RouteDefinition = {
  method: "GET",
  path: "/me/models",
  async handler({ invoker, ctx }) {
    const res = await invoker.call("application", "ai.query.userModels", {}, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      SelectionDtoSchema,
      res.data as z.input<typeof SelectionDtoSchema>,
      "SelectionDto",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Active models retrieved", out.data);
  },
};
