// Steps eligible for resuming a failed build workflow
export const RESUMABLE_STEPS: ReadonlySet<string> = new Set([
  "research",
  "script",
  "planScenes",
  "assets",
  "finalize",
  "manifest",
  "render",
]);

// Smallest plausible rendered mp4 and the first-bytes marker of the old stub renderer
export const MIN_VIDEO_BYTES = 10_000;

// Maximum length for sanitized failure messages saved on Video items
export const MAX_FAILURE_MESSAGE_LENGTH = 1000;
