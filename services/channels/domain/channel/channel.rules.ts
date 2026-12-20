// Shared layer response helpers and DTO parser
import { err, ok, parseInputDto, type JsonValue, type LayerResponse } from "@vf/shared";

// Channel schema and types
import { CreateChannelRequestSchema } from "@vf/channels/domain/channel/channel.schema";
import type {
  ChannelDto,
  ChannelRecord,
  ValidatedCreateChannel,
} from "@vf/channels/domain/channel/channel.types";

// Normalize a channel name into its per-owner uniqueness guard sort key
export function normalizeChannelNameKey(name: string): string {
  return `name#${name.trim().toLowerCase()}`;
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
    createdAt: record.createdAt,
    timestamp: record.timestamp,
  };
}
