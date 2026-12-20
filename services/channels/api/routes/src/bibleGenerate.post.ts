// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Channels DTO contracts
import { ChannelDtoSchema } from "@vf/channels/domain/channel/channel.schema";
import { GenerateBibleRequestSchema } from "@vf/channels/domain/bible/bible.schema";

// POST /channels/:id/bible/generate — start async bible generation
export const generateBiblePostRoute: RouteDefinition = {
  method: "POST",
  path: "/channels/:id/bible/generate",
  async handler({ event, params, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);

    const dto = parseInputDto(GenerateBibleRequestSchema, parsed.data, "GenerateBibleRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call(
      "application",
      "channels.command.generateBible",
      { id: params.id, ...dto.data },
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(ChannelDtoSchema, res.data as z.input<typeof ChannelDtoSchema>, "ChannelDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.ACCEPTED, "Bible generation started", out.data);
  },
};
