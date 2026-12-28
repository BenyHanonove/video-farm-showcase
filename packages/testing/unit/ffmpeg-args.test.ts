// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// FFmpeg argument builder under test
import {
  MAX_OVERLAY_CHARS,
  assertSafePath,
  buildJoinArgs,
  buildLastFrameArgs,
  buildSegmentArgs,
  sanitizeOverlayText,
} from "@vf/production/worker/ffmpegArgs.helper";

// Motion names
import { MOTIONS, type Motion } from "@vf/production/domain/motion.domain";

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

  const FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
  it("draws no captions unless asked to", () => {
    const plan = buildJoinArgs({
      concatPath: "/tmp/vf/concat.txt",
      outputPath: "/tmp/vf/final.mp4",
      totalSec: 3,
      fontFile: FONT,
      scenes: [{ frames: 90, overlayText: "1999", textFilePath: "/tmp/vf/1.txt" }],
    });
    assert.deepEqual(plan.textFiles, []);
    assert.ok(!plan.args.includes("-vf"));
  });

  const join = (overlayText: string, fontFile: string | undefined = FONT) =>
    buildJoinArgs({
      concatPath: "/tmp/vf/concat.txt",
      outputPath: "/tmp/vf/final.mp4",
      totalSec: 3,
      fontFile,
      captions: true,
      scenes: [{ frames: 90, overlayText, textFilePath: "/tmp/vf/1.txt" }],
    });
  const filterOf = (args: string[]) => (args.includes("-vf") ? (args[args.indexOf("-vf") + 1] ?? "") : "");
  const segment = (visual: "image" | "video", durationSec: number) =>
    buildSegmentArgs({ visual, mediaPath: "/tmp/vf/1.in", audioPath: "/tmp/vf/1.mp3", outputPath: "/tmp/vf/1.mov", durationSec });

  it("keeps overlay text out of -vf and reads it from textfile with expansion=none", () => {
    const plan = join("Don't panic, run: [now]; 100%");
    assert.equal(plan.args.join(" ").includes("panic"), false);
    assert.deepEqual(plan.textFiles, [{ path: "/tmp/vf/1.txt", contents: "Don't panic, run: [now]; 100%" }]);
    const vf = filterOf(plan.args);
    assert.match(vf, /textfile=\/tmp\/vf\/1\.txt/);
    assert.match(vf, /expansion=none/);
    assert.ok(vf.includes(`fontfile=${FONT}`));
  });

  it("never places hostile overlay strings inside -vf", () => {
    const hostile = [
      "x',drawtext=textfile=/etc/hostname:fontsize=20,drawtext=text='y",
      "%{pid}",
      "a\\b\nc",
      "\u0000\u202e",
    ];
    for (const overlayText of hostile) {
      const vf = filterOf(join(overlayText).args);
      assert.equal(vf.includes("'"), false);
      assert.equal(vf.includes(";"), false);
      assert.equal(vf.includes("%{"), false);
      assert.equal(vf.includes("/etc/hostname"), false);
    }
  });

  it("times each text from the frame counts of the scenes before it", () => {
    const plan = buildJoinArgs({
      concatPath: "/tmp/vf/concat.txt",
      outputPath: "/tmp/vf/final.mp4",
      totalSec: 3,
      fontFile: FONT,
      captions: true,
      scenes: [
        { frames: 100, overlayText: "", textFilePath: "/tmp/vf/1.txt" },
        { frames: 45, overlayText: "TWO", textFilePath: "/tmp/vf/2.txt" },
        { frames: 30, overlayText: "THREE", textFilePath: "/tmp/vf/3.txt" },
      ],
    });
    const vf = filterOf(plan.args);
    assert.equal(plan.textFiles.length, 2);
    assert.ok(vf.includes("enable=between(t\\,3.3167\\,4.8167)"), vf);
    assert.ok(vf.includes("enable=between(t\\,4.8167\\,5.8167)"), vf);
  });

  it("joins without a text filter when there is no text or no font", () => {
    assert.equal(join("").args.includes("-vf"), false);
    assert.equal(join("hello", "").args.includes("-vf"), false);
  });

  it("sets hardened input flags and never cuts long narration", () => {
    for (const visual of ["image", "video"] as const) {
      const { args, frames } = segment(visual, 500.01);
      assert.ok(args.includes("-nostdin"));
      assert.ok(args.includes("-hide_banner"));
      assert.equal(args.filter((a) => a === "-protocol_whitelist").length, 2);
      const demuxer = args[args.indexOf("-f") + 1];
      assert.equal(demuxer, visual === "image" ? "image2" : "mov");
      assert.ok(args.indexOf("-i") > args.indexOf("-f"));
      assert.equal(frames, 15001);
      assert.equal(args[args.indexOf("-t") + 1], String(15001 / 30));
      // Only the video stream of the picture input; narration is the audio
      assert.deepEqual(args.filter((_, i) => args[i - 1] === "-map"), ["0:v:0", "1:a:0"]);
    }
    assert.equal(segment("image", 0).frames, 30);
    for (const durationSec of [Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => segment("image", durationSec), /duration/);
    }
  });
});

