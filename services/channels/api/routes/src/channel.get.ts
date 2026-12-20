// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, pathId, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Channels DTO contracts
import { ChannelDtoSchema } from "@vf/channels/domain/channel/channel.schema";

// GET /channels/:id — retrieve a single channel
export const getChannelGetRoute: RouteDefinition = {
  method: "GET",
  path: "/channels/:id",
  async handler({ params, invoker, ctx }) {
    const id = pathId(params.id);
    if (!id) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const res = await invoker.call("application", "channels.query.get", { id }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(ChannelDtoSchema, res.data as z.input<typeof ChannelDtoSchema>, "ChannelDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Channel retrieved", out.data);
  },
};
