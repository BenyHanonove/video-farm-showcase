// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Channels DTO contracts
import { UserSettingsDtoSchema } from "@vf/channels/domain/user/user.schema";

// GET /me/models — get the caller's active models
export const getUserModelsGetRoute: RouteDefinition = {
  method: "GET",
  path: "/me/models",
  async handler({ invoker, ctx }) {
    const res = await invoker.call("application", "channels.query.userModels", {}, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      UserSettingsDtoSchema,
      res.data as z.input<typeof UserSettingsDtoSchema>,
      "UserSettingsDto",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Active models retrieved", out.data);
  },
};
