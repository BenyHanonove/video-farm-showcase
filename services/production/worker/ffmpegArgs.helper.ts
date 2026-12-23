// Maximum length for rendered overlay captions (in Unicode code points)
export const MAX_OVERLAY_CHARS = 80;

// Absolute worker-generated paths allowed inside ffmpeg filter graphs
const SAFE_PATH_RE = /^\/[A-Za-z0-9._/-]+$/;

// Remove C0/C1 control characters (except ASCII whitespace), bidi controls, and Unicode line/paragraph separators
function stripUnsafeOverlayChars(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const isC0Control = (code >= 0x00 && code <= 0x08) || (code >= 0x0e && code <= 0x1f);
    const isC1Control = code >= 0x7f && code <= 0x9f;
    const isLineSep = code === 0x2028 || code === 0x2029;
    const isBidi = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
    if (!isC0Control && !isC1Control && !isLineSep && !isBidi) out += ch;
  }
  return out;
}

export interface FfmpegScenePlan {
  args: string[];
  textFile?: { path: string; contents: string };
}

// Validate a worker-generated path before embedding it in an ffmpeg filter expression
export function assertSafePath(path: string): string {
  if (!SAFE_PATH_RE.test(path) || path.includes("..")) {
    throw new Error(`Unsafe ffmpeg path: ${path}`);
  }
  return path;
}

// Normalize, strip control chars, collapse whitespace, and cap overlay text on a code-point boundary
export function sanitizeOverlayText(raw: string | undefined): string {
  if (!raw) return "";
  const cleaned = stripUnsafeOverlayChars(raw.normalize("NFC"))
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return [...cleaned].slice(0, MAX_OVERLAY_CHARS).join("");
}

// Build FFmpeg arguments for a single 1920x1080 30fps H.264/AAC scene clip using textfile overlays
export function buildFfmpegArgs(input: {
  imagePath: string;
  audioPath: string;
  outputPath: string;
  durationSec: number;
  overlayText?: string;
  textFilePath?: string;
  fontFile?: string;
}): FfmpegScenePlan {
  // No upper bound: narration must never be cut (the render deadline bounds runaway jobs)
  if (!Number.isFinite(input.durationSec)) {
    throw new Error(`Validation: scene duration is not finite: ${input.durationSec}`);
  }
  const safeDuration = Math.max(1, input.durationSec);
  const frames = Math.max(1, Math.round(safeDuration * 30));
  const filters = [
    "scale=1920:1080:force_original_aspect_ratio=increase",
    "crop=1920:1080",
    `zoompan=z='min(zoom+0.0005,1.08)':d=${frames}:s=1920x1080:fps=30`,
  ];

  const sanitized = sanitizeOverlayText(input.overlayText);
  let textFile: { path: string; contents: string } | undefined;
  if (sanitized && input.textFilePath && input.fontFile) {
    const safeTextFile = assertSafePath(input.textFilePath);
    const safeFontFile = assertSafePath(input.fontFile);
    textFile = { path: safeTextFile, contents: sanitized };
    filters.push(
      `drawtext=textfile=${safeTextFile}:expansion=none:fontfile=${safeFontFile}:fontcolor=white:fontsize=56:box=1:boxcolor=black@0.45:x=(w-text_w)/2:y=h-140`,
    );
  }

  return {
    args: [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-protocol_whitelist",
      "file",
      "-f",
      "image2",
      "-loop",
      "1",
      "-i",
      input.imagePath,
      "-protocol_whitelist",
      "file",
      "-i",
      input.audioPath,
      "-vf",
      filters.join(","),
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-t",
      String(safeDuration),
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-r",
      "30",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-shortest",
      input.outputPath,
    ],
    ...(textFile ? { textFile } : {}),
  };
}
