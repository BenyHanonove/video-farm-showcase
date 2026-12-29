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

// Archive calls in one job run: each uploads for up to 200 seconds, so three stay within the application Lambda's 840
export const ARCHIVE_CALLS_PER_JOB = 3;
// Jobs one archive request may chain (about three hours)
export const MAX_ARCHIVE_ROUNDS = 20;
// Archive calls of one workflow run (the same three hours)
export const MAX_ARCHIVE_STEP_ROUNDS = 60;

// Maximum length for sanitized failure messages saved on Video items
export const MAX_FAILURE_MESSAGE_LENGTH = 1000;
