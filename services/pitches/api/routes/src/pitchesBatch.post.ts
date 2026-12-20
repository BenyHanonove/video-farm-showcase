// External HTTP status codes
import { StatusCodes } from "http-status-codes";

// Shared DTO validation helper
import { parseInputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Pitches DTO contracts
import { BatchPitchesRequestSchema } from "@vf/pitches/domain/pitches.contract";

// POST /pitches/batch — batch approve or reject pitches
export const pitchesBatchPostRoute: RouteDefinition = {
  method: "POST",
  path: "/pitches/batch",
  async handler({ event, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid JSON body", null);

    const dto = parseInputDto(BatchPitchesRequestSchema, parsed.data, "BatchPitchesRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "pitches.command.batch", dto.data, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    return toHttpResponse(StatusCodes.OK, "Batch processed", res.data);
  },
};
