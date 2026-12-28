// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Art style DTO contracts
import { ArtStyleDtoSchema, CreateArtStyleRequestSchema } from "@vf/channels/domain/artStyle/artStyle.schema";

// POST /art-styles — add a style to the library
export const createArtStylePostRoute: RouteDefinition = {
  method: "POST",
  path: "/art-styles",
  async handler({ event, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const dto = parseInputDto(CreateArtStyleRequestSchema, parsed.data, "CreateArtStyleRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "channels.command.createArtStyle", dto.data, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(ArtStyleDtoSchema, res.data as z.input<typeof ArtStyleDtoSchema>, "ArtStyleDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.CREATED, "Art style created", out.data);
  },
};
