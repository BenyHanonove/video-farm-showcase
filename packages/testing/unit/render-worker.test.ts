// Node built-ins for real ffmpeg verification
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Worker ffmpeg helpers under test
import { buildFfmpegArgs } from "@vf/production/worker/ffmpegArgs.helper";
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

describe("real ffmpeg overlay rendering (H6 T1)", () => {
  it("renders punctuation and hostile injection string safely without leaking /etc/hostname", async (t) => {
    if (!hasFfmpeg()) {
      t.skip("ffmpeg/ffprobe not available on PATH");
      return;
    }
    const fontFile = findFont();
    const dir = mkdtempSync(join(tmpdir(), "vf-ffmpeg-test-"));
    try {
      const img = join(dir, "1.png");
      const aud = join(dir, "1.mp3");
      const outOk = join(dir, "ok.mp4");
      const outHostile = join(dir, "hostile.mp4");
      const txtOk = join(dir, "ok.txt");
      const txtHostile = join(dir, "hostile.txt");

      execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=blue:s=320x180:d=1", "-frames:v", "1", img], { stdio: "ignore" });
      execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", "libmp3lame", aud], { stdio: "ignore" });

      const planOk = buildFfmpegArgs({
        imagePath: img,
        audioPath: aud,
        outputPath: outOk,
        durationSec: 1,
        overlayText: "Don't panic, run: [now]; 100%",
        textFilePath: txtOk,
        fontFile,
      });
      if (planOk.textFile) writeFileSync(planOk.textFile.path, planOk.textFile.contents, "utf8");
      await runFfmpeg(planOk.args, { timeoutMs: 30_000, signal: new AbortController().signal, workDir: dir });
      assert.ok(statSync(outOk).size > 0);

      const planHostile = buildFfmpegArgs({
        imagePath: img,
        audioPath: aud,
        outputPath: outHostile,
        durationSec: 1,
        overlayText: "x',drawtext=textfile=/etc/hostname:fontsize=20,drawtext=text='y",
        textFilePath: txtHostile,
        fontFile,
      });
      if (planHostile.textFile) writeFileSync(planHostile.textFile.path, planHostile.textFile.contents, "utf8");
      await runFfmpeg(planHostile.args, { timeoutMs: 30_000, signal: new AbortController().signal, workDir: dir });
      assert.ok(statSync(outHostile).size > 0);

      const streams = execFileSync(
        "ffprobe",
        ["-v", "error", "-select_streams", "v", "-show_entries", "stream=codec_name", "-of", "csv=p=0", outHostile],
        { encoding: "utf8" },
      ).trim();
      assert.equal(streams.split(/\r?\n/).length, 1);

      if (existsSync("/etc/hostname")) {
        const host = readFileSync("/etc/hostname", "utf8").trim();
        if (host.length >= 4) {
          assert.equal(readFileSync(outHostile).includes(Buffer.from(host)), false);
        }
      }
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
