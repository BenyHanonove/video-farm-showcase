// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Motion rules under test
import { MOTIONS, parseMotion, resolveMotions, resolveSceneMotions, type Motion } from "@vf/production/domain/motion.domain";

const noEqualNeighbours = (motions: Motion[]) => motions.every((m, i) => i === 0 || m !== motions[i - 1]);

describe("motion rules", () => {
  it("parses only the known motions", () => {
    for (const motion of MOTIONS) assert.equal(parseMotion(motion), motion);
    for (const bad of [undefined, null, "", "spin", "ZOOM_IN", 3, ["zoom_in"], {}]) {
      assert.equal(parseMotion(bad), undefined);
    }
  });

  it("fills missing motions without equal neighbours", () => {
    const motions = resolveMotions([undefined, undefined, undefined, undefined, undefined]);
    assert.equal(motions.length, 5);
    assert.deepEqual(motions.slice(0, 4), [...MOTIONS]);
    assert.ok(noEqualNeighbours(motions));
  });

  it("changes a motion equal to its predecessor", () => {
    assert.deepEqual(resolveMotions(["zoom_in", "zoom_in", "zoom_in"]), ["zoom_in", "zoom_out", "zoom_in"]);
    assert.ok(noEqualNeighbours(resolveMotions(["pan_right", "pan_right", undefined, "zoom_in"])));
    assert.deepEqual(resolveMotions([]), []);
  });

  it("keeps an explicit sequence that already differs", () => {
    const wanted: Motion[] = ["pan_left", "zoom_out", "pan_right", "zoom_in", "pan_left"];
    assert.deepEqual(resolveMotions(wanted), wanted);
  });
});

describe("resolveSceneMotions", () => {
  it("clip scenes take no part, so an image keeps its own motion", () => {
    const scenes = [
      { visual: "video" as const },
      { visual: "image" as const, motion: "zoom_in" as const },
      { visual: "video" as const, motion: "pan_left" as const },
      { visual: "image" as const, motion: "pan_left" as const },
    ];
    assert.deepEqual(resolveSceneMotions(scenes), [undefined, "zoom_in", undefined, "pan_left"]);
  });
});
