// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto, type JsonObject } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Channels DTO contracts
import { SelectModelsRequestSchema, UserSettingsDtoSchema } from "@vf/channels/domain/user/user.schema";

// PUT /me/models — select the caller's active models
export const selectUserModelsPutRoute: RouteDefinition = {
  method: "PUT",
  path: "/me/models",
  async handler({ event, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const dto = parseInputDto(SelectModelsRequestSchema, parsed.data, "SelectModelsRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "channels.command.selectModels", dto.data as JsonObject, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      UserSettingsDtoSchema,
      res.data as z.input<typeof UserSettingsDtoSchema>,
      "UserSettingsDto",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Active models saved", out.data);
  },
};
