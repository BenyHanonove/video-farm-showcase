// Shared layer response helpers and DTO parser
import { err, ok, parseInputDto, type JsonValue, type LayerResponse } from "@vf/shared";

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
    youtubeLinked: record.youtubeLinked,
    ...(record.defaultArtStyleId ? { defaultArtStyleId: record.defaultArtStyleId } : {}),
    createdAt: record.createdAt,
    timestamp: record.timestamp,
  };
}
