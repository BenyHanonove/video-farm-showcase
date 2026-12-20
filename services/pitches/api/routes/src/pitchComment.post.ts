// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Pitches DTO contracts
import { CommentPitchRequestSchema, PitchDtoSchema } from "@vf/pitches/domain/pitches.contract";

// POST /pitches/:id/comment — start async pitch revision
export const pitchCommentPostRoute: RouteDefinition = {
  method: "POST",
  path: "/pitches/:id/comment",
  async handler({ event, params, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);

    const dto = parseInputDto(CommentPitchRequestSchema, parsed.data, "CommentPitchRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call(
      "application",
      "pitches.command.comment",
      { id: params.id, ...dto.data },
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(PitchDtoSchema, res.data as z.input<typeof PitchDtoSchema>, "PitchDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.ACCEPTED, "Pitch revision started", out.data);
  },
};
