// External AWS EventBridge client
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";

// Shared helpers, provider factory, cache, and prompt templates
import { ConfigError, err, ok, parseModelJson, type JsonValue, type ModelCapability, type LayerResponse, type ModelStepConfig, type ProviderName } from "@vf/shared";
import {
  buildBiblePrompt,
  buildBibleRevisionPrompt,
  createProviders,
  ModelsCache,
  type ChatMessage,
  type ChatTask,
  type OpenRouterModel,
  type OutputModality,
  TRUNCATED_REPLY_MESSAGE,
  type ProviderBundle,
} from "@vf/providers";

// Domain bible types and strict validator
import { validateBible } from "@vf/channels/domain/bible/bible.rules";
import type { ChannelBible } from "@vf/channels/domain/bible/bible.types";
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

const modelsCache = new ModelsCache();

// OpenRouter lists only text-output models unless asked for all modalities (catalog needs image and speech too)
const catalogModelsCache = new ModelsCache((url, init) => fetch(`${String(url)}?output_modalities=all`, init));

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

// Complete a chat prompt, parse and validate JSON, and re-ask once on failure
async function completeValidated<T>(
  providers: ProviderBundle,
  setting: ModelStepConfig,
  task: ChatTask,
  messages: ChatMessage[],
  validator: (raw: JsonValue) => LayerResponse<T>,
  label: string,
): Promise<LayerResponse<T>> {
  let currentMessages = messages;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await providers.chat.complete({
      model: setting.model,
      fallbackModel: setting.fallbackModel,
      task,
      messages: currentMessages,
      json: true,
      params: setting.params,
    });
    // Asking again would be billed again and cut off again
    if (res.truncated) return err("Upstream", TRUNCATED_REPLY_MESSAGE);

    let parsed: JsonValue;
    try {
      parsed = parseModelJson(res.data);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Invalid JSON";
      if (attempt === 0) {
        currentMessages = [
          ...messages,
          { role: "user", content: `Your previous reply was invalid: ${msg}. Return only the corrected JSON.` },
        ];
        continue;
      }
      return err("Upstream", `Model returned an invalid ${label}`);
    }

    const validated = validator(parsed);
    if (validated.ok) return validated;
    if (attempt === 0) {
      currentMessages = [
        ...messages,
        { role: "user", content: `Your previous reply was invalid: ${validated.error.message}. Return only the corrected JSON.` },
      ];
      continue;
    }
    return err("Upstream", `Model returned an invalid ${label}`);
  }
  return err("Upstream", `Model returned an invalid ${label}`);
}

// Generate a channel bible using the resolved provider and model
export async function aiGenerateBible(
  input: {
    channel: ChannelDto;
    hint?: string;
    setting: ModelStepConfig;
    instructions?: string;
  },
  resolveKey: ProviderKeyResolver,
  factory: ProviderFactory = createProviders,
): Promise<LayerResponse<{ bible: ChannelBible }>> {
  const loaded = await loadProviders(input.setting.provider, resolveKey, factory);
  if (!loaded.ok) return loaded;
  const messages = buildBiblePrompt({
    name: input.channel.name,
    nicheSeed: input.channel.nicheSeed,
    language: input.channel.language,
    hint: input.hint,
    instructions: input.instructions,
  });
  const validated = await completeValidated(
    loaded.data,
    input.setting,
    "bible",
    messages,
    (raw) => validateBible(raw),
    "bible",
  );
  if (!validated.ok) return validated;
  return ok({ bible: validated.data });
}

// Revise an existing channel bible using the resolved provider and model
export async function aiReviseBible(
  input: {
    currentBible: ChannelBible;
    comment: string;
    setting: ModelStepConfig;
    instructions?: string;
  },
  resolveKey: ProviderKeyResolver,
  factory: ProviderFactory = createProviders,
): Promise<LayerResponse<{ bible: ChannelBible }>> {
  const loaded = await loadProviders(input.setting.provider, resolveKey, factory);
  if (!loaded.ok) return loaded;
  const messages = buildBibleRevisionPrompt({
    currentBibleJson: JSON.stringify(input.currentBible),
    comment: input.comment,
    instructions: input.instructions,
  });
  const validated = await completeValidated(
    loaded.data,
    input.setting,
    "bible-revision",
    messages,
    (raw) => validateBible(raw),
    "revised bible",
  );
  if (!validated.ok) return validated;
  return ok({ bible: validated.data });
}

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
