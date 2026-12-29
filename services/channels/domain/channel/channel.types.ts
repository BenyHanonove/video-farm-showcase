// Shared metadata and JSON types
import type { JsonValue, LastEditor } from "@vf/shared";

// Bible domain types
import type { BibleRevision, BibleStatus, ChannelBible } from "@vf/channels/domain/bible/bible.types";

// Channel lifecycle status
export type ChannelStatus = "draft" | "active" | "paused" | "archived";

// Owner actions that change the lifecycle status
export type ChannelStatusAction = "pause" | "resume" | "archive" | "unarchive";

// Full DynamoDB record including storage-only fields
export interface ChannelRecord {
  owner: string;
  id: string;
  name: string;
  language: string;
  nicheSeed: string;
  status: ChannelStatus;
  bibleStatus: BibleStatus;
  bibleError?: string;
  bible?: ChannelBible;
  bibleRevisions?: BibleRevision[];
  artStyleId: string;
  voiceId?: string;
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
  bibleError?: string;
  bible?: ChannelBible;
  bibleRevisions?: BibleRevision[];
  artStyleId: string;
  voiceId?: string;
  createdAt: number;
  timestamp: number;
}

export interface CreateChannelInput {
  name?: JsonValue;
  nicheSeed?: JsonValue;
  language?: JsonValue;
  artStyleId?: JsonValue;
  voiceId?: JsonValue;
}

export interface ValidatedCreateChannel {
  name: string;
  nicheSeed: string;
  language: string;
  artStyleId: string;
  voiceId?: string;
  nameKey: string;
}

export interface UpdateChannelInput {
  id: string;
  name?: string;
  nicheSeed?: string;
  artStyleId?: string;
  voiceId?: string;
  timestamp: number;
}
