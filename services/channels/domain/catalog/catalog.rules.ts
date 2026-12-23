// Shared DTO validation helpers
import { ok, parseInputDto, type JsonObject, type LayerResponse } from "@vf/shared";

// Catalog request contract
import { SaveCatalogModelRequestSchema, type ValidatedCatalogModel } from "@vf/channels/domain/catalog/catalog.schema";

// Validate a catalog save request and default the display name to the model id
export function validateCatalogModel(raw: JsonObject): LayerResponse<ValidatedCatalogModel> {
  const parsed = parseInputDto(SaveCatalogModelRequestSchema, raw, "SaveCatalogModelRequest");
  if (!parsed.ok) return parsed;
  return ok({ ...parsed.data, name: parsed.data.name ?? parsed.data.modelId });
}
