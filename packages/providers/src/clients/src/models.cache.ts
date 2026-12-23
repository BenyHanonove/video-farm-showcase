// Shared typed errors, JSON types, and provider name type
import { DomainException, type JsonValue, type ProviderName } from "@vf/shared";

// Provider model and fetch types
import type { FetchLike, OpenRouterModel, OutputModality } from "@vf/providers/clients/src/types/providers.types";

const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
const DEFAULT_TTL_MS = 3_600_000;
const DEFAULT_FETCH_TIMEOUT_MS = 10_000;
const VALID_OUTPUT_MODALITIES: ReadonlySet<string> = new Set<OutputModality>(["text", "image", "speech", "video"]);

// Map our API modality names to OpenRouter output_modalities values
function matchesModality(model: OpenRouterModel, modality: OutputModality): boolean {
  const outs = model.architecture?.output_modalities ?? [];
  if (modality === "speech") return outs.includes("audio") || outs.includes("speech");
  return outs.includes(modality);
}

// Validate catalog response shape as { data: Array<{ id: string, ... }> }
function parseCatalogBody(raw: JsonValue): OpenRouterModel[] | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const data = (raw as { data?: JsonValue }).data;
  if (!Array.isArray(data)) return null;
  const models: OpenRouterModel[] = [];
  for (const entry of data) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return null;
    const obj = entry as { id?: JsonValue };
    if (typeof obj.id !== "string" || obj.id.trim().length === 0) return null;
    models.push(entry as object as OpenRouterModel);
  }
  return models;
}

// In-memory 1-hour cache for OpenRouter's /models catalog
export class ModelsCache {
  private readonly fetchFn: FetchLike;
  private readonly ttlMs: number;
  private readonly nowFn: () => number;
  private readonly timeoutMs: number;
  private cachedModels: OpenRouterModel[] = [];
  private expiresAt = 0;

  constructor(
    fetchFn: FetchLike = globalThis.fetch,
    ttlMs: number = DEFAULT_TTL_MS,
    nowFn: () => number = () => Date.now(),
    timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
  ) {
    this.fetchFn = fetchFn;
    this.ttlMs = ttlMs;
    this.nowFn = nowFn;
    this.timeoutMs = timeoutMs;
  }

  // Load models catalog from cache or refresh from OpenRouter without clobbering prior cache on error
  private async getAll(): Promise<OpenRouterModel[]> {
    if (this.cachedModels.length > 0 && this.nowFn() < this.expiresAt) {
      return this.cachedModels;
    }
    const res = await this.fetchFn(OPENROUTER_MODELS_URL, {
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new DomainException("Upstream", `Failed to fetch OpenRouter models (${res.status})`);
    }
    let raw: JsonValue;
    try {
      raw = (await res.json()) as JsonValue;
    } catch {
      throw new DomainException("Upstream", "OpenRouter models catalog returned invalid JSON");
    }
    const models = parseCatalogBody(raw);
    if (!models) {
      throw new DomainException("Upstream", "OpenRouter models catalog response has invalid shape");
    }
    this.cachedModels = models;
    this.expiresAt = this.nowFn() + this.ttlMs;
    return this.cachedModels;
  }

  // List models optionally filtered by output modality (unsupported filters are dropped)
  async list(output?: OutputModality | string): Promise<OpenRouterModel[]> {
    const all = await this.getAll();
    if (!output || !VALID_OUTPUT_MODALITIES.has(output)) return all;
    return all.filter((m) => matchesModality(m, output as OutputModality));
  }

  // Validate a provider/model pair (mock is always valid; stage policy is checked separately)
  async isModelValid(provider: ProviderName, modelId: string): Promise<boolean> {
    if (provider === "mock") return true;
    const all = await this.getAll();
    return all.some((m) => m.id === modelId);
  }
}
