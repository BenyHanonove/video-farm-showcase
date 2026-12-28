import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildThumbnailPrompt, buildPitchPrompt, buildPitchRevisionPrompt } from "@vf/providers";
import { dedupePitchCandidates, validatePitchRevision } from "@vf/pitches/domain/pitch.domain";

const brief = { hook: "h", story: "s", angle: "a", ending: "e" };
const title = "The Brink's Gang Borrowed the Locks to Get Keys";

describe("thumbnail prompt", () => {
  it("keeps the channel style and asks for one tense moment with only the given words", () => {
    const prompt = buildThumbnailPrompt({ basePrompt: "Cute caricature style", hook: "They took a lock first.", words: "11 DAYS LEFT" });
    assert.ok(prompt.startsWith("Cute caricature style"));
    assert.match(prompt, /high tension from this story: They took a lock first\./);
    assert.match(prompt, /"11 DAYS LEFT"/);
    assert.match(prompt, /Nobody smiles at the camera/);
  });

  it("draws no lettering when there are no words, and limits long or quoted words", () => {
    assert.match(buildThumbnailPrompt({ hook: "h" }), /Draw no words/);
    const prompt = buildThumbnailPrompt({ hook: "h".repeat(900), basePrompt: "b".repeat(2000), words: 'one "two" three four five six' });
    assert.match(prompt, /"one two three four"/);
    assert.ok(!prompt.includes("five"));
    assert.ok(prompt.length < 1800);
  });

  it("puts the owner's note last, where it wins, and only when there is one", () => {
    assert.match(buildThumbnailPrompt({ hook: "h", note: " a red door " }).split("\n").at(-1)!, /wins over everything above: a red door$/);
    assert.ok(!buildThumbnailPrompt({ hook: "h" }).includes("owner"));
  });

  it("asks the pitch writer for thumbnail words and keeps them", () => {
    assert.match(buildPitchPrompt({ bibleSummary: "{}", existingTopics: [], count: 1 })[0]!.content, /thumbText/);
    assert.match(buildPitchRevisionPrompt({ title, briefJson: "{}", comment: "c" })[0]!.content, /thumbText/);
    const revised = validatePitchRevision({ title, brief, thumbText: " 11 DAYS LEFT " });
    assert.ok(revised.ok && revised.data.thumbText === "11 DAYS LEFT");
    const [kept] = dedupePitchCandidates({
      candidates: [{ title, topic: "brinks robbery", brief, thumbText: "11 DAYS LEFT" }],
      existingTopicKeys: [],
      bannedTopics: [],
      count: 1,
    });
    assert.equal(kept?.thumbText, "11 DAYS LEFT");
  });
});
