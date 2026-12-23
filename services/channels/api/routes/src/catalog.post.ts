// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto, type JsonObject } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, parseJsonBody, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Channels DTO contracts
import { CatalogModelDtoSchema, SaveCatalogModelRequestSchema } from "@vf/channels/domain/catalog/catalog.schema";

// POST /models/catalog — create or update a model in the caller's catalog
export const saveCatalogPostRoute: RouteDefinition = {
  method: "POST",
  path: "/models/catalog",
  async handler({ event, invoker, ctx }) {
    const parsed = parseJsonBody(event.body);
    if (!parsed.ok) return toHttpResponse(StatusCodes.BAD_REQUEST, parsed.message, null);

    const dto = parseInputDto(SaveCatalogModelRequestSchema, parsed.data, "SaveCatalogModelRequest");
    if (!dto.ok) return layerErrorToHttp(dto);

    const res = await invoker.call("application", "channels.command.saveCatalogModel", dto.data as JsonObject, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      CatalogModelDtoSchema,
      res.data as z.input<typeof CatalogModelDtoSchema>,
      "CatalogModelDto",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Catalog model saved", out.data);
  },
};
