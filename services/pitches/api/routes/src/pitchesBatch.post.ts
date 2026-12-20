// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Pitches DTO contracts
import {
  BatchPitchesRequestSchema,
  BatchPitchesResponseSchema,
} from "@vf/pitches/domain/pitches.contract";

// POST /pitches/batch — batch approve, reject, or comment on up to 20 pitches
export const pitchesBatchPostRoute: RouteDefinition = {
  method: "POST",
  path: "/pitches/batch",
  async handler({ event, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const dto = parseInputDto(BatchPitchesRequestSchema, parsed.data, "BatchPitchesRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "pitches.command.batch", dto.data, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      BatchPitchesResponseSchema,
      res.data as z.input<typeof BatchPitchesResponseSchema>,
      "BatchPitchesResponse",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Batch processed", out.data);
  },
};
