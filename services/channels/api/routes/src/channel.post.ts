// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Channels DTO contracts
import { ChannelDtoSchema, CreateChannelRequestSchema } from "@vf/channels/domain/channel/channel.schema";

// POST /channels — create a new channel
export const createChannelPostRoute: RouteDefinition = {
  method: "POST",
  path: "/channels",
  async handler({ event, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);

    const dto = parseInputDto(CreateChannelRequestSchema, parsed.data, "CreateChannelRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "channels.command.create", dto.data, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(ChannelDtoSchema, res.data as z.input<typeof ChannelDtoSchema>, "ChannelDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.CREATED, "Channel created", out.data);
  },
};
