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

// Art style DTO contracts
import { ArtStyleDtoSchema, UpdateArtStyleRequestSchema } from "@vf/channels/domain/artStyle/artStyle.schema";

// PATCH /art-styles/:id — edit a style
export const updateArtStylePatchRoute: RouteDefinition = {
  method: "PATCH",
  path: "/art-styles/:id",
  async handler({ event, params, invoker, ctx }) {
    const id = pathId(params.id);
    if (!id) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const dto = parseInputDto(UpdateArtStyleRequestSchema, parsed.data, "UpdateArtStyleRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call(
      "application",
      "channels.command.updateArtStyle",
      mergePathParams(dto.data as JsonObject, { id }),
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(ArtStyleDtoSchema, res.data as z.input<typeof ArtStyleDtoSchema>, "ArtStyleDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Art style updated", out.data);
  },
};
