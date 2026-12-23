// Shared capability map, DTO validation, and invoker port types
import {
  err,
  MODEL_CAPABILITIES,
  ModelCapability,
  parseInputDto,
  type Invoker,
  type JsonObject,
  type JsonValue,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Catalog DTO and selection request contract
import type { CatalogModelDto } from "@vf/channels/domain/catalog/catalog.schema";
import { SelectModelsRequestSchema } from "@vf/channels/domain/user/user.schema";

// Select the caller's active models from their enabled catalog entries
export async function selectModelsCommand(
  invoker: Invoker,
  input: JsonObject,
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  const parsed = parseInputDto(SelectModelsRequestSchema, input, "SelectModelsRequest");
  if (!parsed.ok) return parsed;

  // Every chosen model is checked before anything is written
  for (const capability of Object.values(ModelCapability)) {
    const { field } = MODEL_CAPABILITIES[capability];
    const modelId = parsed.data[field];
    if (modelId === undefined) continue;

    const found = await invoker.call<CatalogModelDto | null>("infrastructure", "catalogRead.get", { modelId }, ctx);
    if (!found.ok) return found;
    if (!found.data?.enabled || found.data.capability !== capability) {
      return err("Validation", `${field}: "${modelId}" is not an enabled ${capability} model in your catalog`);
    }
  }

  return invoker.call("infrastructure", "userRepo.selectModels", parsed.data, ctx);
}
