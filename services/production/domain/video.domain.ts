// Camera moves of image scenes
import type { Motion } from "@vf/production/domain/motion.domain";

// Silence before a reveal
import { PAUSE_SEC } from "@vf/production/domain/sound.domain";

// Shared metadata types and response helpers
import { err, ok, type LastEditor, type LayerResponse, type Visuals } from "@vf/shared";

// Allowed Video lifecycle statuses
export type VideoStatus =
  | "queued"
  | "preparing"
  | "awaiting_script_approval"
  | "rendering"
  | "archiving"
  | "awaiting_approval"
  | "approved"
  | "published"
  | "changes_requested"
  | "rejected"
  | "failed";

export interface CostEntry {
  step: string;
  provider: string;
  model: string;
  usd: number;
  units: number;
  key?: string;
  estimated?: boolean;
}

export interface StepState {
  status: "running" | "done" | "failed";
  startedAt: number;
  finishedAt?: number;
  attempts: number;
  costUsd: number;
}

export interface VideoPackage {
  title: string;
  description: string;
  tags: string[];
  thumbKey: string;
  thumbText: string;
  thumbNote?: string;
  videoKey?: string;
}

export interface DriveArchive {
  fileId: string;
  folderId: string;
  webViewLink: string;
}

// Full DynamoDB record including storage-only fields
export interface VideoRecord {
  owner: string;
  channelId: string;
  id: string;
  pitchId: string;
  status: VideoStatus;
  executionArn?: string;
  attempt?: number;
  visuals?: Visuals;
  steps: Record<string, StepState>;
  scriptKey?: string;
  scenesKey?: string;
  manifestKey?: string;
  sceneCount?: number;
  durationSec?: number;
  costs: Record<string, CostEntry>;
  package?: VideoPackage;
  drive?: DriveArchive;
  reviewComments: Array<{ at: number; text: string; scope: string }>;
  youtubeVideoId?: string;
  failure?: { step: string; message: string };
  needsRender?: boolean;
  createdAt: number;
  timestamp: number;
  lastEditor: LastEditor;
}

// Public read DTO with computed totalCostUsd and storage-only fields stripped
export interface VideoDto {
  id: string;
  channelId: string;
  pitchId: string;
  status: VideoStatus;
  attempt?: number;
  visuals?: Visuals;
  steps: Record<string, StepState>;
  scriptKey?: string;
  scenesKey?: string;
  manifestKey?: string;
  sceneCount?: number;
  durationSec?: number;
  costEntries: CostEntry[];
  totalCostUsd: number;
  package?: VideoPackage & { videoUrl?: string; thumbUrl?: string };
  drive?: DriveArchive;
  reviewComments: Array<{ at: number; text: string; scope: string }>;
  youtubeVideoId?: string;
  failure?: { step: string; message: string };
  needsRender?: boolean;
  createdAt: number;
  timestamp: number;
}

// Pure Video status transition table
const ALLOWED_TRANSITIONS: Record<VideoStatus, readonly VideoStatus[]> = {
  queued: ["preparing", "failed"],
  preparing: ["awaiting_script_approval", "rendering", "awaiting_approval", "failed"],
  awaiting_script_approval: ["preparing", "changes_requested", "rejected"],
  rendering: ["archiving", "awaiting_approval", "failed"],
  archiving: ["awaiting_approval", "failed"],
  awaiting_approval: ["preparing", "approved", "changes_requested", "rejected"],
  changes_requested: ["preparing", "awaiting_approval", "queued", "failed"],
  approved: ["published"],
  published: [],
  rejected: [],
  failed: ["queued", "preparing"],
};

// Statuses in which the render worker accepts a job of the video
export const RENDERABLE_STATUSES: readonly VideoStatus[] = ["preparing", "rendering"];

// Statuses in which a rendered video may be copied to Drive
export const ARCHIVABLE_STATUSES: readonly VideoStatus[] = ["awaiting_approval", "changes_requested", "approved", "published", "rejected"];

// Every status that may move to `to` (used to build write conditions)
export function transitionSources(to: VideoStatus): VideoStatus[] {
  return (Object.keys(ALLOWED_TRANSITIONS) as VideoStatus[]).filter((from) => ALLOWED_TRANSITIONS[from].includes(to));
}

