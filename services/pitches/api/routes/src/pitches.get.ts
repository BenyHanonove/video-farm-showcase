// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Pitches DTO contracts
import { PitchDtoSchema } from "@vf/pitches/domain/pitches.contract";

const PitchDtoListSchema = z.array(PitchDtoSchema);

// GET /pitches — list pitches with optional filters
export const pitchesGetRoute: RouteDefinition = {
  method: "GET",
  path: "/pitches",
  async handler({ query, invoker, ctx }) {
    const limit = query.limit ? Number(query.limit) : undefined;
    const res = await invoker.call(
      "application",
      "pitches.query.list",
      { status: query.status, channelId: query.channelId, limit },
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      PitchDtoListSchema,
      res.data as z.input<typeof PitchDtoListSchema>,
      "PitchDto[]",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Pitches retrieved", out.data);
  },
};
