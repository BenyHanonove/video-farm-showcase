// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Key builders under test
import { finalVideoKey, isSafeId, thumbKey, workKey, workPrefix } from "@vf/production/domain/keys.domain";
import { sceneAssetKey } from "@vf/production/infrastructure/build/assetKeys.helper";

const scene = { no: 7, imagePrompt: "a red fox", narration: "The fox runs." };

describe("production S3 keys (D7)", () => {
  it("work keys live under work/ and kept keys under videos/", () => {
    assert.equal(workPrefix("C", "V"), "work/C/V");
    assert.equal(workKey("C", "V", "scenes.json"), "work/C/V/scenes.json");
    assert.equal(thumbKey("C", "V"), "videos/C/V/thumb.png");
    assert.equal(finalVideoKey("C", "V"), "videos/C/V/render/final.mp4");
  });

  it("sceneAssetKey is stable and follows only the field that feeds the asset", () => {
    const a = sceneAssetKey("C", "V", scene, "image");
    assert.equal(a, sceneAssetKey("C", "V", { ...scene }, "image"));
    assert.match(a, /^work\/C\/V\/assets\/007-[0-9a-f]{8}\.png$/);
    assert.notEqual(a, sceneAssetKey("C", "V", { ...scene, imagePrompt: "a blue fox" }, "image"));
    assert.equal(a, sceneAssetKey("C", "V", { ...scene, narration: "other" }, "image"));
    const t = sceneAssetKey("C", "V", scene, "tts");
    assert.match(t, /\.mp3$/);
    assert.notEqual(t, sceneAssetKey("C", "V", { ...scene, narration: "other" }, "tts"));
    assert.equal(t, sceneAssetKey("C", "V", { ...scene, imagePrompt: "other" }, "tts"));
  });

  it("isSafeId accepts a ULID and rejects path tricks", () => {
    assert.equal(isSafeId("01HZX3K5N8Q2R4T6V8W0Y1Z3A5"), true);
    for (const bad of ["../x", "a/b", "01hzx3k5n8q2r4t6v8w0y1z3a5", "01HZX3K5N8Q2R4T6V8W0Y1Z3A", "01HZX3K5N8Q2R4T6V8W0Y1Z3A55"]) {
      assert.equal(isSafeId(bad), false, bad);
    }
  });
});
