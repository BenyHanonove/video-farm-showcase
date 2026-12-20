// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto, type JsonObject } from "@vf/shared";

// Runtime HTTP helpers
import {
  layerErrorToHttp,
  mergePathParams,
  parseJsonBody,
  pathId,
  toHttpResponse,
  type RouteDefinition,
} from "@vf/runtime";

// Channels DTO contracts
import { ModelSettingDtoSchema, SetModelRequestSchema } from "@vf/channels/domain/model/model.schema";

// PUT /channels/:id/models/:step — save model setting for a pipeline step
export const setChannelModelPutRoute: RouteDefinition = {
  method: "PUT",
  path: "/channels/:id/models/:step",
  async handler({ event, params, invoker, ctx }) {
    const id = pathId(params.id);
    if (!id) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const dto = parseInputDto(SetModelRequestSchema, parsed.data, "SetModelRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call(
      "application",
      "channels.command.setModel",
      mergePathParams(dto.data as JsonObject, { channelId: id, step: params.step ?? "" }),
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      ModelSettingDtoSchema,
      res.data as z.input<typeof ModelSettingDtoSchema>,
      "ModelSettingDto",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Model setting saved", out.data);
  },
};
