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

// Marker identifying stub render output that must never be approved for publication
export const STUB_MARKER = "VF_RENDER_STUB_MP4";

// Maximum length for sanitized failure messages saved on Video items
export const MAX_FAILURE_MESSAGE_LENGTH = 1000;
