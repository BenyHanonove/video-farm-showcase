// Shared response helpers and types
import { ok, type LayerResponse, type ModelCapability } from "@vf/shared";

// Provider model lists
import { ModelsCache, type OpenRouterModel, type OutputModality } from "@vf/providers";

const modelsCache = new ModelsCache();

// OpenRouter lists only text-output models unless asked for all modalities (catalog needs image and speech too)
const catalogModelsCache = new ModelsCache((url, init) => fetch(`${String(url)}?output_modalities=all`, init));

// Validate a provider/model pair using the 1-hour models cache
export async function aiIsModelValid(input: {
  provider: "mock" | "openrouter";
  model: string;
}): Promise<LayerResponse<{ valid: boolean }>> {
  const valid = await modelsCache.isModelValid(input.provider, input.model);
  return ok({ valid });
}

// Check that a model exists and produces the output of the given capability
export async function aiHasCapability(
  input: { modelId: string; capability: ModelCapability },
  cache: ModelsCache = catalogModelsCache,
): Promise<LayerResponse<{ valid: boolean }>> {
  const models = await cache.list(input.capability);
  return ok({ valid: models.some((m) => m.id === input.modelId) });
}

// List models optionally filtered by output modality
export async function aiListModels(input: { output?: string }): Promise<LayerResponse<OpenRouterModel[]>> {
  const out = input.output as OutputModality | undefined;
  const models = await modelsCache.list(out);
  return ok(models);
}
