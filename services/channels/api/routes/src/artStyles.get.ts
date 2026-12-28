// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

// Shared DTO validation helpers
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Art style DTO contract
import { ArtStyleDtoSchema } from "@vf/channels/domain/artStyle/artStyle.schema";

const ArtStyleDtoListSchema = z.array(ArtStyleDtoSchema);

// GET /art-styles — list the caller's art styles
export const listArtStylesGetRoute: RouteDefinition = {
  method: "GET",
  path: "/art-styles",
  async handler({ invoker, ctx }) {
    const res = await invoker.call("application", "channels.query.artStyles", {}, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      ArtStyleDtoListSchema,
      res.data as z.input<typeof ArtStyleDtoListSchema>,
      "ArtStyleDto[]",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Art styles retrieved", out.data);
  },
};
