// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared JSON value type
import type { JsonValue } from "@vf/shared";

// Manifest validation and media sniffing under test
import {
  MAX_MEDIA_BYTES,
  MAX_SCENES,
  sniffAudio,
  sniffImage,
  validateManifest,
} from "@vf/production/worker/manifest.validation";
import { parseRenderMessage } from "@vf/production/worker/workerLoop.worker";

const VALID_CH = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const VALID_VID = "01ARZ3NDEKTSV4RRFFQ69G5FB0";
const VALID_MANIFEST_KEY = `work/${VALID_CH}/${VALID_VID}/manifest.json`;
const VALID_IMG = `work/${VALID_CH}/${VALID_VID}/assets/001-abcdef01.png`;
const VALID_AUD = `work/${VALID_CH}/${VALID_VID}/assets/001-12345678.mp3`;

function validManifest(): JsonValue {
  return {
    channelId: VALID_CH,
    videoId: VALID_VID,
    scenes: [
      {
        no: 1,
        imageKey: VALID_IMG,
        audioKey: VALID_AUD,
        durationSec: 8,
        overlayText: "Hello world",
      },
    ],
  };
}

describe("manifest validation and media sniffing (H6 T2)", () => {
  it("accepts a valid manifest and truncates long overlayText instead of rejecting", () => {
    const raw = validManifest() as {
      channelId: string;
      videoId: string;
      scenes: Array<{ no: number; imageKey: string; audioKey: string; durationSec: number; overlayText: string }>;
    };
    raw.scenes[0]!.overlayText = "a".repeat(120);
    const res = validateManifest(raw, { manifestKey: VALID_MANIFEST_KEY });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.value.scenes[0]?.overlayText.length, 80);
  });

  it("keeps a known motion and drops an unknown one without rejecting", () => {
    const motionOf = (motion: JsonValue | undefined) => {
      const raw = validManifest() as { scenes: Array<{ motion?: JsonValue }> };
      if (motion !== undefined) raw.scenes[0]!.motion = motion;
      const res = validateManifest(raw as JsonValue, { manifestKey: VALID_MANIFEST_KEY });
      assert.equal(res.ok, true);
      return res.ok ? res.value.scenes[0]?.motion : undefined;
    };
    assert.equal(motionOf("pan_right"), "pan_right");
    for (const bad of [undefined, "spin", 7, null]) assert.equal(motionOf(bad), undefined);
  });

  it("keeps a true pause and drops anything else without rejecting", () => {
    const pauseOf = (pause: JsonValue) => {
      const raw = validManifest() as { scenes: Array<{ pause?: JsonValue }> };
      raw.scenes[0]!.pause = pause;
      const res = validateManifest(raw as JsonValue, { manifestKey: VALID_MANIFEST_KEY });
      assert.equal(res.ok, true);
      return res.ok ? res.value.scenes[0]?.pause : undefined;
    };
    assert.equal(pauseOf(true), true);
    for (const bad of [false, "true", 1, null]) assert.equal(pauseOf(bad), undefined);
  });

  it("rejects invalid ids, manifestKey mismatch, bad scenes, bad asset keys, bad durations, and non-string overlay", () => {
    const cases: Array<{ label: string; raw: JsonValue; expectedKey?: string; match: RegExp }> = [
      { label: "traversal channelId", raw: { ...(validManifest() as object), channelId: "../x" } as JsonValue, match: /channelId/i },
      { label: "lowercase videoId", raw: { ...(validManifest() as object), videoId: VALID_VID.toLowerCase() } as JsonValue, match: /videoId/i },
      { label: "manifestKey mismatch", raw: validManifest(), expectedKey: `work/${VALID_CH}/${VALID_CH}/manifest.json`, match: /manifestKey/i },
      { label: "empty scenes", raw: { ...(validManifest() as object), scenes: [] } as JsonValue, match: /scenes/i },
      {
        label: "too many scenes",
        raw: {
          ...(validManifest() as object),
          scenes: Array.from({ length: MAX_SCENES + 1 }, (_, i) => ({
            no: i + 1,
            imageKey: `work/${VALID_CH}/${VALID_VID}/assets/${String(i + 1).padStart(3, "0")}-abcdef01.png`,
            audioKey: `work/${VALID_CH}/${VALID_VID}/assets/${String(i + 1).padStart(3, "0")}-12345678.mp3`,
            durationSec: 5,
            overlayText: "",
          })),
        } as JsonValue,
        match: /scenes/i,
      },
      {
        label: "scene no 0",
        raw: { ...(validManifest() as object), scenes: [{ no: 0, imageKey: VALID_IMG, audioKey: VALID_AUD, durationSec: 5, overlayText: "" }] } as JsonValue,
        match: /no/i,
      },
      {
        label: "duplicate scene no",
        raw: {
          ...(validManifest() as object),
          scenes: [
            { no: 1, imageKey: VALID_IMG, audioKey: VALID_AUD, durationSec: 5, overlayText: "" },
            { no: 1, imageKey: VALID_IMG, audioKey: VALID_AUD, durationSec: 5, overlayText: "" },
          ],
        } as JsonValue,
        match: /no/i,
      },
      {
        label: "wrong imageKey prefix",
        raw: { ...(validManifest() as object), scenes: [{ no: 1, imageKey: "videos/other/x.png", audioKey: VALID_AUD, durationSec: 5, overlayText: "" }] } as JsonValue,
        match: /imageKey/i,
      },
      {
        label: "imageKey traversal",
        raw: { ...(validManifest() as object), scenes: [{ no: 1, imageKey: `work/${VALID_CH}/${VALID_VID}/assets/../001-abcdef01.png`, audioKey: VALID_AUD, durationSec: 5, overlayText: "" }] } as JsonValue,
        match: /imageKey/i,
      },
      {
        label: "audioKey with png extension",
        raw: { ...(validManifest() as object), scenes: [{ no: 1, imageKey: VALID_IMG, audioKey: VALID_IMG, durationSec: 5, overlayText: "" }] } as JsonValue,
        match: /audioKey/i,
      },
      {
        label: "duration 0",
        raw: { ...(validManifest() as object), scenes: [{ no: 1, imageKey: VALID_IMG, audioKey: VALID_AUD, durationSec: 0, overlayText: "" }] } as JsonValue,
        match: /durationSec/i,
      },
      {
        label: "duration 1e9",
        raw: { ...(validManifest() as object), scenes: [{ no: 1, imageKey: VALID_IMG, audioKey: VALID_AUD, durationSec: 1e9, overlayText: "" }] } as JsonValue,
        match: /durationSec/i,
      },
      {
        label: "duration string",
        raw: { ...(validManifest() as object), scenes: [{ no: 1, imageKey: VALID_IMG, audioKey: VALID_AUD, durationSec: "5", overlayText: "" }] } as JsonValue,
        match: /durationSec/i,
      },
      {
        label: "non-string overlayText",
        raw: { ...(validManifest() as object), scenes: [{ no: 1, imageKey: VALID_IMG, audioKey: VALID_AUD, durationSec: 5, overlayText: 5 }] } as JsonValue,
        match: /overlayText/i,
      },
    ];

    for (const c of cases) {
      const res = validateManifest(c.raw, { manifestKey: c.expectedKey ?? VALID_MANIFEST_KEY });
      assert.equal(res.ok, false, `expected failure for ${c.label}`);
      if (!res.ok) assert.match(res.reason, c.match, `${c.label}: ${res.reason}`);
    }
    assert.equal(MAX_MEDIA_BYTES, 25 * 1024 * 1024);
  });

  it("sniffs PNG, JPEG, and MP3 magic bytes and rejects bogus data", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const html = Buffer.from("<html>");
    const id3 = new Uint8Array([0x49, 0x44, 0x33, 0x03]);
    const mpeg = new Uint8Array([0xff, 0xfb, 0x90, 0x00]);
    assert.equal(sniffImage(png), "png");
    assert.equal(sniffImage(jpg), "jpeg");
    assert.equal(sniffImage(html), null);
    assert.equal(sniffAudio(id3), "mp3");
    assert.equal(sniffAudio(mpeg), "mp3");
    assert.equal(sniffAudio(png), null);
  });

  it("parseRenderMessage enforces 26-char uppercase jobId, manifestKey length, and 4KB token cap", () => {
    const good = parseRenderMessage(
      JSON.stringify({ jobId: VALID_VID, manifestKey: VALID_MANIFEST_KEY, taskToken: "tok" }),
    );
    assert.equal("invalid" in good, false);

    const badJob = parseRenderMessage(
      JSON.stringify({ jobId: VALID_VID.toLowerCase(), manifestKey: VALID_MANIFEST_KEY, taskToken: "tok" }),
    );
    assert.equal("invalid" in badJob, true);

    const bigTok = parseRenderMessage(
      JSON.stringify({ jobId: VALID_VID, manifestKey: VALID_MANIFEST_KEY, taskToken: "t".repeat(5000) }),
    );
    assert.equal("invalid" in bigTok, true);

    const bigKey = parseRenderMessage(
      JSON.stringify({ jobId: VALID_VID, manifestKey: `work/${"a".repeat(210)}/manifest.json`, taskToken: "tok" }),
    );
    assert.equal("invalid" in bigKey, true);
  });
});

