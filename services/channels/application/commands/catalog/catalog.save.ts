// Shared invoker port and response types
import { err, type Invoker, type JsonObject, type JsonValue, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { ValidatedCatalogModel } from "@vf/channels/domain/catalog/catalog.schema";

// Validate a model against OpenRouter and save it to the caller's catalog
export async function saveCatalogModelCommand(
  invoker: Invoker,
  input: JsonObject,
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  const validated = await invoker.call<ValidatedCatalogModel>("domain", "channel.validateCatalogModel", input, ctx);
  if (!validated.ok) return validated;

  const { modelId, capability } = validated.data;
  const check = await invoker.call<{ valid: boolean }>("infrastructure", "ai.hasCapability", { modelId, capability }, ctx);
  if (!check.ok) return check;
  if (!check.data.valid) {
    return err("Validation", `Model "${modelId}" is unknown or does not support ${capability}`);
  }

  return invoker.call("infrastructure", "catalogRepo.put", validated.data, ctx);
}
