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

// Pitches DTO contracts
import { CreatePitchRequestSchema, PitchDtoSchema } from "@vf/pitches/domain/pitches.contract";

// POST /channels/:channelId/pitches — create an owner-written pitch
export const pitchesPostRoute: RouteDefinition = {
  method: "POST",
  path: "/channels/:channelId/pitches",
  async handler({ event, params, invoker, ctx }) {
    const channelId = pathId(params.channelId);
    if (!channelId) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const dto = parseInputDto(CreatePitchRequestSchema, parsed.data, "CreatePitchRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call(
      "application",
      "pitches.command.create",
      mergePathParams(dto.data as JsonObject, { channelId }),
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(PitchDtoSchema, res.data as z.input<typeof PitchDtoSchema>, "PitchDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.CREATED, "Pitch created", out.data);
  },
};
