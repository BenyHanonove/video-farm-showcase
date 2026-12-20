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

// Pitches DTO contracts
import { ApproveRejectPitchRequestSchema, PitchDtoSchema } from "@vf/pitches/domain/pitches.contract";

// POST /pitches/:id/approve — approve a pitch
export const pitchApprovePostRoute: RouteDefinition = {
  method: "POST",
  path: "/pitches/:id/approve",
  async handler({ event, params, invoker, ctx }) {
    const id = pathId(params.id);
    if (!id) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const ts = requireTimestamp(parsed.data.timestamp);
    if (!ts.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, ts.message, null);

    const dto = parseInputDto(ApproveRejectPitchRequestSchema, parsed.data, "ApproveRejectPitchRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call(
      "application",
      "pitches.command.approve",
      mergePathParams(dto.data as JsonObject, { id }),
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(PitchDtoSchema, res.data as z.input<typeof PitchDtoSchema>, "PitchDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Pitch approved", out.data);
  },
};
