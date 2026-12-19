// Shared layer response helpers and metadata types
import { err, ok, type LastEditor, type LayerResponse, type ModelStep, type ProviderName } from "@vf/shared";

// Channel lifecycle and bible status enums
export type ChannelStatus = "draft" | "active" | "paused";
export type BibleStatus = "none" | "generating" | "ready" | "approved";

// All valid model configuration steps
export const MODEL_STEPS: readonly ModelStep[] = [
  "bible",
  "pitch",
  "revision",
  "research",
  "script",
  "scenes",
  "imagePrompt",
  "image",
  "voice",
  "metadata",
  "thumbnail",
];

// Channel bible shape per 04-data-and-events.md
export interface ChannelBible {
  niche: string;
  angle: string;
  audience: string;
  tone: string;
  artStyle: {
    name: string;
    description: string;
    basePrompt: string;
    negativePrompt: string;
    palette: string[];
    aspectRatio: "16:9";
  };
  motifs: Array<{ name: string; description: string; promptSnippet: string }>;
  narrator: { voiceId: string; style: string; pace: "slow" | "normal" | "fast" };
  hookPatterns: string[];
  titleRules: string[];
  thumbnailRules: string[];
  bannedTopics: string[];
  length: { minMinutes: number; maxMinutes: number };
}

export interface BibleRevision {
  n: number;
  bible: ChannelBible;
  comment?: string;
  at: number;
}

// Full DynamoDB record including storage-only fields
export interface ChannelRecord {
  owner: string;
  id: string;
  name: string;
  language: string;
  nicheSeed: string;
  status: ChannelStatus;
  bibleStatus: BibleStatus;
  bible?: ChannelBible;
  bibleRevisions?: BibleRevision[];
  youtubeLinked: boolean;
  createdAt: number;
  timestamp: number;
  lastEditor: LastEditor;
}

// Public read DTO with storage-only fields stripped
export interface ChannelDto {
  id: string;
  name: string;
  language: string;
  nicheSeed: string;
  status: ChannelStatus;
  bibleStatus: BibleStatus;
  bible?: ChannelBible;
  bibleRevisions?: BibleRevision[];
  youtubeLinked: boolean;
  createdAt: number;
  timestamp: number;
}

export interface CreateChannelInput {
  name?: unknown;
  nicheSeed?: unknown;
  language?: unknown;
}

export interface ValidatedCreateChannel {
  name: string;
  nicheSeed: string;
  language: string;
  nameKey: string;
}

export interface ValidatedSetModel {
  step: ModelStep;
  provider: ProviderName;
  model: string;
  params: Record<string, unknown>;
  fallbackModel?: string;
}

// Normalize a channel name into its per-owner uniqueness guard sort key
export function normalizeChannelNameKey(name: string): string {
  return `name#${name.trim().toLowerCase()}`;
}

// Check whether a string is a valid pipeline model step
export function isValidModelStep(step: string): step is ModelStep {
  return (MODEL_STEPS as readonly string[]).includes(step);
}

// Validate and normalize channel creation input
export function validateCreateChannel(input: unknown): LayerResponse<ValidatedCreateChannel> {
  if (typeof input !== "object" || input === null) {
    return err("Validation", "Request body must be an object");
  }
  const body = input as CreateChannelInput;
  if (typeof body.name !== "string" || body.name.trim().length === 0) {
    return err("Validation", "Channel name is required");
  }
  if (typeof body.nicheSeed !== "string" || body.nicheSeed.trim().length === 0) {
    return err("Validation", "Channel nicheSeed is required");
  }

  const name = body.name.trim();
  const nicheSeed = body.nicheSeed.trim();
  const language =
    typeof body.language === "string" && body.language.trim().length > 0
      ? body.language.trim()
      : "en";

  return ok({
    name,
    nicheSeed,
    language,
    nameKey: normalizeChannelNameKey(name),
  });
}

