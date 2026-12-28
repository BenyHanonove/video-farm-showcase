// Node built-ins for real ffmpeg verification
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Worker ffmpeg helpers under test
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
