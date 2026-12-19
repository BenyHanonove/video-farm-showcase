// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Domain functions under test
import {
  normalizeChannelNameKey,
  toChannelDto,
  validateCreateChannel,
  type ChannelRecord,
} from "@vf/channels/domain/channel";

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
