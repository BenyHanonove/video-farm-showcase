// Shared metadata types
import type { LastEditor } from "@vf/shared";

// Allowed pitch lifecycle statuses
export type PitchStatus =
  | "generating"
  | "pending_review"
  | "revising"
  | "approved"
  | "rejected"
  | "failed";

// Structured pitch brief
export interface PitchBrief {
  hook: string;
  story: string;
  angle: string;
  ending: string;
}

export interface PitchRevision {
  n: number;
  title: string;
  brief: PitchBrief;
  conceptThumbKey?: string;
  comment?: string;
  at: number;
}

// Candidate returned by the LLM before dedupe
export interface PitchCandidate {
  title: string;
  topic: string;
  brief: PitchBrief;
}

// Accepted candidate after dedupe and validation
export interface AcceptedPitchCandidate {
  title: string;
  topicKey: string;
  brief: PitchBrief;
}

// Full DynamoDB item including storage-only fields
export interface PitchRecord {
  owner: string;
  channelId: string;
  id: string;
  status: PitchStatus;
  statusCreatedAt: string;
  revision: number;
  title?: string;
  brief?: PitchBrief;
  conceptThumbKey?: string;
  revisions: PitchRevision[];
  topicKey?: string;
  failure?: { step: string; message: string };
  rejectReason?: string;
  createdAt: number;
  timestamp: number;
  lastEditor: LastEditor;
}

// Public read DTO with storage-only fields stripped
export interface PitchDto {
  id: string;
  channelId: string;
  status: PitchStatus;
  revision: number;
  title?: string;
  brief?: PitchBrief;
  conceptThumbKey?: string;
  conceptThumbUrl?: string;
  revisions: PitchRevision[];
  topicKey?: string;
  failure?: { step: string; message: string };
  createdAt: number;
  timestamp: number;
}

// Pure allowed status transition table
const ALLOWED_TRANSITIONS: Record<PitchStatus, readonly PitchStatus[]> = {
  generating: ["pending_review", "failed"],
  pending_review: ["revising", "approved", "rejected"],
  revising: ["pending_review", "failed"],
  approved: [],
  rejected: [],
  failed: ["generating"],
};

export function canTransitionPitch(from: PitchStatus, to: PitchStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

// Normalize a topic string into lowercase alphanumeric tokens
export function normalizeTopicKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Compute token-Jaccard similarity between two normalized topic strings
export function tokenJaccard(a: string, b: string): number {
  const setA = new Set(normalizeTopicKey(a).split(" ").filter(Boolean));
  const setB = new Set(normalizeTopicKey(b).split(" ").filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

// Dedupe candidates by Jaccard >= 0.6, drop banned topics, and check title length 30..70
export function dedupePitchCandidates(input: {
  candidates: PitchCandidate[];
  existingTopicKeys: string[];
  bannedTopics: string[];
  count: number;
}): AcceptedPitchCandidate[] {
  const seenKeys = input.existingTopicKeys.map(normalizeTopicKey).filter(Boolean);
  const banned = input.bannedTopics.map((b) => b.toLowerCase().trim()).filter(Boolean);
  const kept: AcceptedPitchCandidate[] = [];

  for (const candidate of input.candidates) {
    if (kept.length >= input.count) break;
    const title = candidate.title.trim();
    if (title.length < 30 || title.length > 70) continue;

    const topicKey = normalizeTopicKey(candidate.topic);
    if (!topicKey) continue;

    const combined = `${title} ${topicKey}`.toLowerCase();
    if (banned.some((word) => combined.includes(word))) continue;

    const isDup = seenKeys.some((existing) => tokenJaccard(existing, topicKey) >= 0.6);
    if (isDup) continue;

    seenKeys.push(topicKey);
    kept.push({ title, topicKey, brief: candidate.brief });
  }

  return kept;
}

// Append a pitch revision and keep only the last 10 entries
export function appendPitchRevision(
  existing: PitchRevision[] | undefined,
  entry: PitchRevision,
): PitchRevision[] {
  return [...(existing ?? []), entry].slice(-10);
}

// Strip storage-only fields when projecting a PitchDto
export function toPitchDto(
  record: Omit<PitchRecord, "lastEditor" | "rejectReason">,
  conceptThumbUrl?: string,
): PitchDto {
  return {
    id: record.id,
    channelId: record.channelId,
    status: record.status,
    revision: record.revision,
    ...(record.title !== undefined ? { title: record.title } : {}),
    ...(record.brief !== undefined ? { brief: record.brief } : {}),
    ...(record.conceptThumbKey !== undefined ? { conceptThumbKey: record.conceptThumbKey } : {}),
    ...(conceptThumbUrl !== undefined ? { conceptThumbUrl } : {}),
    revisions: record.revisions ?? [],
    ...(record.topicKey !== undefined ? { topicKey: record.topicKey } : {}),
    ...(record.failure !== undefined ? { failure: record.failure } : {}),
    createdAt: record.createdAt,
    timestamp: record.timestamp,
  };
}
