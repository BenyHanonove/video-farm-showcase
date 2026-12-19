// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Domain functions under test
import {
  appendBibleRevision,
  isValidModelStep,
  normalizeChannelNameKey,
  toChannelDto,
  validateBible,
  validateCreateChannel,
  validateSetModel,
  type ChannelBible,
  type ChannelRecord,
} from "@vf/channels/domain/channel";

const validBible: ChannelBible = {
  niche: "Space disasters",
  angle: "Forensic mission breakdowns",
  audience: "Curious adults",
  tone: "Calm and suspenseful",
  artStyle: {
    name: "Retro Space Oil",
    description: "Painterly deep space",
    basePrompt: "cinematic retro oil painting",
    negativePrompt: "watermark, text",
    palette: ["#0b132b", "#e0fbfc"],
    aspectRatio: "16:9",
  },
  motifs: [{ name: "Signal wave", description: "Fading radio arc", promptSnippet: "glowing radio wave" }],
  narrator: { voiceId: "onyx", style: "measured", pace: "normal" },
  hookPatterns: ["h1", "h2", "h3", "h4", "h5"],
  titleRules: ["Under 70 chars"],
  thumbnailRules: ["Max 5 words"],
  bannedTopics: ["conspiracies"],
  length: { minMinutes: 8, maxMinutes: 12 },
};

describe("channels domain", () => {
  it("normalizes channel name keys for case-insensitive uniqueness", () => {
    assert.equal(normalizeChannelNameKey("  Space Mysteries  "), "name#space mysteries");
  });

  it("validates valid create input and defaults language to en", () => {
    const res = validateCreateChannel({ name: "  Lost Probes ", nicheSeed: "deep space history" });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.deepEqual(res.data, {
        name: "Lost Probes",
        nicheSeed: "deep space history",
        language: "en",
        nameKey: "name#lost probes",
      });
    }
  });

  it("rejects empty name or nicheSeed", () => {
    const bad1 = validateCreateChannel({ name: " ", nicheSeed: "space" });
    assert.equal(bad1.ok, false);
    if (!bad1.ok) assert.equal(bad1.error.type, "Validation");

    const bad2 = validateCreateChannel({ name: "Space", nicheSeed: "" });
    assert.equal(bad2.ok, false);
    if (!bad2.ok) assert.equal(bad2.error.type, "Validation");
  });

  it("validates ChannelBible shape and rejects missing hookPatterns", () => {
    assert.equal(validateBible(validBible).ok, true);
    const bad = validateBible({ ...validBible, hookPatterns: ["only-one"] });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.error.type, "Validation");
  });

  it("caps bible revisions to the last 10 entries", () => {
    let revisions = [] as ReturnType<typeof appendBibleRevision>;
    for (let i = 1; i <= 12; i += 1) {
      revisions = appendBibleRevision(revisions, validBible, `rev ${i}`, i * 100);
    }
    assert.equal(revisions.length, 10);
    assert.equal(revisions[0]!.n, 3);
    assert.equal(revisions[9]!.n, 12);
  });

  it("validates model steps and setModel input", () => {
    assert.equal(isValidModelStep("bible"), true);
    assert.equal(isValidModelStep("unknownStep"), false);

    assert.equal(validateSetModel("bible", { provider: "mock", model: "mock" }).ok, true);
    const badProvider = validateSetModel("bible", { provider: "openai", model: "gpt-4" });
    assert.equal(badProvider.ok, false);
    const badStep = validateSetModel("bad", { provider: "mock", model: "mock" });
    assert.equal(badStep.ok, false);
  });

  it("strips storage-only fields when projecting ChannelDto", () => {
    const record: ChannelRecord = {
      owner: "sub-secret",
      id: "01J00000000000000000000000",
      name: "Lost Probes",
      language: "en",
      nicheSeed: "space",
      status: "draft",
      bibleStatus: "none",
      youtubeLinked: false,
      createdAt: 1000,
      timestamp: 1000,
      lastEditor: "api",
    };
    const dto = toChannelDto(record);
    assert.equal("owner" in dto, false);
    assert.equal("lastEditor" in dto, false);
    assert.equal(dto.name, "Lost Probes");
    assert.equal(dto.status, "draft");
  });
});
