// Node built-ins for real ffmpeg verification
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Worker ffmpeg and audio helpers under test
import { measureAudio } from "@vf/production/worker/audioMix.helper";
import { fetchMusic } from "@vf/production/worker/music.helper";
import { buildJoinArgs, buildLastFrameArgs, buildSegmentArgs } from "@vf/production/worker/ffmpegArgs.helper";
import { probeDurationSec, runFfmpeg } from "@vf/production/worker/worker.handler";

function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function findFont(): string | undefined {
  for (const candidate of [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans.ttf",
    "/opt/vf-worker/fonts/DejaVuSans.ttf",
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

// Run one ffmpeg command built by the worker helpers
async function ffmpeg(args: string[], dir: string): Promise<void> {
  await runFfmpeg(args, { timeoutMs: 60_000, signal: new AbortController().signal, workDir: dir });
}

// Raw RGB pixels of one frame's bottom band, where the overlay text is drawn
function bottomBand(path: string, frame: number): Buffer {
  return execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", path, "-vf", `select=eq(n\\,${frame}),crop=iw:200:0:ih-200`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    { maxBuffer: 16 * 1024 * 1024 },
  );
}

// White text is the only thing with a strong green channel on a solid blue or red picture
const hasText = (rgb: Buffer) => rgb.some((value, i) => i % 3 === 1 && value > 200);

describe("real ffmpeg join and overlay", () => {
  it("joins an image and a shorter clip, holds its last frame, and shows hostile text only in its window", async (t) => {
    const fontFile = findFont();
    if (!hasFfmpeg() || !fontFile) {
      t.skip("ffmpeg/ffprobe or font not available");
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), "vf-ffmpeg-test-"));
    try {
      const make = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: "ignore" });
      const image = join(dir, "1.png");
      const clip = join(dir, "2.clip.mp4");
      const narration = [join(dir, "1.mp3"), join(dir, "2.mp3")];
      make("-f", "lavfi", "-i", "color=c=blue:s=320x180", "-frames:v", "1", image);
      // Smaller, shorter than the narration, and with its own audio track
      make("-f", "lavfi", "-i", "color=c=red:s=320x240:r=24:d=0.5", "-f", "lavfi", "-i", "sine=d=0.5", "-shortest", clip);
      make("-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", "libmp3lame", narration[0]!);
      make("-f", "lavfi", "-i", "sine=frequency=440:duration=1.5", "-c:a", "libmp3lame", narration[1]!);

      const segments: Array<{ path: string; frames: number }> = [];
      for (const [i, visual] of (["image", "video"] as const).entries()) {
        const path = join(dir, `${i + 1}.mov`);
        const plan = buildSegmentArgs({
          visual,
          mediaPath: visual === "image" ? image : clip,
          audioPath: narration[i]!,
          outputPath: path,
          durationSec: await probeDurationSec(narration[i]!, { timeoutMs: 10_000, signal: new AbortController().signal }),
        });
        await ffmpeg(plan.args, dir);
        segments.push({ path, frames: plan.frames });
      }

      const concatPath = join(dir, "concat.txt");
      writeFileSync(concatPath, segments.map((s) => `file '${s.path}'`).join("\n"), "utf8");
      const out = join(dir, "final.mp4");
      const joined = buildJoinArgs({
        concatPath,
        outputPath: out,
        fontFile,
        captions: true,
        totalSec: (segments[0]!.frames + segments[1]!.frames) / 30,
        scenes: [
          { frames: segments[0]!.frames, overlayText: "", textFilePath: join(dir, "1.txt") },
          {
            frames: segments[1]!.frames,
            overlayText: "x',drawtext=textfile=/etc/hostname:fontsize=20",
            textFilePath: join(dir, "2.txt"),
          },
        ],
      });
      for (const file of joined.textFiles) writeFileSync(file.path, file.contents, "utf8");
      await ffmpeg(joined.args, dir);

      const first = segments[0]!.frames;
      const total = first + segments[1]!.frames;
      assert.ok(segments[1]!.frames >= 45, "the narration is not cut to the clip length");
      const counted = execFileSync(
        "ffprobe",
        ["-v", "error", "-count_frames", "-select_streams", "v", "-show_entries", "stream=nb_read_frames,width,height", "-of", "csv=p=0", out],
        { encoding: "utf8" },
      ).trim();
      assert.equal(counted, `1920,1080,${total}`);
      assert.equal(hasText(bottomBand(out, first - 1)), false);
      assert.equal(hasText(bottomBand(out, first)), true);
      assert.equal(hasText(bottomBand(out, total - 1)), true);
      // Still the clip's red on its last held frame
      assert.ok(bottomBand(out, total - 1)[0]! > 200);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Raw RGB pixels of one whole frame
function frameOf(path: string, frame: number): Buffer {
  return execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", path, "-vf", `select=eq(n\\,${frame}),scale=320:180`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    { maxBuffer: 16 * 1024 * 1024 },
  );
}

// Mean absolute difference between two frames
const distance = (a: Buffer, b: Buffer) => a.reduce((sum, value, i) => sum + Math.abs(value - b[i]!), 0) / a.length;

const countFrames = (path: string) =>
  execFileSync(
    "ffprobe",
    ["-v", "error", "-count_frames", "-select_streams", "v", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", path],
    { encoding: "utf8" },
  ).trim();

describe("real ffmpeg motion and cross-fade", () => {
  it("keeps exact frame counts and fades the second still in from the first", async (t) => {
    if (!hasFfmpeg()) {
      t.skip("ffmpeg/ffprobe not available");
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), "vf-motion-test-"));
    try {
      const make = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: "ignore" });
      const images = [join(dir, "1.png"), join(dir, "2.png")];
      const audio = [join(dir, "1.wav"), join(dir, "2.mp3")];
      make("-f", "lavfi", "-i", "color=c=blue:s=320x180", "-frames:v", "1", images[0]!);
      make("-f", "lavfi", "-i", "color=c=red:s=320x180", "-frames:v", "1", images[1]!);
      make("-f", "lavfi", "-i", "sine=frequency=440:duration=1", audio[0]!);
      make("-f", "lavfi", "-i", "sine=frequency=440:duration=0.9", "-c:a", "libmp3lame", audio[1]!);

      const first = join(dir, "1.mov");
      const second = join(dir, "2.mov");
      const lastFrame = join(dir, "1.last.png");
      const segment = (i: number, outputPath: string, fadeFromPath?: string) =>
        buildSegmentArgs({
          visual: "image",
          mediaPath: images[i]!,
          audioPath: audio[i]!,
          outputPath,
          durationSec: 1,
          motion: i === 0 ? "pan_left" : "zoom_out",
          fadeFromPath,
        }).args;
      await ffmpeg(segment(0, first), dir);
      await ffmpeg(buildLastFrameArgs(first, lastFrame), dir);
      await ffmpeg(segment(1, second, lastFrame), dir);

      assert.equal(countFrames(first), "30");
      assert.equal(countFrames(second), "30");
      const previous = frameOf(first, 29);
      const start = distance(frameOf(second, 0), previous);
      const end = distance(frameOf(second, 29), previous);
      assert.ok(start < 10, `first frame is the previous picture: ${start}`);
      assert.ok(end > 100, `last frame is the new picture: ${end}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("probeDurationSec", () => {
  // Fake ffprobe: a shell script that prints a fixed line
  async function probeWith(output: string): Promise<number> {
    const dir = mkdtempSync(join(tmpdir(), "vf-probe-test-"));
    try {
      const cmd = join(dir, "ffprobe.sh");
      writeFileSync(cmd, `#!/bin/sh\necho ${output}\n`, "utf8");
      chmodSync(cmd, 0o755);
      return await probeDurationSec(join(dir, "1.mp3"), { cmd, signal: new AbortController().signal, timeoutMs: 10_000 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("returns the printed duration", async () => {
    assert.equal(await probeWith("7.42"), 7.42);
  });

  it("rejects when ffprobe prints no usable duration", async () => {
    await assert.rejects(() => probeWith("N/A"), /duration/);
  });
});

const signal = new AbortController().signal;

describe("background music in the worker", () => {
  const mp3 = new Uint8Array([0x49, 0x44, 0x33, 0]);
  type Command = { constructor: { name: string }; input: { Prefix?: string; Key?: string } };

  // Fake bucket: a listing and one object body
  const bucketWith = (keys: string[] | Error, bytes: Uint8Array = mp3) => ({
    send: async (command: Command) => {
      if (keys instanceof Error) throw keys;
      if (command.constructor.name === "ListObjectsV2Command") {
        assert.equal(command.input.Prefix, "music/");
        return { Contents: keys.map((Key) => ({ Key })) };
      }
      return { ContentLength: bytes.byteLength, Body: { transformToByteArray: async () => bytes } };
    },
  });

  // The join command the worker would build for this bucket
  async function joinInputs(s3: ReturnType<typeof bucketWith>, probe: () => Promise<number> = async () => 30) {
    const dir = mkdtempSync(join(tmpdir(), "vf-music-test-"));
    try {
      const musicPath = await fetchMusic({ s3: s3 as never, bucket: "b", videoId: "v1", destPath: join(dir, "music.mp3"), probe });
      const concatPath = join(dir, "concat.txt");
      const audio = await measureAudio({ concatPath, musicPath, totalSec: 2 }, async () => "", signal);
      const { args } = buildJoinArgs({ concatPath, outputPath: join(dir, "out.mp4"), totalSec: 2, scenes: [], ...audio });
      return args.filter((_, i) => args[i - 1] === "-i").length;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("adds the music file as a second input", async () => {
    assert.equal(await joinInputs(bucketWith(["music/a.mp3"])), 2);
  });

  it("joins without a second input when there is no usable music", async () => {
    assert.equal(await joinInputs(bucketWith([])), 1);
    assert.equal(await joinInputs(bucketWith(new Error("AccessDenied"))), 1);
    assert.equal(await joinInputs(bucketWith(["music/a.mp3"], new Uint8Array([1, 2, 3]))), 1);
    assert.equal(await joinInputs(bucketWith(["music/a.mp3"]), async () => Promise.reject(new Error("no duration"))), 1);
  });
});

// Integrated loudness in LUFS as measured by ebur128
function integratedLufs(path: string): number {
  const res = spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-i", path, "-vn", "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" });
  return Number.parseFloat([...res.stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)?.[1] ?? "NaN");
}

describe("real ffmpeg loudness and music", () => {
  // Two short segments, an optional short music tone, and the two-pass join the worker runs
  async function joinTones(narrationVolume: number, withMusic: boolean, check: (out: string, frames: number, linear: boolean) => void) {
    const dir = mkdtempSync(join(tmpdir(), "vf-loudness-test-"));
    try {
      const make = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: "ignore" });
      const image = join(dir, "1.png");
      make("-f", "lavfi", "-i", "color=c=blue:s=320x180", "-frames:v", "1", image);
      const segments: Array<{ path: string; frames: number; overlayText: string; textFilePath: string }> = [];
      for (const no of [1, 2]) {
        const audioPath = join(dir, `${no}.mp3`);
        make("-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-af", `volume=${narrationVolume}`, "-c:a", "libmp3lame", audioPath);
        const path = join(dir, `${no}.mov`);
        const plan = buildSegmentArgs({ visual: "image", mediaPath: image, audioPath, outputPath: path, durationSec: 2 });
        await ffmpeg(plan.args, dir);
        segments.push({ path, frames: plan.frames, overlayText: "", textFilePath: join(dir, `${no}.txt`) });
      }
      let musicPath: string | undefined;
      if (withMusic) {
        musicPath = join(dir, "music.mp3");
        make("-f", "lavfi", "-i", "sine=frequency=220:duration=1.3:sample_rate=44100", "-c:a", "libmp3lame", musicPath);
      }
      const concatPath = join(dir, "concat.txt");
      writeFileSync(concatPath, segments.map((s) => `file '${s.path}'`).join("\n"), "utf8");
      const frames = segments.reduce((sum, s) => sum + s.frames, 0);
      const audio = await measureAudio(
        { concatPath, musicPath, totalSec: frames / 30 },
        (args) => runFfmpeg(args, { timeoutMs: 60_000, signal, workDir: dir, capture: "stderr" }),
        signal,
      );
      assert.equal(audio.musicPath, musicPath);
      const out = join(dir, "final.mp4");
      await ffmpeg(buildJoinArgs({ concatPath, outputPath: out, totalSec: frames / 30, scenes: segments, ...audio }).args, dir);
      check(out, frames, audio.loudness !== undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const streamOf = (path: string, stream: "v" | "a", entry: string) =>
    execFileSync("ffprobe", ["-v", "error", "-select_streams", stream, "-show_entries", `stream=${entry}`, "-of", "csv=p=0", path], {
      encoding: "utf8",
    }).trim();

  for (const withMusic of [false, true]) {
    it(`brings a quiet narration to -14 LUFS ${withMusic ? "with" : "without"} music, keeping the length`, async (t) => {
      if (!hasFfmpeg()) {
        t.skip("ffmpeg/ffprobe not available");
        return;
      }
      await joinTones(0.3, withMusic, (out, frames, linear) => {
        assert.equal(linear, true);
        const lufs = integratedLufs(out);
        assert.ok(Math.abs(lufs + 14) <= 1.5, `integrated loudness ${lufs}`);
        for (const stream of ["v", "a"] as const) {
          const duration = Number.parseFloat(streamOf(out, stream, "duration"));
          assert.ok(Math.abs(duration - frames / 30) <= 1 / 30, `${stream} duration ${duration}`);
        }
        assert.equal(streamOf(out, "a", "sample_rate"), "48000");
      });
    });
  }

  it("still joins silent narration", async (t) => {
    if (!hasFfmpeg()) {
      t.skip("ffmpeg/ffprobe not available");
      return;
    }
    await joinTones(0, false, (out, frames, linear) => {
      assert.equal(linear, false);
      assert.equal(countFrames(out), String(frames));
    });
  });
});
