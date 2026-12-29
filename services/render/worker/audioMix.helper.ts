// Shared logger
import { logger } from "@vf/shared";

// Loudness target, and the level of the music before it is mixed (about 13 LU under the narration)
// TP is set 1 dB under the -1.5 dBTP limit, because the resample and AAC encode that follow add peaks
const TARGET = "I=-14:TP=-2.5:LRA=11";
const MUSIC_TARGET = "I=-34:TP=-2:LRA=11";
const MUSIC_FADE_SEC = 3;
const LOCAL_ONLY = ["-protocol_whitelist", "file"];

// Values of the first loudnorm pass, fed back into the second
export interface Loudness {
  inputI: number;
  inputTp: number;
  inputLra: number;
  inputThresh: number;
  targetOffset: number;
}

// Narration segments joined, plus the looped music track when there is one
export function audioInputs(concatPath: string, musicPath?: string): string[] {
  const narration = [...LOCAL_ONLY, "-f", "concat", "-safe", "0", "-i", concatPath];
  return musicPath ? [...narration, "-stream_loop", "-1", ...LOCAL_ONLY, "-f", "mp3", "-i", musicPath] : narration;
}

// Mix (music looped, cut to the video length, faded out) and then the given loudnorm pass; output label [a]
function audioGraph(input: { musicPath?: string; totalSec: number }, loudnorm: string): string {
  if (!input.musicPath) return `[0:a]${loudnorm}[a]`;
  const fade = Math.min(MUSIC_FADE_SEC, input.totalSec);
  const music = `[1:a]loudnorm=${MUSIC_TARGET},aresample=48000,aformat=channel_layouts=stereo,atrim=duration=${input.totalSec},afade=t=out:st=${input.totalSec - fade}:d=${fade}[music]`;
  return `${music};[0:a][music]amix=inputs=2:duration=first:normalize=0,${loudnorm}[a]`;
}

// Second pass: linear with a measurement, single pass without; loudnorm upsamples, so resample back
export function outputAudioGraph(input: { musicPath?: string; totalSec: number; loudness?: Loudness }): string {
  const m = input.loudness;
  const measured = m
    ? `:measured_I=${m.inputI}:measured_TP=${m.inputTp}:measured_LRA=${m.inputLra}:measured_thresh=${m.inputThresh}:offset=${m.targetOffset}:linear=true`
    : "";
  return audioGraph(input, `loudnorm=${TARGET}${measured},aresample=48000`);
}

// First pass: audio only, nothing written; the report is printed at info level
export function buildMeasureArgs(input: { concatPath: string; musicPath?: string; totalSec: number }): string[] {
  return [
    "-nostdin",
    "-hide_banner",
    "-nostats",
    "-loglevel",
    "info",
    ...audioInputs(input.concatPath, input.musicPath),
    "-filter_complex",
    audioGraph(input, `loudnorm=${TARGET}:print_format=json`),
    "-map",
    "[a]",
    "-f",
    "null",
    "-",
  ];
}

// The measured values, or nothing when one is missing or outside what the second pass accepts (silence gives -inf)
export function parseLoudness(stderr: string): Loudness | undefined {
  const read = (name: string, min: number, max: number): number | undefined => {
    const raw = [...stderr.matchAll(new RegExp(`"${name}"\\s*:\\s*"([^"]*)"`, "g"))].at(-1)?.[1];
    const value = raw ? Number(raw) : Number.NaN;
    return value >= min && value <= max ? value : undefined;
  };
  const inputI = read("input_i", -99, 0);
  const inputTp = read("input_tp", -99, 99);
  const inputLra = read("input_lra", 0, 99);
  const inputThresh = read("input_thresh", -99, 0);
  const targetOffset = read("target_offset", -99, 99);
  if (
    inputI === undefined ||
    inputTp === undefined ||
    inputLra === undefined ||
    inputThresh === undefined ||
    targetOffset === undefined
  ) {
    return undefined;
  }
  return { inputI, inputTp, inputLra, inputThresh, targetOffset };
}

// Measure what the join will play. Music that breaks the measurement is dropped; a failed measurement is not fatal
export async function measureAudio(
  input: { concatPath: string; musicPath?: string; totalSec: number },
  run: (args: string[]) => Promise<string>,
  signal: AbortSignal,
): Promise<{ musicPath?: string; loudness?: Loudness }> {
  try {
    const loudness = parseLoudness(await run(buildMeasureArgs(input)));
    return { ...(input.musicPath ? { musicPath: input.musicPath } : {}), ...(loudness ? { loudness } : {}) };
  } catch (err) {
    if (signal.aborted) throw err;
    logger.error(err instanceof Error ? err : new Error(String(err)), { stage: "measureAudio", music: Boolean(input.musicPath) });
    return input.musicPath ? measureAudio({ ...input, musicPath: undefined }, run, signal) : {};
  }
}
