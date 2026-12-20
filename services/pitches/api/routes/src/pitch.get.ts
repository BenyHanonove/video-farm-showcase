// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helper
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, pathId, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Pitches DTO contracts
import { PitchDtoSchema } from "@vf/pitches/domain/pitches.contract";

// GET /pitches/:id — retrieve a single pitch
export const pitchGetRoute: RouteDefinition = {
  method: "GET",
  path: "/pitches/:id",
  async handler({ params, invoker, ctx }) {
    const id = pathId(params.id);
    if (!id) return toHttpResponse(StatusCodes.BAD_REQUEST, "Invalid id", null);

    const res = await invoker.call("application", "pitches.query.get", { id }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(PitchDtoSchema, res.data as z.input<typeof PitchDtoSchema>, "PitchDto");
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Pitch retrieved", out.data);
  },
};
