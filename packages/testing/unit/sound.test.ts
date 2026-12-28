// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Pause rules under test
import { limitPauses, PAUSE_SEC } from "@vf/production/domain/sound.domain";

// Scenes numbered from 1 that ask for a pause
const paused = (count: number, at: number[]) =>
  Array.from({ length: count }, (_, i) => ({ no: i + 1, ...(at.includes(i + 1) ? { pause: true } : {}) }));
const kept = (count: number, at: number[]) =>
  limitPauses(paused(count, at))
    .filter((scene) => scene.pause)
    .map((scene) => scene.no);

describe("pauses before reveals", () => {
  it("lasts 0.6 seconds", () => {
    assert.equal(PAUSE_SEC, 0.6);
  });

  it("never pauses before the first scene", () => {
    assert.deepEqual(kept(8, [1]), []);
    assert.deepEqual(kept(8, [1, 2]), [2]);
  });

  it("drops the neighbour of a kept pause", () => {
    assert.deepEqual(kept(32, [3, 4, 5]), [3, 5]);
  });

  it("keeps at most one pause for every eight scenes, rounded up", () => {
    assert.deepEqual(kept(16, [3, 6, 9]), [3, 6]);
    assert.deepEqual(kept(17, [3, 6, 9, 12]), [3, 6, 9]);
    assert.deepEqual(kept(2, [2]), [2]);
  });

  it("removes the key from a dropped scene and leaves the rest alone", () => {
    const [first, second] = limitPauses([{ no: 1, pause: true }, { no: 2 }]);
    assert.deepEqual([first, second], [{ no: 1 }, { no: 2 }]);
  });
});
