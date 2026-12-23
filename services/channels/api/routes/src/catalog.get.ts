// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

// Shared DTO validation helpers
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Channels DTO contracts
import { CatalogModelDtoSchema } from "@vf/channels/domain/catalog/catalog.schema";

const CatalogModelDtoListSchema = z.array(CatalogModelDtoSchema);

// GET /models/catalog — list the caller's model catalog
export const listCatalogGetRoute: RouteDefinition = {
  method: "GET",
  path: "/models/catalog",
  async handler({ invoker, ctx }) {
    const res = await invoker.call("application", "channels.query.catalog", {}, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      CatalogModelDtoListSchema,
      res.data as z.input<typeof CatalogModelDtoListSchema>,
      "CatalogModelDto[]",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Model catalog retrieved", out.data);
  },
};
