// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Domain functions under test
import {
  buildManifest,
  canTransitionVideo,
  computeCostSummary,
  planScenes,
  validateScript,
} from "@vf/production/domain/video.domain";

describe("production domain", () => {
  it("enforces allowed Video status transitions", () => {
    assert.equal(canTransitionVideo("queued", "preparing"), true);
    assert.equal(canTransitionVideo("preparing", "rendering"), true);
    assert.equal(canTransitionVideo("awaiting_approval", "approved"), true);
    assert.equal(canTransitionVideo("approved", "published"), true);
    assert.equal(canTransitionVideo("published", "failed"), false);
    assert.equal(canTransitionVideo("failed", "queued"), true);
  });

  it("validates script hook, word count, and banned topics", () => {
    const okRes = validateScript({
      hook: "Thirty seconds of silence changed deep space exploration forever.",
      body: "word ".repeat(200),
      bannedTopics: ["aliens"],
      minWords: 100,
      maxWords: 500,
    });
    assert.equal(okRes.valid, true);

    const bad = validateScript({
      hook: "Hi",
      body: "aliens took the probe",
      bannedTopics: ["aliens"],
      minWords: 50,
      maxWords: 500,
    });
    assert.equal(bad.valid, false);
    assert.ok(bad.errors.length >= 2);
  });

  it("assembles final image prompts with bible basePrompt and negativePrompt, and no motifs", () => {
    const res = planScenes({
      rawScenes: [
        { no: 1, speech: "Mars was quiet.", overlayText: "1999", visual: "image" as const, visualPrompt: "red desert", estSeconds: 8 },
        { no: 2, speech: "Then the signal stopped.", overlayText: "LOST", visual: "image" as const, visualPrompt: "silent dish", estSeconds: 10 },
      ],
      basePrompt: "cinematic retro oil painting",
      negativePrompt: "watermark, text",
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.data.length, 2);
    assert.match(res.data[0]!.visualPrompt, /cinematic retro oil painting/);
    assert.match(res.data[0]!.visualPrompt, /Avoid: watermark, text/);
    assert.match(res.data[0]!.visualPrompt, /no text, letters or captions/);
  });

  it("times each scene and lets the model use video for at most a fifth of them", () => {
    const rawScenes = Array.from({ length: 10 }, (_, i) => ({
      no: i + 1,
      speech: "s",
      overlayText: "o",
      visual: "video" as const,
      visualPrompt: "p",
      estSeconds: 10,
    }));
    const res = planScenes({ rawScenes, visuals: "mixed", basePrompt: "", negativePrompt: "" });
    if (!res.ok) assert.fail(res.error.message);
    assert.deepEqual([res.data[0]!.startSec, res.data[0]!.endSec, res.data[2]!.startSec, res.data[9]!.endSec], [0, 10, 20, 100]);
    assert.deepEqual(res.data.map((s) => s.visual), ["video", "video", ...Array<string>(8).fill("image")]);
  });

  it("shows images only by default and clips only when asked", () => {
    const rawScenes = (["image", "video"] as const).map((visual, i) => ({
      no: i + 1, speech: "s", overlayText: "o", visual, visualPrompt: "p", estSeconds: 10,
    }));
    const shown = (visuals?: "images" | "clips") => {
      const res = planScenes({ rawScenes, ...(visuals ? { visuals } : {}), basePrompt: "", negativePrompt: "" });
      return res.ok ? res.data.map((s) => s.visual) : [];
    };
    assert.deepEqual(shown(), ["image", "image"]);
    assert.deepEqual(shown("images"), ["image", "image"]);
    assert.deepEqual(shown("clips"), ["video", "video"]);
  });

  it("clamps scene estimates unless the owner chose the pacing", () => {
    const rawScenes = [3, 8, 28].map((estSeconds, i) => ({ no: i + 1, speech: "s", overlayText: "", visual: "image" as const, visualPrompt: "p", estSeconds }));
    const estimates = (maxSecondsPerImage?: number) => {
      const res = planScenes({ rawScenes, basePrompt: "", negativePrompt: "", maxSecondsPerImage });
      return res.ok && res.data.map((scene) => scene.estSeconds);
    };
    assert.deepEqual(estimates(), [6, 8, 14]);
    assert.deepEqual(estimates(30), [3, 8, 28]);
  });

  it("rejects more than 120 scenes instead of silently truncating (H5 T14)", () => {
    const make = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        no: i + 1,
        speech: "n",
        overlayText: "o",
        visual: "image" as const,
        visualPrompt: "p",
        estSeconds: 8,
      }));
    const tooMany = planScenes({ rawScenes: make(121), basePrompt: "", negativePrompt: "" });
    assert.equal(tooMany.ok, false);
    if (!tooMany.ok) {
      assert.equal(tooMany.error.type, "Validation");
      assert.match(tooMany.error.message, /121/);
    }
    const exact = planScenes({ rawScenes: make(120), basePrompt: "", negativePrompt: "" });
    assert.equal(exact.ok, true);
    if (exact.ok) {
      assert.equal(exact.data.length, 120);
      assert.equal(exact.data[119]?.no, 120);
    }
  });

  it("builds render manifest with summed audio durations and 1920x1080 spec", () => {
    const manifest = buildManifest({
      videoId: "v1",
      channelId: "c1",
      scenes: [
        { no: 1, visual: "image", imageKey: "img/1.png", audioKey: "aud/1.mp3", durationSec: 8.5, overlayText: "Intro" },
        { no: 2, visual: "video", clipKey: "img/2.mp4", audioKey: "aud/2.mp3", durationSec: 11.25, overlayText: "Fault" },
      ],
    });
    assert.equal(manifest.totalDurationSec, 19.75);
    assert.equal(manifest.output.width, 1920);
    assert.equal(manifest.output.height, 1080);
    assert.equal(manifest.scenes[1]!.startSec, 8.5);
  });

  it("adds a pause to the length of the video and to every later start", () => {
    const scene = (no: number, pause?: true) => ({
      no, visual: "image" as const, imageKey: "i", audioKey: "a", durationSec: 2, overlayText: "", ...(pause ? { pause } : {}),
    });
    const manifest = buildManifest({ videoId: "v1", channelId: "c1", scenes: [scene(1), scene(2, true), scene(3)] });
    assert.equal(manifest.totalDurationSec, 6.6);
    assert.deepEqual(manifest.scenes.map((s) => s.startSec), [0, 2, 4.6]);

    const rawScenes = [1, 2, 3].map((no) => ({
      no, speech: "s", overlayText: "", visual: "image" as const, visualPrompt: "p", estSeconds: 10,
      ...(no === 2 ? { pause: true as const } : {}),
    }));
    const planned = planScenes({ rawScenes, basePrompt: "", negativePrompt: "" });
    assert.ok(planned.ok);
    assert.deepEqual(planned.data.map((s) => [s.startSec, s.endSec]), [[0, 10], [10, 20.6], [20.6, 30.6]]);
  });

  it("computes total cost grouped by step and by model", () => {
    const summary = computeCostSummary([
      { step: "script", provider: "openrouter", model: "m-text", usd: 0.02, units: 1000 },
      { step: "image", provider: "openrouter", model: "m-img", usd: 0.05, units: 1 },
      { step: "image", provider: "openrouter", model: "m-img", usd: 0.05, units: 1 },
    ]);
    assert.equal(summary.totalUsd, 0.12);
    assert.equal(summary.byStep.script, 0.02);
    assert.equal(summary.byStep.image, 0.1);
    assert.equal(summary.byModel["m-img"], 0.1);
  });
});
