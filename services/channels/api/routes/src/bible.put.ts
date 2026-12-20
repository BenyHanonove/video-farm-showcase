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
  requireTimestamp,
  toHttpResponse,
  type RouteDefinition,
} from "@vf/runtime";

// Channels DTO contracts
import { ChannelDtoSchema } from "@vf/channels/domain/channel/channel.schema";
import { UpdateBibleRequestSchema } from "@vf/channels/domain/bible/bible.schema";

// PUT /channels/:id/bible — manually update channel bible
export const updateBiblePutRoute: RouteDefinition = {
  method: "PUT",
  path: "/channels/:id/bible",
  async handler({ event, params, invoker, ctx }) {
    const id = pathId(params.id);
    if (!id) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const ts = requireTimestamp(parsed.data.timestamp);
    if (!ts.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, ts.message, null);

    const dto = parseInputDto(UpdateBibleRequestSchema, parsed.data, "UpdateBibleRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call(
      "application",
      "channels.command.editBible",
      mergePathParams(dto.data as JsonObject, { id }),
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(ChannelDtoSchema, res.data as z.input<typeof ChannelDtoSchema>, "ChannelDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Bible updated", out.data);
  },
};
