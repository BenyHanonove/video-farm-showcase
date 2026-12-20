// Shared layer response helpers and metadata types
import {
  err,
  ok,
  parseInputDto,
  type JsonObject,
  type JsonValue,
  type LastEditor,
  type LayerResponse,
  type ModelStep,
  type ProviderName,
} from "@vf/shared";

// Domain Zod contracts
import {
  ChannelBibleSchema,
  CreateChannelRequestSchema,
  MODEL_STEP_VALUES,
  SetModelRequestSchema,
} from "@vf/channels/domain/channels.contract";

// Channel lifecycle and bible status enums
export type ChannelStatus = "draft" | "active" | "paused";
export type BibleStatus = "none" | "generating" | "ready" | "approved";

// All valid model configuration steps
export const MODEL_STEPS: readonly ModelStep[] = MODEL_STEP_VALUES;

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
  name?: JsonValue;
  nicheSeed?: JsonValue;
  language?: JsonValue;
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
  params: JsonObject;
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
export function validateCreateChannel(input: JsonValue | object): LayerResponse<ValidatedCreateChannel> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return err("Validation", "Request body must be an object");
  }
  const parsed = parseInputDto(
    CreateChannelRequestSchema,
    input as Record<string, string | number | boolean | null | undefined | object>,
    "CreateChannelRequest",
  );
  if (!parsed.ok) return parsed;

  return ok({
    name: parsed.data.name,
    nicheSeed: parsed.data.nicheSeed,
    language: parsed.data.language,
    nameKey: normalizeChannelNameKey(parsed.data.name),
  });
}

// Validate ChannelBibleDto structure per 04-data-and-events.md
export function validateBible(input: JsonValue | object): LayerResponse<ChannelBible> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return err("Validation", "Bible must be an object");
  }
  const parsed = parseInputDto(
    ChannelBibleSchema,
    input as Record<string, string | number | boolean | null | undefined | object>,
    "ChannelBible",
  );
  if (!parsed.ok) return parsed;
  return ok(parsed.data);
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
export function validateSetModel(step: string, input: JsonValue | object): LayerResponse<ValidatedSetModel> {
  if (!isValidModelStep(step)) {
    return err("Validation", `Invalid model step: ${step}`);
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return err("Validation", "Request body must be an object");
  }
  const parsed = parseInputDto(
    SetModelRequestSchema,
    input as Record<string, string | number | boolean | null | undefined | object>,
    "SetModelRequest",
  );
  if (!parsed.ok) return parsed;

  return ok({
    step,
    provider: parsed.data.provider,
    model: parsed.data.model,
    params: parsed.data.params as JsonObject,
    ...(parsed.data.fallbackModel ? { fallbackModel: parsed.data.fallbackModel } : {}),
  });
}

// Strip owner and lastEditor before returning channel data over HTTP
export function toChannelDto(record: Omit<ChannelRecord, "lastEditor"> & { lastEditor?: string }): ChannelDto {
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
