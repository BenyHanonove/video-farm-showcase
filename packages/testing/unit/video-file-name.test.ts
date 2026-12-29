import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { attachmentName, videoFileName } from "@vf/production/domain/keys.domain";

describe("video file names", () => {
  it("keeps the title and drops characters file systems refuse", () => {
    assert.equal(videoFileName('A Nickel: "Out" of/Place?\n', "final"), "A Nickel Out of Place");
    assert.equal(videoFileName("מטבע הניקל", "final"), "מטבע הניקל");
  });

  it("falls back when no usable title is left, and caps a long one", () => {
    assert.equal(videoFileName(undefined, "final"), "final");
    assert.equal(videoFileName(" /?. ", "final"), "final");
    assert.equal(videoFileName("x".repeat(300), "final").length, 100);
  });

  it("builds a download header with an ASCII name and the exact UTF-8 name", () => {
    assert.equal(
      attachmentName("Spy's (nickel) é.mp4"),
      `inline; filename="Spy's (nickel) _.mp4"; filename*=UTF-8''Spy%27s%20%28nickel%29%20%C3%A9.mp4`,
    );
  });
});
