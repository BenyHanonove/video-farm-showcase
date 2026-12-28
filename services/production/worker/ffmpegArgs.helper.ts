// Audio mix and loudness filters, and motion names
import { audioInputs, outputAudioGraph, type Loudness } from "@vf/production/worker/audioMix.helper";
import type { Motion } from "@vf/production/domain/motion.domain";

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

const FPS = 30;
const BASE_ARGS = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];
const LOCAL_ONLY = ["-protocol_whitelist", "file"];
const fillFrame = (width: number, height: number) =>
  `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`;
const FILL_FRAME = fillFrame(1920, 1080);
// zoompan rounds its window to whole pixels, so stills are upscaled first to stop jitter
const FILL_STILL = fillFrame(3840, 2160);
export const FADE_FRAMES = 8;
const ZOOM_SPAN = 0.18;
const MAX_ZOOM = 1 + ZOOM_SPAN;

// One camera move across the whole segment ("on" is the output frame number)
function zoompanFilter(motion: Motion, frames: number): string {
  const progress = `on/${Math.max(1, frames - 1)}`;
  const centerX = "(iw-iw/zoom)/2";
  const centerY = "(ih-ih/zoom)/2";
  const moves: Record<Motion, { z: string; x: string }> = {
    zoom_in: { z: `min(1+${ZOOM_SPAN}*${progress},${MAX_ZOOM})`, x: centerX },
    zoom_out: { z: `max(${MAX_ZOOM}-${ZOOM_SPAN}*${progress},1)`, x: centerX },
    pan_left: { z: `${MAX_ZOOM}`, x: `(iw-iw/zoom)*(1-${progress})` },
    pan_right: { z: `${MAX_ZOOM}`, x: `(iw-iw/zoom)*${progress}` },
  };
  const { z, x } = moves[motion];
  return `zoompan=z='${z}':x='${x}':y='${centerY}':d=${frames}:s=1920x1080:fps=${FPS}`;
}

// One 1920x1080 30fps segment without text: moving image or clip (held on its last frame) under the narration.
// PCM audio and a whole number of frames keep segments the exact same length, so the join cannot drift.
export function buildSegmentArgs(input: {
  visual: "image" | "video";
  mediaPath: string;
  audioPath: string;
  outputPath: string;
  durationSec: number;
  // Silence held before the narration starts
  pauseSec?: number;
  // Images only: the camera move, and the previous picture to cross-fade from
  motion?: Motion;
  fadeFromPath?: string;
}): { args: string[]; frames: number } {
  // No upper bound: narration must never be cut (the render deadline bounds runaway jobs)
  if (!Number.isFinite(input.durationSec)) {
    throw new Error(`Validation: scene duration is not finite: ${input.durationSec}`);
  }
  const pauseSec = input.pauseSec ?? 0;
  const frames = Math.ceil(Math.max(1, input.durationSec + pauseSec) * FPS);
  const isImage = input.visual === "image";
  const filter = isImage
    ? `${FILL_STILL},${zoompanFilter(input.motion ?? "zoom_in", frames)}`
    : `setpts=PTS-STARTPTS,${FILL_FRAME},fps=${FPS},tpad=stop=-1:stop_mode=clone`;
  const media = isImage ? ["-f", "image2", "-loop", "1"] : ["-f", "mov"];

  // The previous still fades out on top of the new picture, inside the same number of frames
  const fadeFrom = isImage ? input.fadeFromPath : undefined;
  const fadeFrames = Math.min(FADE_FRAMES, Math.floor(frames / 4));
  const fadeInput = fadeFrom
    ? [...LOCAL_ONLY, "-f", "image2", "-loop", "1", "-framerate", String(FPS), "-t", String(fadeFrames / FPS), "-i", fadeFrom]
    : [];
  const video = fadeFrom
    ? [
        "-filter_complex",
        `[0:v]${filter}[base];[2:v]${FILL_FRAME},format=yuva420p,fade=t=out:start_frame=0:nb_frames=${fadeFrames}:alpha=1[previous];[base][previous]overlay=eof_action=pass[v]`,
      ]
    : ["-vf", filter];

  return {
    frames,
    args: [
      ...BASE_ARGS,
      ...LOCAL_ONLY,
      ...media,
      "-i",
      input.mediaPath,
      ...LOCAL_ONLY,
      "-i",
      input.audioPath,
      ...fadeInput,
      ...video,
      "-af",
      pauseSec > 0 ? `adelay=${Math.round(pauseSec * 1000)}:all=1,apad` : "apad",
      // Only the picture's video stream: some clips carry their own audio
      "-map",
      fadeFrom ? "[v]" : "0:v:0",
      "-map",
      "1:a:0",
      "-frames:v",
      String(frames),
      "-t",
      String(frames / FPS),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "16",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "pcm_s16le",
      "-ar",
      "48000",
      "-ac",
      "2",
      input.outputPath,
    ],
  };
}

// The last picture of a rendered segment: every frame overwrites the same file, so the final one stays
export function buildLastFrameArgs(segmentPath: string, outputPath: string): string[] {
  return [...BASE_ARGS, ...LOCAL_ONLY, "-f", "mov", "-sseof", "-0.5", "-i", segmentPath, "-map", "0:v:0", "-update", "1", outputPath];
}

// Join the segments, mix in the music and normalize loudness. Captions are off by the owner's choice; when asked for, each scene's text is drawn only during that scene
export function buildJoinArgs(input: {
  concatPath: string;
  outputPath: string;
  fontFile?: string;
  captions?: boolean;
  totalSec: number;
  musicPath?: string;
  loudness?: Loudness;
  scenes: Array<{ frames: number; overlayText: string; textFilePath: string }>;
}): { args: string[]; textFiles: Array<{ path: string; contents: string }> } {
  const textFiles: Array<{ path: string; contents: string }> = [];
  const filters: string[] = [];
  let startFrame = 0;
  for (const scene of input.scenes) {
    const endFrame = startFrame + scene.frames;
    const contents = sanitizeOverlayText(scene.overlayText);
    if (input.captions && contents && input.fontFile) {
      const path = assertSafePath(scene.textFilePath);
      textFiles.push({ path, contents });
      // Half a frame early on both ends, so rounded timestamps fall in the right scene
      const from = ((startFrame - 0.5) / FPS).toFixed(4);
      const to = ((endFrame - 0.5) / FPS).toFixed(4);
      filters.push(
        `drawtext=textfile=${path}:expansion=none:fontfile=${assertSafePath(input.fontFile)}:fontcolor=white:fontsize=56:box=1:boxcolor=black@0.45:x=(w-text_w)/2:y=h-140:enable=between(t\\,${from}\\,${to})`,
      );
    }
    startFrame = endFrame;
  }

  return {
    textFiles,
    args: [
      ...BASE_ARGS,
      ...audioInputs(input.concatPath, input.musicPath),
      "-filter_complex",
      outputAudioGraph(input),
      "-map",
      "0:v:0",
      "-map",
      "[a]",
      ...(filters.length > 0 ? ["-vf", filters.join(",")] : []),
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-r",
      String(FPS),
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ar",
      "48000",
      input.outputPath,
    ],
  };
}