export function canTransitionVideo(from: VideoStatus, to: VideoStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

// Script revision of a video: every rebuild comment asks for a new one
export function scriptRevision(comments: ReadonlyArray<{ scope: string }>): number {
  return comments.filter((comment) => comment.scope === "rebuild").length;
}

// Shortest hook a script may open with
export const MIN_HOOK_CHARS = 20;

export function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

// A letter, digit or combining mark of any language: what may not touch a whole word
const WORD_CHAR = "[\\p{L}\\p{M}\\p{N}_]";

// The topic as whole words, its last one possibly plural
function topicPattern(topic: string): RegExp {
  const words = topic.split(/\s+/).map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"));
  return new RegExp(`(?<!${WORD_CHAR})${words.join("\\s+")}(?:s|es)?(?!${WORD_CHAR})`, "iu");
}

// Banned topics the text mentions as whole words or phrases, ignoring case
export function mentionedTopics(text: string, bannedTopics: string[]): string[] {
  return bannedTopics.filter((banned) => banned.trim() && topicPattern(banned.trim()).test(text));
}

// Validate script hook length, word range, and banned topics
export function validateScript(input: {
  hook: string;
  body: string;
  bannedTopics: string[];
  minWords: number;
  maxWords: number;
}): { valid: boolean; errors: string[]; wordCount: number } {
  const errors: string[] = [];
  if (input.hook.trim().length < MIN_HOOK_CHARS) {
    errors.push(`Hook is too short (minimum ${MIN_HOOK_CHARS} characters).`);
  }
  const combined = `${input.hook} ${input.body}`.trim();
  const wordCount = countWords(combined);
  if (wordCount < input.minWords || wordCount > input.maxWords) {
    errors.push(`Word count ${wordCount} outside target range ${input.minWords}..${input.maxWords}.`);
  }
  for (const banned of mentionedTopics(combined, input.bannedTopics)) {
    errors.push(`Script mentions banned topic "${banned}".`);
  }
  return { valid: errors.length === 0, errors, wordCount };
}

export interface RawScene {
  no: number;
  speech: string;
  overlayText: string;
  visual: SceneVisual;
  visualPrompt: string;
  // The picture's own text inside the assembled visualPrompt (absent on older builds)
  picture?: string;
  // Camera move the scene plan suggested for a still picture
  motion?: Motion;
  // Short silence before the narration, ahead of a reveal
  pause?: true;
  estSeconds: number;
  // 1-based script chapter the scene tells
  chapter?: number;
  // Script revision the scene was planned for (absent: the first)
  revision?: number;
}

// One segment of the script: what is shown, what is said, and when (estimated from the text)
export interface Scene extends RawScene {
  startSec: number;
  endSec: number;
}

export type SceneVisual = "image" | "video";

// Equal to the render worker's manifest limit
export const MAX_SCENES = 120;
// Video clips cost far more than images, so only this share of the scenes may use one
export const MAX_VIDEO_SHARE = 0.2;

// Scenes generated at once; fewer with clips, because each one in flight can pass the cost cap
const IMAGE_CONCURRENCY = 8;
const CLIP_CONCURRENCY = 2;

export function sceneConcurrency(scenes: Array<{ visual?: SceneVisual }>): number {
  return scenes.some((s) => s.visual === "video") ? CLIP_CONCURRENCY : IMAGE_CONCURRENCY;
}

// Follows the picture's own text in every assembled prompt
const NO_TEXT = "no text, letters or captions in the picture";

// Swap the picture's text inside an assembled prompt, so the style it was made with stays
export function replacePicture(scene: { visualPrompt: string; picture?: string }, picture: string): string {
  return scene.visualPrompt.replace(`${scene.picture}, ${NO_TEXT}`, () => `${picture}, ${NO_TEXT}`);
}

// Assemble final scene prompts and decide image or video per scene from bible basePrompt and negativePrompt (motifs reach only the scenes prompt)
export function planScenes(input: {
  rawScenes: RawScene[];
  visuals?: Visuals;
  basePrompt: string;
  negativePrompt: string;
  // The owner's own pacing; scenes then keep their estimate as it is
  maxSecondsPerImage?: number;
}): LayerResponse<Scene[]> {
  if (input.rawScenes.length > MAX_SCENES) {
    return err("Validation", `Script produced ${input.rawScenes.length} scenes; maximum is ${MAX_SCENES}`);
  }
  const visuals = input.visuals ?? "images";
  let videoLeft = visuals === "mixed" ? Math.ceil(input.rawScenes.length * MAX_VIDEO_SHARE) : 0;
  let startSec = 0;
  return ok(
    input.rawScenes.map((scene, idx) => {
      const rounded = Math.round(scene.estSeconds);
      const estSeconds = input.maxSecondsPerImage ? Math.max(1, rounded) : Math.max(6, Math.min(14, rounded));
      const visual: SceneVisual = visuals === "clips" || (scene.visual === "video" && videoLeft > 0) ? "video" : "image";
      if (visual === "video") videoLeft -= 1;
      const planned: Scene = {
        ...scene,
        no: idx + 1,
        estSeconds,
        visual,
        startSec,
        endSec: startSec + estSeconds + (scene.pause ? PAUSE_SEC : 0),
        picture: scene.visualPrompt,
        visualPrompt: [
          input.basePrompt,
          scene.visualPrompt,
          NO_TEXT,
          input.negativePrompt ? `Avoid: ${input.negativePrompt}` : "",
        ]
          .filter(Boolean)
          .join(", "),
      };
      startSec = planned.endSec;
      return planned;
    }),
  );
}

// One scene of the render manifest: an image or a clip, under its narration
export type ManifestSceneInput = {
  no: number;
  audioKey: string;
  durationSec: number;
  overlayText: string;
  motion?: Motion;
  pause?: true;
} & ({ visual: "image"; imageKey: string } | { visual: "video"; clipKey: string });

// Build deterministic 1920x1080 30fps render manifest with summed audio durations
export function buildManifest(input: {
  videoId: string;
  channelId: string;
  scenes: ManifestSceneInput[];
}) {
  let cursor = 0;
  const scenes = input.scenes.map((s) => {
    const startSec = Number(cursor.toFixed(3));
    cursor += s.durationSec + (s.pause ? PAUSE_SEC : 0);
    return { ...s, startSec };
  });
  return {
    videoId: input.videoId,
    channelId: input.channelId,
    totalDurationSec: Number(cursor.toFixed(3)),
    output: { width: 1920, height: 1080, fps: 30, videoCodec: "h264", audioCodec: "aac" },
    scenes,
  };
}

// Per-video spend cap in USD used when the SSM limit is absent or invalid
export const DEFAULT_VIDEO_MAX_USD = 8;
export const DEFAULT_VIDEO_MAX_USD_CLIPS = 20;

// Conservative estimates charged when a provider reports no usable usage
type UsageKind = "chat" | "image" | "speech" | "video";
export const ESTIMATED_USD: Record<UsageKind, number> = { chat: 0.05, image: 0.08, speech: 0.03, video: 1 };
// Voice is priced by text length, so its estimate uses the character count when known
const SPEECH_USD_PER_MILLION_CHARS = 20;

// Provider-reported spend when finite and non-negative, otherwise the estimate (flagged)
export function usageUsd(usage: { usd?: number; chars?: number }, kind: UsageKind): { usd: number; estimated: boolean } {
  const reported = usage.usd;
  if (typeof reported === "number" && Number.isFinite(reported) && reported >= 0) {
    return { usd: reported, estimated: false };
  }
  const chars = usage.chars;
  if (kind === "speech" && typeof chars === "number" && Number.isFinite(chars) && chars > 0) {
    return { usd: (chars * SPEECH_USD_PER_MILLION_CHARS) / 1_000_000, estimated: true };
  }
  return { usd: ESTIMATED_USD[kind], estimated: true };
}

// Parse an SSM cap value; anything but a positive finite number falls back to the default
export function parseVideoMaxUsd(raw: string | undefined, fallback = DEFAULT_VIDEO_MAX_USD): number {
  const n = raw === undefined ? NaN : Number(raw.trim());
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

// Compute total cost and breakdowns by step and by model on read
export function computeCostSummary(entries: CostEntry[]): {
  totalUsd: number;
  byStep: Record<string, number>;
  byModel: Record<string, number>;
} {
  let total = 0;
  const byStep: Record<string, number> = {};
  const byModel: Record<string, number> = {};
  for (const e of entries) {
    total += e.usd;
    byStep[e.step] = Number(((byStep[e.step] ?? 0) + e.usd).toFixed(6));
    byModel[e.model] = Number(((byModel[e.model] ?? 0) + e.usd).toFixed(6));
  }
  return {
    totalUsd: Number(total.toFixed(6)),
    byStep,
    byModel,
  };
}

// Project VideoRecord into public VideoDto with computed totalCostUsd
export function toVideoDto(
  record: VideoRecord,
  urls?: { videoUrl?: string; thumbUrl?: string },
): VideoDto {
  const { totalUsd } = computeCostSummary(Object.values(record.costs ?? {}));
  return {
    id: record.id,
    channelId: record.channelId,
    pitchId: record.pitchId,
    status: record.status,
    ...(record.attempt !== undefined ? { attempt: record.attempt } : {}),
    ...(record.visuals ? { visuals: record.visuals } : {}),
    steps: record.steps ?? {},
    ...(record.scriptKey ? { scriptKey: record.scriptKey } : {}),
    ...(record.scenesKey ? { scenesKey: record.scenesKey } : {}),
    ...(record.manifestKey ? { manifestKey: record.manifestKey } : {}),
    ...(record.sceneCount !== undefined ? { sceneCount: record.sceneCount } : {}),
    ...(record.durationSec !== undefined ? { durationSec: record.durationSec } : {}),
    costEntries: Object.values(record.costs ?? {}),
    totalCostUsd: totalUsd,
    ...(record.package
      ? {
          package: {
            ...record.package,
            ...(urls?.videoUrl ? { videoUrl: urls.videoUrl } : {}),
            ...(urls?.thumbUrl ? { thumbUrl: urls.thumbUrl } : {}),
          },
        }
      : {}),
    ...(record.drive ? { drive: record.drive } : {}),
    reviewComments: record.reviewComments ?? [],
    ...(record.youtubeVideoId ? { youtubeVideoId: record.youtubeVideoId } : {}),
    ...(record.failure ? { failure: record.failure } : {}),
    ...(record.needsRender ? { needsRender: true } : {}),
    createdAt: record.createdAt,
    timestamp: record.timestamp,
  };
}
