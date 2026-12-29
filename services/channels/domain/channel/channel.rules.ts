// Shared layer response helpers, DTO parser and the contract for other services
import { err, ok, parseInputDto, type ChannelContract, type JsonValue, type LayerResponse } from "@vf/shared";

// Channel schema and types
import { CreateChannelRequestSchema } from "@vf/channels/domain/channel/channel.schema";
import type {
  ChannelDto,
  ChannelRecord,
  ChannelStatus,
  ChannelStatusAction,
  ValidatedCreateChannel,
} from "@vf/channels/domain/channel/channel.types";

// Normalize a channel name into its per-owner uniqueness guard sort key
export function normalizeChannelNameKey(name: string): string {
  return `name#${name.trim().toLowerCase()}`;
}

// Allowed lifecycle moves
const CHANNEL_TRANSITIONS: Record<ChannelStatus, readonly ChannelStatus[]> = {
  draft: ["active", "paused", "archived"],
  active: ["draft", "paused", "archived"],
  paused: ["draft", "active", "archived"],
  archived: ["draft", "active"],
};

export function canChannelTransition(from: ChannelStatus, to: ChannelStatus): boolean {
  return CHANNEL_TRANSITIONS[from].includes(to);
}

// Target status of an owner action; resume and unarchive reactivate only with an approved bible
export function resolveChannelStatus(
  action: ChannelStatusAction,
  channel: { status: ChannelStatus; bibleStatus: string },
): LayerResponse<ChannelStatus> {
  const restored: ChannelStatus = channel.bibleStatus === "approved" ? "active" : "draft";
  const to: ChannelStatus = action === "pause" ? "paused" : action === "archive" ? "archived" : restored;
  const wrongSource =
    (action === "resume" && channel.status !== "paused") || (action === "unarchive" && channel.status !== "archived");
  if (wrongSource || !canChannelTransition(channel.status, to)) {
    return err("Conflict", `Cannot ${action} a channel that is ${channel.status}`);
  }
  return ok(to);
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
    artStyleId: parsed.data.artStyleId,
    ...(parsed.data.voiceId ? { voiceId: parsed.data.voiceId } : {}),
    nameKey: normalizeChannelNameKey(parsed.data.name),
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
    ...(record.bibleError ? { bibleError: record.bibleError } : {}),
    ...(record.bible ? { bible: record.bible } : {}),
    ...(record.bibleRevisions ? { bibleRevisions: record.bibleRevisions } : {}),
    artStyleId: record.artStyleId,
    ...(record.voiceId ? { voiceId: record.voiceId } : {}),
    createdAt: record.createdAt,
    timestamp: record.timestamp,
  };
}

// The part of a channel other services may see
export function toChannelContract(channel: ChannelDto): ChannelContract {
  return {
    id: channel.id,
    name: channel.name,
    language: channel.language,
    status: channel.status,
    bibleStatus: channel.bibleStatus,
    ...(channel.bible ? { bible: { ...channel.bible } } : {}),
    artStyleId: channel.artStyleId,
    ...(channel.voiceId ? { voiceId: channel.voiceId } : {}),
  };
}
