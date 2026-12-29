// External AWS SDK clients
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import { PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";

// Shared helpers, provider factory, and prompt templates
import { err, newId, ok, parseChatTurn, parseModelJson, type ChatMessageDto, type ChatTurn, type JsonValue, type LayerResponse, type ModelStepConfig, type OpenRouterKeyContract, type ProviderName } from "@vf/shared";
import {
  buildChatPrompt,
  buildPitchPrompt,
  buildPitchRevisionPrompt, buildThumbnailPrompt,
  createProviders,
  imageContentType,
  type ChatMessage,
  type ChatTask,
  TRUNCATED_REPLY_MESSAGE,
  type ProviderBundle,
} from "@vf/providers";

// Domain pitch types and strict validators
import {
  validatePitchCandidate,
  validatePitchRevision,
  type PitchBrief,
  type PitchCandidate,
  type PitchTexts,
} from "@vf/pitches/domain/pitch.domain";

export type ProviderKeyResolver = () => Promise<LayerResponse<OpenRouterKeyContract>>;
export type ProviderFactory = (provider: ProviderName, apiKey?: string) => ProviderBundle;

// Instantiate providers; only a paid provider asks for the key
async function loadProviders(
  provider: ProviderName,
  resolveKey: ProviderKeyResolver,
  factory: ProviderFactory,
): Promise<LayerResponse<ProviderBundle>> {
  if (provider === "mock") return ok(factory(provider));
  const key = await resolveKey();
  return key.ok ? ok(factory(provider, key.data.apiKey)) : key;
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

// Generate candidate pitches using configured chat provider with schema validation and one re-ask
export async function aiGeneratePitches(
  input: {
    bible: JsonValue | object;
    existingTopics: string[];
    count: number;
    hint?: string;
    setting: ModelStepConfig;
    instructions?: string;
  },
  resolveKey: ProviderKeyResolver,
  factory: ProviderFactory = createProviders,
): Promise<LayerResponse<{ candidates: PitchCandidate[] }>> {
  const loaded = await loadProviders(input.setting.provider, resolveKey, factory);
  if (!loaded.ok) return loaded;
  const messages = buildPitchPrompt({
    bibleSummary: JSON.stringify(input.bible),
    existingTopics: input.existingTopics,
    count: input.count,
    hint: input.hint,
    instructions: input.instructions,
  });
  return completeValidated(
    loaded.data,
    input.setting,
    "pitch",
    messages,
    (raw) => {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return err("Validation", "Response must be an object with a candidates array");
      }
      const rawList = (raw as { candidates?: JsonValue }).candidates;
      if (!Array.isArray(rawList)) {
        return err("Validation", "candidates must be an array");
      }
      const valid: PitchCandidate[] = [];
      for (const item of rawList) {
        const checked = validatePitchCandidate(item);
        if (checked.ok) valid.push(checked.data);
      }
      if (valid.length === 0) {
        return err("Validation", "No valid pitch candidates in response");
      }
      return ok({ candidates: valid });
    },
    "pitch list",
  );
}

// Revise a single pitch using configured chat provider with schema validation and one re-ask
export async function aiRevisePitch(
  input: {
    title: string;
    brief: PitchBrief;
    comment: string;
    bible?: JsonValue | object;
    summary?: string;
    productionPrompt?: string;
    setting: ModelStepConfig;
    instructions?: string;
  },
  resolveKey: ProviderKeyResolver,
  factory: ProviderFactory = createProviders,
): Promise<LayerResponse<{ title: string; brief: PitchBrief } & PitchTexts>> {
  const loaded = await loadProviders(input.setting.provider, resolveKey, factory);
  if (!loaded.ok) return loaded;
  const messages = buildPitchRevisionPrompt({
    title: input.title,
    briefJson: JSON.stringify(input.brief),
    comment: input.comment,
    summary: input.summary,
    productionPrompt: input.productionPrompt,
    bibleSummary: input.bible ? JSON.stringify(input.bible) : undefined,
    instructions: input.instructions,
  });
  return completeValidated(
    loaded.data,
    input.setting,
    "pitch-revision",
    messages,
    (raw) => {
      const revised = validatePitchRevision(raw);
      // Texts left out would keep describing the pitch as it was before the comment
      if (revised.ok && (!revised.data.summary || !revised.data.productionPrompt)) {
        return err("Validation", "summary and productionPrompt are required");
      }
      return revised;
    },
    "revised pitch",
  );
}

// Answer the last chat message about a pitch with one model call
export async function aiChatPitch(
  input: {
    state: string;
    background?: string;
    fields: Array<{ name: string; description: string }>;
    messages: ChatMessageDto[];
    setting: ModelStepConfig;
    instructions?: string;
  },
  resolveKey: ProviderKeyResolver,
  factory: ProviderFactory = createProviders,
): Promise<LayerResponse<ChatTurn>> {
  const loaded = await loadProviders(input.setting.provider, resolveKey, factory);
  if (!loaded.ok) return loaded;
  const { state, background, fields, messages, setting, instructions } = input;
  const res = await loaded.data.chat.complete({
    model: setting.model,
    fallbackModel: setting.fallbackModel,
    task: "chat",
    messages: buildChatPrompt({ subject: "video pitch", state, background, fields, messages, instructions }),
    json: true,
    params: setting.params,
  });
  return res.truncated ? err("Upstream", TRUNCATED_REPLY_MESSAGE) : parseChatTurn(res.data);
}

// Render a concept thumbnail under pitches/<channelId>/<pitchId>/: concept-r<n>.png for a revision, else a new key each time
export async function aiGenerateConceptThumb(
  s3: S3Client,
  bucket: string,
  input: { channelId: string; pitchId: string; revision?: number; basePrompt?: string; hook: string; words?: string; note?: string; setting: ModelStepConfig },
  resolveKey: ProviderKeyResolver,
  factory: ProviderFactory = createProviders,
): Promise<LayerResponse<{ key: string }>> {
  const loaded = await loadProviders(input.setting.provider, resolveKey, factory);
  if (!loaded.ok) return loaded;
  const providers = loaded.data;
  const img = await providers.image.generate({
    model: input.setting.model,
    fallbackModel: input.setting.fallbackModel,
    prompt: buildThumbnailPrompt({ basePrompt: input.basePrompt, hook: input.hook, words: input.words, note: input.note }),
    size: "1024x576",
    params: input.setting.params,
  });
  const key = `pitches/${input.channelId}/${input.pitchId}/concept-${input.revision === undefined ? newId() : `r${input.revision}`}.png`;
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: img.data,
      ContentType: imageContentType(img.data),
    }),
  );
  return ok({ key });
}

// Publish a pitch event or async job request onto EventBridge
export async function publishPitchEvent(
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
          Source: "vf.pitches",
          DetailType: detailType,
          Detail: JSON.stringify(detail),
        },
      ],
    }),
  );
  if ((res.FailedEntryCount ?? 0) > 0) {
    return err("Upstream", `Failed to publish pitch event "${detailType}"`);
  }
  return ok({ published: true });
}