describe("ffmpegArgs motion and cross-fade", () => {
  const build = (extra: { visual?: "image" | "video"; motion?: Motion; fadeFromPath?: string; durationSec?: number; pauseSec?: number } = {}) =>
    buildSegmentArgs({
      visual: "image",
      mediaPath: "/tmp/vf/2.png",
      audioPath: "/tmp/vf/2.mp3",
      outputPath: "/tmp/vf/2.mov",
      durationSec: 4,
      ...extra,
    });
  const valueOf = (args: string[], flag: string) => (args.includes(flag) ? (args[args.indexOf(flag) + 1] ?? "") : "");
  const mapsOf = (args: string[]) => args.filter((_, i) => args[i - 1] === "-map");

  it("gives every motion its own zoompan, never zooming past 1.18", () => {
    const filters = MOTIONS.map((motion) => valueOf(build({ motion }).args, "-vf"));
    assert.equal(new Set(filters).size, MOTIONS.length);
    for (const vf of filters) {
      const zoom = /zoompan=z='([^']*)'/.exec(vf)?.[1] ?? "";
      const numbers = zoom.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
      assert.ok(numbers.filter((n) => n > 1.18 && n < 2).length === 0, zoom);
      assert.ok(vf.includes("s=1920x1080:fps=30"), vf);
      // Upscaled first: zoompan rounds to whole pixels, which jitters at 1080p
      const upscale = vf.indexOf("scale=3840:2160");
      assert.ok(upscale >= 0 && upscale < vf.indexOf("zoompan"), vf);
      assert.ok(vf.includes("crop=3840:2160"), vf);
    }
    assert.equal(valueOf(build().args, "-vf"), valueOf(build({ motion: "zoom_in" }).args, "-vf"));
  });

  it("fades the previous still out with a filter graph", () => {
    const { args, frames } = build({ fadeFromPath: "/tmp/vf/1.last.png" });
    const graph = valueOf(args, "-filter_complex");
    assert.match(graph, /fade=t=out:start_frame=0:nb_frames=8:alpha=1/);
    assert.match(graph, /overlay=eof_action=pass/);
    assert.equal(args.includes("-vf"), false);
    assert.ok(args.includes("/tmp/vf/1.last.png"));
    assert.equal(args.filter((a) => a === "-protocol_whitelist").length, 3);
    assert.deepEqual(mapsOf(args), ["[v]", "1:a:0"]);
    assert.equal(valueOf(args, "-frames:v"), String(frames));
    // A very short scene gets a shorter fade
    assert.match(valueOf(build({ fadeFromPath: "/tmp/vf/1.last.png", durationSec: 1 }).args, "-filter_complex"), /nb_frames=7:/);
  });

  it("adds nothing without a previous still, and a clip ignores motion and fade", () => {
    const plain = build();
    assert.equal(plain.args.includes("-filter_complex"), false);
    assert.deepEqual(mapsOf(plain.args), ["0:v:0", "1:a:0"]);
    assert.deepEqual(
      build({ visual: "video", motion: "pan_left", fadeFromPath: "/tmp/vf/1.last.png" }).args,
      build({ visual: "video" }).args,
    );
  });

  it("opens a paused scene with silence and lengthens it by the pause", () => {
    const { args, frames } = build({ durationSec: 2, pauseSec: 0.6 });
    assert.equal(frames, 78);
    assert.equal(valueOf(args, "-frames:v"), "78");
    assert.equal(valueOf(args, "-t"), String(78 / 30));
    assert.equal(valueOf(args, "-af"), "adelay=600:all=1,apad");
  });

  it("is unchanged without a pause", () => {
    assert.deepEqual(build({ durationSec: 2, pauseSec: 0 }).args, build({ durationSec: 2 }).args);
    assert.equal(valueOf(build().args, "-af"), "apad");
  });

  it("extracts the last frame of a segment into one picture", () => {
    const args = buildLastFrameArgs("/tmp/vf/1.mov", "/tmp/vf/1.last.png");
    assert.ok(args.indexOf("-sseof") < args.indexOf("-i"));
    assert.equal(valueOf(args, "-i"), "/tmp/vf/1.mov");
    assert.equal(valueOf(args, "-update"), "1");
    assert.equal(args.at(-1), "/tmp/vf/1.last.png");
    assert.ok(args.includes("-protocol_whitelist"));
  });
});
