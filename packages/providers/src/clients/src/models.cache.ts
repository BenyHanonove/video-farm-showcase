// Shared provider name type
import type { ProviderName } from "@vf/shared";

// Provider model and fetch types
import type { FetchLike, OpenRouterModel, OutputModality } from "@vf/providers/clients/src/types/providers.types";

const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
const DEFAULT_TTL_MS = 3_600_000;

// Map our API modality names to OpenRouter output_modalities values
function matchesModality(model: OpenRouterModel, modality: OutputModality): boolean {
  const outs = model.architecture?.output_modalities ?? [];
  if (modality === "speech") return outs.includes("audio") || outs.includes("speech");
  return outs.includes(modality);
}

// In-memory 1-hour cache for OpenRouter's /models catalog
export class ModelsCache {
  private readonly fetchFn: FetchLike;
  private readonly ttlMs: number;
  private readonly nowFn: () => number;
  private cachedModels: OpenRouterModel[] = [];
  private expiresAt = 0;

  constructor(
    fetchFn: FetchLike = globalThis.fetch,
    ttlMs: number = DEFAULT_TTL_MS,
    nowFn: () => number = () => Date.now(),
  ) {
    this.fetchFn = fetchFn;
    this.ttlMs = ttlMs;
    this.nowFn = nowFn;
  }

  // Load models catalog from cache or refresh from OpenRouter
  private async getAll(): Promise<OpenRouterModel[]> {
    if (this.cachedModels.length > 0 && this.nowFn() < this.expiresAt) {
      return this.cachedModels;
    }
    const res = await this.fetchFn(OPENROUTER_MODELS_URL);
    if (!res.ok) {
      throw new Error(`Failed to fetch OpenRouter models (${res.status})`);
    }
    const body = (await res.json()) as { data?: OpenRouterModel[] };
    this.cachedModels = body.data ?? [];
    this.expiresAt = this.nowFn() + this.ttlMs;
    return this.cachedModels;
  }

  // List models optionally filtered by output modality
  async list(output?: OutputModality): Promise<OpenRouterModel[]> {
    const all = await this.getAll();
    if (!output) return all;
    return all.filter((m) => matchesModality(m, output));
  }

  // Validate a provider/model pair (mock is always valid)
  async isModelValid(provider: ProviderName, modelId: string): Promise<boolean> {
    if (provider === "mock") return true;
    const all = await this.getAll();
    return all.some((m) => m.id === modelId);
  }
}
