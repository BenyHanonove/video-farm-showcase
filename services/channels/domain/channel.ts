// Shared layer response helpers and metadata types
import { err, ok, type LastEditor, type LayerResponse } from "@vf/shared";

// Channel lifecycle and bible status enums
export type ChannelStatus = "draft" | "active" | "paused";
export type BibleStatus = "none" | "generating" | "ready" | "approved";

// Full DynamoDB record including storage-only fields
export interface ChannelRecord {
  owner: string;
  id: string;
  name: string;
  language: string;
  nicheSeed: string;
  status: ChannelStatus;
  bibleStatus: BibleStatus;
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
  youtubeLinked: boolean;
  createdAt: number;
  timestamp: number;
}

// Input accepted by channels.command.create
export interface CreateChannelInput {
  name?: unknown;
  nicheSeed?: unknown;
  language?: unknown;
}

// Validated create command passed to infrastructure
export interface ValidatedCreateChannel {
  name: string;
  nicheSeed: string;
  language: string;
  nameKey: string;
}

// Normalize a channel name into its per-owner uniqueness guard sort key
export function normalizeChannelNameKey(name: string): string {
  return `name#${name.trim().toLowerCase()}`;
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

// Strip owner and lastEditor before returning channel data over HTTP
export function toChannelDto(record: ChannelRecord): ChannelDto {
  return {
    id: record.id,
    name: record.name,
    language: record.language,
    nicheSeed: record.nicheSeed,
    status: record.status,
    bibleStatus: record.bibleStatus,
    youtubeLinked: record.youtubeLinked,
    createdAt: record.createdAt,
    timestamp: record.timestamp,
  };
}
