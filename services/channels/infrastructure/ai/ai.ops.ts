// External AWS EventBridge client
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";

// Shared helpers, provider factory, cache, and prompt templates
import { ConfigError, err, ok, parseModelJson, type JsonValue, type LayerResponse, type ModelStepConfig, type ProviderName } from "@vf/shared";
import {
  buildBiblePrompt,
  buildBibleRevisionPrompt,
  createProviders,
  ModelsCache,
  type OpenRouterModel,
  type OutputModality,
  type ProviderBundle,
} from "@vf/providers";

// Domain bible types
import type { ChannelBible } from "@vf/channels/domain/bible/bible.types";
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

const modelsCache = new ModelsCache();

export type ProviderKeyResolver = (provider: ProviderName) => Promise<string | undefined>;
export type ProviderFactory = (provider: ProviderName, apiKey?: string) => ProviderBundle;

// Resolve OpenRouter API key via SSM reader seam and instantiate providers
async function loadProviders(
  provider: ProviderName,
  resolveKey: ProviderKeyResolver,
  factory: ProviderFactory,
): Promise<LayerResponse<ProviderBundle>> {
  try {
    const apiKey = provider === "mock" ? undefined : await resolveKey(provider);
    return ok(factory(provider, apiKey));
  } catch (error) {
    if (error instanceof ConfigError) {
      return err("Upstream", "OpenRouter API key is not configured for this stage");
    }
    throw error;
  }
}

// Generate a channel bible using the resolved provider and model
export async function aiGenerateBible(
  input: {
    channel: ChannelDto;
    hint?: string;
    setting: ModelStepConfig;
  },
  resolveKey: ProviderKeyResolver,
  factory: ProviderFactory = createProviders,
): Promise<LayerResponse<{ bible: ChannelBible }>> {
  const loaded = await loadProviders(input.setting.provider, resolveKey, factory);
  if (!loaded.ok) return loaded;
  const providers = loaded.data;
  const messages = buildBiblePrompt({
    name: input.channel.name,
    nicheSeed: input.channel.nicheSeed,
    language: input.channel.language,
    hint: input.hint,
  });
  const res = await providers.chat.complete({
    model: input.setting.model,
    fallbackModel: input.setting.fallbackModel,
    task: "bible",
    messages,
    json: true,
    params: input.setting.params,
  });
  try {
    return ok({ bible: parseModelJson(res.data) as object as ChannelBible });
  } catch {
    return err("Upstream", "Model returned invalid bible JSON");
  }
}

// Revise an existing channel bible using the resolved provider and model
export async function aiReviseBible(
  input: {
    currentBible: ChannelBible;
    comment: string;
    setting: ModelStepConfig;
  },
  resolveKey: ProviderKeyResolver,
  factory: ProviderFactory = createProviders,
): Promise<LayerResponse<{ bible: ChannelBible }>> {
  const loaded = await loadProviders(input.setting.provider, resolveKey, factory);
  if (!loaded.ok) return loaded;
  const providers = loaded.data;
  const messages = buildBibleRevisionPrompt({
    currentBibleJson: JSON.stringify(input.currentBible),
    comment: input.comment,
  });
  const res = await providers.chat.complete({
    model: input.setting.model,
    fallbackModel: input.setting.fallbackModel,
    task: "bible-revision",
    messages,
    json: true,
    params: input.setting.params,
  });
  try {
    return ok({ bible: parseModelJson(res.data) as object as ChannelBible });
  } catch {
    return err("Upstream", "Model returned invalid revised bible JSON");
  }
}

// Validate a provider/model pair using the 1-hour models cache
export async function aiIsModelValid(input: {
  provider: "mock" | "openrouter";
  model: string;
}): Promise<LayerResponse<{ valid: boolean }>> {
  const valid = await modelsCache.isModelValid(input.provider, input.model);
  return ok({ valid });
}

// List models optionally filtered by output modality
export async function aiListModels(input: { output?: string }): Promise<LayerResponse<OpenRouterModel[]>> {
  const out = input.output as OutputModality | undefined;
  const models = await modelsCache.list(out);
  return ok(models);
}

// Publish a domain event or async job request onto the shared EventBridge bus
export async function publishChannelEvent(
  events: EventBridgeClient,
  busName: string,
  detailType: string,
  detail: JsonValue | object,
): Promise<LayerResponse<{ published: boolean }>> {
  const res = await events.send(
    new PutEventsCommand({
      Entries: [
        {
          EventBusName: busName,
          Source: "vf.channels",
          DetailType: detailType,
          Detail: JSON.stringify(detail),
        },
      ],
    }),
  );
  if ((res.FailedEntryCount ?? 0) > 0) {
    return err("Upstream", `Failed to publish channel event "${detailType}"`);
  }
  return ok({ published: true });
}
