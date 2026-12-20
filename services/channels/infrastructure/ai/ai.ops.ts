// External AWS EventBridge client
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";

// Shared helpers, provider factory, cache, and prompt templates
import { EnvKey, err, ok, type JsonValue, type LayerResponse, type ModelStepConfig } from "@vf/shared";
import {
  buildBiblePrompt,
  buildBibleRevisionPrompt,
  createProviders,
  ModelsCache,
  type OpenRouterModel,
  type OutputModality,
} from "@vf/providers";

// Domain bible types
import type { ChannelBible } from "@vf/channels/domain/bible/bible.types";
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

const modelsCache = new ModelsCache();

// Generate a channel bible using the resolved provider and model
export async function aiGenerateBible(input: {
  channel: ChannelDto;
  hint?: string;
  setting: ModelStepConfig;
}): Promise<LayerResponse<{ bible: ChannelBible }>> {
  const apiKey = process.env[EnvKey.OpenRouterApiKey];
  const providers = createProviders(input.setting.provider, apiKey);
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
    return ok({ bible: JSON.parse(res.data) as ChannelBible });
  } catch {
    return err("Upstream", "Model returned invalid bible JSON");
  }
}

// Revise an existing channel bible using the resolved provider and model
export async function aiReviseBible(input: {
  currentBible: ChannelBible;
  comment: string;
  setting: ModelStepConfig;
}): Promise<LayerResponse<{ bible: ChannelBible }>> {
  const apiKey = process.env[EnvKey.OpenRouterApiKey];
  const providers = createProviders(input.setting.provider, apiKey);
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
    return ok({ bible: JSON.parse(res.data) as ChannelBible });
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
  await events.send(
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
  return ok({ published: true });
}