describe("manifest validation of clip scenes", () => {
  const manifestKey = `work/${VALID_CH}/${VALID_VID}/manifest.json`;
  const scene = (over: Record<string, string>): JsonValue => ({
    channelId: VALID_CH,
    videoId: VALID_VID,
    scenes: [{ no: 1, audioKey: VALID_AUD, durationSec: 5, overlayText: "", ...over }],
  });

  it("accepts a video scene with a clipKey", () => {
    const clipKey = VALID_IMG.replace(".png", ".mp4");
    const result = validateManifest(scene({ visual: "video", clipKey }), { manifestKey });
    assert.ok(result.ok);
    assert.deepEqual(result.value.scenes[0], { no: 1, visual: "video", clipKey, audioKey: VALID_AUD, durationSec: 5, overlayText: "" });
  });

  it("rejects a bad or missing clipKey and an unknown visual", () => {
    for (const [over, match] of [
      [{ visual: "video" }, /clipKey/],
      [{ visual: "video", clipKey: VALID_IMG }, /clipKey/],
      [{ visual: "video", clipKey: "work/other/x.mp4" }, /clipKey/],
      [{ visual: "gif", imageKey: VALID_IMG }, /visual/],
    ] as Array<[Record<string, string>, RegExp]>) {
      const result = validateManifest(scene(over), { manifestKey });
      assert.ok(!result.ok);
      assert.match(result.reason, match);
    }
  });
});
