// Shared response helpers and metadata/JSON types
import { err, ok, type JsonValue, type LastEditor, type LayerResponse, type PitchContract, type Research } from "@vf/shared";

// Allowed pitch lifecycle statuses
export type PitchStatus =
  | "generating"
  | "pending_review"
  | "revising"
  | "approved"
  | "rejected"
  | "failed"
  | "deleted";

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

// Texts the model writes besides the title and brief: owner summary, production prompt and thumbnail words
export interface PitchTexts {
  summary?: string;
  productionPrompt?: string;
  thumbText?: string;
}

// Candidate returned by the LLM before dedupe
export interface PitchCandidate extends PitchTexts {
  title: string;
  topic: string;
  brief: PitchBrief;
}

// Accepted candidate after dedupe and validation
export interface AcceptedPitchCandidate extends PitchTexts {
  title: string;
  topicKey: string;
  brief: PitchBrief;
}

// Optional pitch content; absent on pitches older than the pitch editor
export interface PitchContent extends PitchTexts {
  source?: "ai" | "owner";
  targetMinutes?: number;
  maxSecondsPerImage?: number;
  research?: Research;
}

// Full DynamoDB item including storage-only fields
export interface PitchRecord extends PitchContent {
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
export interface PitchDto extends PitchContent {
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
  pending_review: ["revising", "approved", "rejected", "deleted"],
  revising: ["pending_review", "failed"],
  approved: [],
  rejected: [],
  failed: ["generating"],
  deleted: [],
};

export function canTransitionPitch(from: PitchStatus, to: PitchStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

// Normalize a topic string into Unicode-safe lowercase alphanumeric tokens (accents stripped, Hebrew/Latin preserved)
export function normalizeTopicKey(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Match a banned phrase only when its normalized tokens appear as a contiguous token sequence
function containsTokenSequence(haystack: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    let matched = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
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

// Validate a structured pitch brief (hook, story, angle, ending each 1..600 chars)
function validatePitchBrief(raw: JsonValue | object | undefined): LayerResponse<PitchBrief> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return err("Validation", "brief must be an object");
  }
  const obj = raw as Record<string, JsonValue | undefined>;
  const fields = ["hook", "story", "angle", "ending"] as const;
  const out: Record<string, string> = {};
  for (const field of fields) {
    const val = obj[field];
    if (typeof val !== "string") {
      return err("Validation", `brief.${field} must be a string`);
    }
    const trimmed = val.trim();
    if (trimmed.length === 0 || trimmed.length > 600) {
      return err("Validation", `brief.${field} must be 1 to 600 characters`);
    }
    out[field] = trimmed;
  }
  return ok({
    hook: out.hook!,
    story: out.story!,
    angle: out.angle!,
    ending: out.ending!,
  });
}

// Longest texts: a generated production prompt is shorter, because many candidates share one reply
export const MAX_SUMMARY_CHARS = 500;
export const MAX_PRODUCTION_PROMPT_CHARS = 8000;
export const MAX_GENERATED_PROMPT_CHARS = 1500;

// Cut an over-long model text at a word break
function clip(raw: JsonValue | undefined, max: number): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const space = head.lastIndexOf(" ");
  return (space > 0 ? head.slice(0, space) : head).trim();
}

// These texts are optional: a bad value is dropped or cut rather than rejecting the pitch
function pitchTexts(obj: Record<string, JsonValue | undefined>, maxPrompt: number): PitchTexts {
  const thumbText = typeof obj.thumbText === "string" ? obj.thumbText.trim() : "";
  const summary = clip(obj.summary, MAX_SUMMARY_CHARS);
  const productionPrompt = clip(obj.productionPrompt, maxPrompt);
  return {
    ...(summary ? { summary } : {}),
    ...(productionPrompt ? { productionPrompt } : {}),
    ...(thumbText && thumbText.length <= 60 ? { thumbText } : {}),
  };
}

// Strictly validate an LLM pitch candidate and return a clean object with known fields only
export function validatePitchCandidate(raw: JsonValue | object | undefined): LayerResponse<PitchCandidate> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return err("Validation", "Pitch candidate must be an object");
  }
  const obj = raw as Record<string, JsonValue | undefined>;
  if (typeof obj.title !== "string") return err("Validation", "title must be a string");
  const title = obj.title.trim();
  if (title.length < 30 || title.length > 70) {
    return err("Validation", "title must be 30 to 70 characters");
  }
  if (typeof obj.topic !== "string") return err("Validation", "topic must be a string");
  const topic = obj.topic.trim();
  if (topic.length < 3 || topic.length > 120) {
    return err("Validation", "topic must be 3 to 120 characters");
  }
  const brief = validatePitchBrief(obj.brief);
  if (!brief.ok) return brief;
  return ok({ title, topic, brief: brief.data, ...pitchTexts(obj, MAX_GENERATED_PROMPT_CHARS) });
}