// Validate ChannelBibleDto structure per 04-data-and-events.md
export function validateBible(input: unknown): LayerResponse<ChannelBible> {
  if (typeof input !== "object" || input === null) {
    return err("Validation", "Bible must be an object");
  }
  const b = input as Partial<ChannelBible>;
  const reqStrings = [b.niche, b.angle, b.audience, b.tone];
  if (reqStrings.some((s) => typeof s !== "string" || s.trim().length === 0)) {
    return err("Validation", "Bible requires niche, angle, audience, and tone");
  }
  if (!b.artStyle || typeof b.artStyle.basePrompt !== "string" || b.artStyle.aspectRatio !== "16:9") {
    return err("Validation", "Bible artStyle requires basePrompt and aspectRatio '16:9'");
  }
  if (!b.narrator || typeof b.narrator.voiceId !== "string" || !["slow", "normal", "fast"].includes(b.narrator.pace)) {
    return err("Validation", "Bible narrator requires voiceId and valid pace");
  }
  if (!Array.isArray(b.hookPatterns) || b.hookPatterns.length < 5) {
    return err("Validation", "Bible requires at least 5 hookPatterns");
  }
  if (!b.length || typeof b.length.minMinutes !== "number" || typeof b.length.maxMinutes !== "number") {
    return err("Validation", "Bible length requires minMinutes and maxMinutes");
  }
  if (b.length.minMinutes <= 0 || b.length.maxMinutes < b.length.minMinutes) {
    return err("Validation", "Bible length range is invalid");
  }
  return ok(b as ChannelBible);
}

// Append a bible revision and retain only the last 10 entries
export function appendBibleRevision(
  existing: BibleRevision[] | undefined,
  bible: ChannelBible,
  comment: string | undefined,
  at: number,
): BibleRevision[] {
  const list = existing ?? [];
  const nextN = list.length > 0 ? list[list.length - 1]!.n + 1 : 1;
  const entry: BibleRevision = comment ? { n: nextN, bible, comment, at } : { n: nextN, bible, at };
  return [...list, entry].slice(-10);
}

// Validate PUT /channels/{id}/models/{step} input
export function validateSetModel(step: string, input: unknown): LayerResponse<ValidatedSetModel> {
  if (!isValidModelStep(step)) {
    return err("Validation", `Invalid model step: ${step}`);
  }
  if (typeof input !== "object" || input === null) {
    return err("Validation", "Request body must be an object");
  }
  const body = input as { provider?: unknown; model?: unknown; params?: unknown; fallbackModel?: unknown };
  if (body.provider !== "mock" && body.provider !== "openrouter") {
    return err("Validation", "provider must be 'mock' or 'openrouter'");
  }
  if (typeof body.model !== "string" || body.model.trim().length === 0) {
    return err("Validation", "model is required");
  }
  const params =
    typeof body.params === "object" && body.params !== null && !Array.isArray(body.params)
      ? (body.params as Record<string, unknown>)
      : {};
  const fallbackModel =
    typeof body.fallbackModel === "string" && body.fallbackModel.trim().length > 0
      ? body.fallbackModel.trim()
      : undefined;

  return ok({
    step,
    provider: body.provider,
    model: body.model.trim(),
    params,
    ...(fallbackModel ? { fallbackModel } : {}),
  });
}

// Strip owner and lastEditor before returning channel data over HTTP
export function toChannelDto(record: ChannelRecord): ChannelDto {
  return {
    id: record.id,
    name: record.name,
    language: record.language,
    nicheSeed: record.nicheSeed,
    status: record.status,
    bibleStatus: record.bibleStatus,
    ...(record.bible ? { bible: record.bible } : {}),
    ...(record.bibleRevisions ? { bibleRevisions: record.bibleRevisions } : {}),
    youtubeLinked: record.youtubeLinked,
    createdAt: record.createdAt,
    timestamp: record.timestamp,
  };
}
