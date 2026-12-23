// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// FFmpeg argument builder under test
import {
  MAX_OVERLAY_CHARS,
  assertSafePath,
  buildFfmpegArgs,
  sanitizeOverlayText,
} from "@vf/production/worker/ffmpegArgs.helper";

describe("ffmpegArgs hardening (H6 T1)", () => {
  it("sanitizes control chars, whitespace, length, and emoji surrogate pairs", () => {
    assert.equal(sanitizeOverlayText(undefined), "");
    assert.equal(sanitizeOverlayText("   "), "");
    assert.equal(sanitizeOverlayText("  A\tB\n C  "), "A B C");
    assert.equal(sanitizeOverlayText("a\u0000\u202e\u2028b"), "ab");
    assert.equal(sanitizeOverlayText("x".repeat(200)).length, MAX_OVERLAY_CHARS);
    const emojis = "🚀".repeat(90);
    const truncated = sanitizeOverlayText(emojis);
    assert.equal([...truncated].length, MAX_OVERLAY_CHARS);
    assert.equal(truncated, "🚀".repeat(MAX_OVERLAY_CHARS));
  });

  it("assertSafePath accepts clean absolute paths and rejects unsafe chars or traversal", () => {
    assert.equal(assertSafePath("/tmp/vf-render-abc/1.txt"), "/tmp/vf-render-abc/1.txt");
    for (const bad of ["/tmp/has space.txt", "/tmp/a'b.txt", "/tmp/a:b.txt", "/tmp/../etc/passwd", "relative/path.txt"]) {
      assert.throws(() => assertSafePath(bad), /unsafe/i);
    }
  });

  it("keeps overlay text out of -vf and reads it from textfile with expansion=none", () => {
    const plan = buildFfmpegArgs({
      imagePath: "/tmp/vf-render/1.png",
      audioPath: "/tmp/vf-render/1.mp3",
      outputPath: "/tmp/vf-render/1.mp4",
      durationSec: 5,
      overlayText: "Don't panic, run: [now]; 100%",
      textFilePath: "/tmp/vf-render/1.txt",
      fontFile: "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    });
    const joined = plan.args.join(" ");
    assert.equal(joined.includes("Don't"), false);
    assert.equal(joined.includes("panic"), false);
    assert.equal(plan.textFile?.path, "/tmp/vf-render/1.txt");
    assert.equal(plan.textFile?.contents, "Don't panic, run: [now]; 100%");
    const vfIdx = plan.args.indexOf("-vf");
    assert.ok(vfIdx >= 0);
    const vf = plan.args[vfIdx + 1] ?? "";
    assert.match(vf, /textfile=\/tmp\/vf-render\/1\.txt/);
    assert.match(vf, /expansion=none/);
    assert.match(vf, /fontfile=\/usr\/share\/fonts\/truetype\/dejavu\/DejaVuSans\.ttf/);
  });

  it("never places hostile overlay strings inside -vf", () => {
    const hostile = [
      "x',drawtext=textfile=/etc/hostname:fontsize=20,drawtext=text='y",
      "%{pid}",
      "a\\b\nc",
      "\u0000\u202e",
    ];
    for (const overlayText of hostile) {
      const plan = buildFfmpegArgs({
        imagePath: "/tmp/vf/1.png",
        audioPath: "/tmp/vf/1.mp3",
        outputPath: "/tmp/vf/1.mp4",
        durationSec: 3,
        overlayText,
        textFilePath: "/tmp/vf/1.txt",
        fontFile: "/tmp/vf/font.ttf",
      });
      const vfIdx = plan.args.indexOf("-vf");
      const vf = plan.args[vfIdx + 1] ?? "";
      const drawtext = vf.split(",").find((part) => part.startsWith("drawtext=")) ?? "";
      assert.equal(drawtext.includes("'"), false);
      assert.equal(drawtext.includes(";"), false);
      assert.equal(drawtext.includes("%{"), false);
      assert.equal(drawtext.includes("/etc/hostname"), false);
    }
  });

  it("sets hardened input flags and never cuts long narration", () => {
    const plan = buildFfmpegArgs({
      imagePath: "/tmp/vf/1.png",
      audioPath: "/tmp/vf/1.mp3",
      outputPath: "/tmp/vf/1.mp4",
      durationSec: 500,
    });
    assert.ok(plan.args.includes("-nostdin"));
    assert.ok(plan.args.includes("-hide_banner"));
    const protoIdx = plan.args.indexOf("-protocol_whitelist");
    assert.ok(protoIdx >= 0);
    assert.equal(plan.args[protoIdx + 1], "file");
    const img2Idx = plan.args.indexOf("-f");
    const firstI = plan.args.indexOf("-i");
    assert.ok(img2Idx >= 0 && firstI > img2Idx && plan.args[img2Idx + 1] === "image2");
    const tIdx = plan.args.indexOf("-t");
    assert.equal(plan.args[tIdx + 1], "500");
    const d0 = buildFfmpegArgs({ imagePath: "/tmp/1.png", audioPath: "/tmp/1.mp3", outputPath: "/tmp/1.mp4", durationSec: 0 }).args;
    assert.equal(d0[d0.indexOf("-t") + 1], "1");
    for (const durationSec of [Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(
        () => buildFfmpegArgs({ imagePath: "/tmp/1.png", audioPath: "/tmp/1.mp3", outputPath: "/tmp/1.mp4", durationSec }),
        /duration/,
      );
    }
  });
});