// Strictly validate a revised pitch reply (title 30..70 and structured brief)
export function validatePitchRevision(
  raw: JsonValue | object | undefined,
): LayerResponse<{ title: string; brief: PitchBrief } & PitchTexts> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return err("Validation", "Revised pitch must be an object");
  }
  const obj = raw as Record<string, JsonValue | undefined>;
  if (typeof obj.title !== "string") return err("Validation", "title must be a string");
  const title = obj.title.trim();
  if (title.length < 30 || title.length > 70) {
    return err("Validation", "title must be 30 to 70 characters");
  }
  const brief = validatePitchBrief(obj.brief);
  if (!brief.ok) return brief;
  return ok({ title, brief: brief.data, ...pitchTexts(obj, MAX_PRODUCTION_PROMPT_CHARS) });
}

// Dedupe candidates by Jaccard >= 0.6, drop invalid or banned candidates without throwing
export function dedupePitchCandidates(input: {
  candidates: PitchCandidate[];
  existingTopicKeys: string[];
  bannedTopics: string[];
  count: number;
}): AcceptedPitchCandidate[] {
  const seenKeys = input.existingTopicKeys.map(normalizeTopicKey).filter(Boolean);
  const bannedPhrases = input.bannedTopics
    .map((b) => normalizeTopicKey(b).split(" ").filter(Boolean))
    .filter((tokens) => tokens.length > 0);
  const kept: AcceptedPitchCandidate[] = [];

  for (const rawCandidate of input.candidates) {
    if (kept.length >= input.count) break;
    const valid = validatePitchCandidate(rawCandidate);
    if (!valid.ok) continue;

    const { title, topic, brief, ...texts } = valid.data;
    const topicKey = normalizeTopicKey(topic);
    if (!topicKey) continue;

    const titleTokens = normalizeTopicKey(title).split(" ").filter(Boolean);
    const topicTokens = topicKey.split(" ").filter(Boolean);
    const isBanned = bannedPhrases.some(
      (phrase) => containsTokenSequence(titleTokens, phrase) || containsTokenSequence(topicTokens, phrase),
    );
    if (isBanned) continue;

    const isDup = seenKeys.some((existing) => tokenJaccard(existing, topicKey) >= 0.6);
    if (isDup) continue;

    seenKeys.push(topicKey);
    kept.push({ title, topicKey, brief, ...texts });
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
    ...(record.summary !== undefined ? { summary: record.summary } : {}),
    ...(record.productionPrompt !== undefined ? { productionPrompt: record.productionPrompt } : {}),
    ...(record.thumbText !== undefined ? { thumbText: record.thumbText } : {}),
    ...(record.source !== undefined ? { source: record.source } : {}),
    ...(record.targetMinutes !== undefined ? { targetMinutes: record.targetMinutes } : {}),
    ...(record.maxSecondsPerImage !== undefined ? { maxSecondsPerImage: record.maxSecondsPerImage } : {}),
    ...(record.research !== undefined ? { research: record.research } : {}),
    ...(record.conceptThumbKey !== undefined ? { conceptThumbKey: record.conceptThumbKey } : {}),
    ...(conceptThumbUrl !== undefined ? { conceptThumbUrl } : {}),
    revisions: record.revisions ?? [],
    ...(record.topicKey !== undefined ? { topicKey: record.topicKey } : {}),
    ...(record.failure !== undefined ? { failure: record.failure } : {}),
    createdAt: record.createdAt,
    timestamp: record.timestamp,
  };
}

// Fields another service may read; the picture is a link, never its storage key
export function toPitchContract(record: Omit<PitchRecord, "lastEditor" | "rejectReason">, thumbnailUrl?: string): PitchContract {
  const { title, status, brief, summary, productionPrompt, targetMinutes, maxSecondsPerImage, research, thumbText, source } = record;
  return {
    status,
    ...(title !== undefined ? { title } : {}),
    ...(brief !== undefined ? { brief: { ...brief } } : {}),
    ...(summary !== undefined ? { summary } : {}),
    ...(productionPrompt !== undefined ? { productionPrompt } : {}),
    ...(targetMinutes !== undefined ? { targetMinutes } : {}),
    ...(maxSecondsPerImage !== undefined ? { maxSecondsPerImage } : {}),
    ...(research !== undefined ? { research } : {}),
    ...(thumbText !== undefined ? { thumbText } : {}),
    ...(source !== undefined ? { source } : {}),
    ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
  };
}
