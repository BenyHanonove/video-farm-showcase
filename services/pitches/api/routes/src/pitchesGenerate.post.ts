// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Shared DTO validation helper
import { parseInputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Pitches DTO contracts
import { GeneratePitchesRequestSchema } from "@vf/pitches/domain/pitches.contract";

// POST /channels/:channelId/pitches/generate — start async pitch generation
export const pitchesGeneratePostRoute: RouteDefinition = {
  method: "POST",
  path: "/channels/:channelId/pitches/generate",
  async handler({ event, params, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);

    const dto = parseInputDto(GeneratePitchesRequestSchema, parsed.data, "GeneratePitchesRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call(
      "application",
      "pitches.command.generate",
      { channelId: params.channelId, ...dto.data },
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    return toHttpResponse(StatusCodes.ACCEPTED, "Pitch generation started", res.data);
  },
};
