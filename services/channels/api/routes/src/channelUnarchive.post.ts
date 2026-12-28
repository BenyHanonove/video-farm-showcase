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
import { ChannelDtoSchema, ChannelStatusRequestSchema } from "@vf/channels/domain/channel/channel.schema";

// POST /channels/:id/unarchive — bring an archived channel back
export const unarchiveChannelPostRoute: RouteDefinition = {
  method: "POST",
  path: "/channels/:id/unarchive",
  async handler({ event, params, invoker, ctx }) {
    const id = pathId(params.id);
    if (!id) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const dto = parseInputDto(ChannelStatusRequestSchema, parsed.data, "ChannelStatusRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call(
      "application",
      "channels.command.unarchive",
      mergePathParams(dto.data as JsonObject, { id }),
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(ChannelDtoSchema, res.data as z.input<typeof ChannelDtoSchema>, "ChannelDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Channel unarchived", out.data);
  },
};
