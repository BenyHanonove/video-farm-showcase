// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

// Shared DTO validation helpers
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, pathId, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Channels DTO contracts
import { ModelSettingDtoSchema } from "@vf/channels/domain/model/model.schema";

const ModelSettingDtoListSchema = z.array(ModelSettingDtoSchema);

// GET /channels/:id/models — list model settings for a channel
export const listChannelModelsGetRoute: RouteDefinition = {
  method: "GET",
  path: "/channels/:id/models",
  async handler({ params, invoker, ctx }) {
    const id = pathId(params.id);
    if (!id) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const res = await invoker.call("application", "channels.query.models", { channelId: id }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      ModelSettingDtoListSchema,
      res.data as z.input<typeof ModelSettingDtoListSchema>,
      "ModelSettingDto[]",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Channel models retrieved", out.data);
  },
};
