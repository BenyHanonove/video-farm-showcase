// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Domain functions and schemas under test
import { appendBibleRevision, validateBible } from "@vf/channels/domain/bible/bible.rules";
import { isValidModelStep, validateSetModel } from "@vf/channels/domain/model/model.rules";
import { normalizeChannelNameKey, toChannelDto, validateCreateChannel } from "@vf/channels/domain/channel/channel.rules";
import { type ChannelBible } from "@vf/channels/domain/bible/bible.types";
import { type ChannelRecord } from "@vf/channels/domain/channel/channel.types";
import { ChannelDtoSchema, ChannelTableSchema, CreateChannelRequestSchema } from "@vf/channels/domain/channel/channel.schema";
import { ModelSettingDtoSchema, ModelSettingTableSchema } from "@vf/channels/domain/model/model.schema";
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";
import { listChannels } from "@vf/channels/infrastructure/channel/read.repository";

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

const VALID_ULID = "01J00000000000000000000001";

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

    // Name > 100 chars and nicheSeed > 500 chars rejected
    const longName = validateCreateChannel({ name: "A".repeat(101), nicheSeed: "space" });
    assert.equal(longName.ok, false);
    if (!longName.ok) assert.equal(longName.error.type, "Validation");

    const longSeed = validateCreateChannel({ name: "Space", nicheSeed: "s".repeat(501) });
    assert.equal(longSeed.ok, false);
    if (!longSeed.ok) assert.equal(longSeed.error.type, "Validation");
  });

  it("validates ChannelBible shape and rejects missing hookPatterns", () => {
    assert.equal(validateBible(validBible).ok, true);
    const bad = validateBible({ ...validBible, hookPatterns: ["only-one"] });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.error.type, "Validation");

    // Oversized bible (>30,000 serialized chars) rejected
    const huge = validateBible({ ...validBible, niche: "x".repeat(31_000) });
    assert.equal(huge.ok, false);
    if (!huge.ok) assert.equal(huge.error.type, "Validation");
  });

  it("strictly validates ChannelBible bounds, strips unknown keys, and rejects invalid shapes", () => {
    const invalidCases: Array<[string, object | null | Array<object>]> = [
      ["null", null],
      ["array", []],
      ["empty object", {}],
      ["missing length", { ...validBible, length: undefined }],
      ["min > max", { ...validBible, length: { minMinutes: 20, maxMinutes: 5 } }],
      ["huge minutes", { ...validBible, length: { minMinutes: 1, maxMinutes: 1e9 } }],
      ["non-int minutes", { ...validBible, length: { minMinutes: 5.5, maxMinutes: 10 } }],
      ["bad hex palette", { ...validBible, artStyle: { ...validBible.artStyle, palette: ["red"] } }],
      ["empty palette", { ...validBible, artStyle: { ...validBible.artStyle, palette: [] } }],
      ["31 bannedTopics", { ...validBible, bannedTopics: Array.from({ length: 31 }, (_, i) => `t${i}`) }],
      ["40000-char niche", { ...validBible, niche: "n".repeat(40_000) }],
      ["bad aspect ratio", { ...validBible, artStyle: { ...validBible.artStyle, aspectRatio: "4:3" } }],
    ];
    for (const [label, input] of invalidCases) {
      const res = validateBible(input as never);
      assert.equal(res.ok, false, `Expected failure for ${label}`);
      if (!res.ok) assert.equal(res.error.type, "Validation");
    }

    // Extra keys are stripped and valid bible round-trips
    const withExtra = validateBible({ ...validBible, isAdmin: true } as never);
    assert.equal(withExtra.ok, true);
    if (withExtra.ok) {
      assert.equal("isAdmin" in withExtra.data, false);
      assert.deepEqual(withExtra.data, validBible);
    }

    // Supports 9:16 and 1:1 aspect ratios
    assert.equal(validateBible({ ...validBible, artStyle: { ...validBible.artStyle, aspectRatio: "9:16" } }).ok, true);
    assert.equal(validateBible({ ...validBible, artStyle: { ...validBible.artStyle, aspectRatio: "1:1" } }).ok, true);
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

    assert.equal(validateSetModel("bible", { provider: "mock", model: "mock" }, "dev").ok, true);
    const mockOnLive = validateSetModel("image", { provider: "mock", model: "mock" }, "live");
    assert.equal(mockOnLive.ok, false);
    if (!mockOnLive.ok) assert.ok(mockOnLive.error.type === "Policy" || mockOnLive.error.type === "Validation");

    const badParams = validateSetModel("image", { provider: "openrouter", model: "m", params: { model: "evil" } }, "live");
    assert.equal(badParams.ok, false);
    if (!badParams.ok) assert.equal(badParams.error.type, "Validation");

    const longFallback = validateSetModel(
      "bible",
      { provider: "openrouter", model: "m", fallbackModel: "x".repeat(201) },
      "live",
    );
    assert.equal(longFallback.ok, false);

    const badProvider = validateSetModel("bible", { provider: "openai", model: "gpt-4" }, "dev");
    assert.equal(badProvider.ok, false);
    const badStep = validateSetModel("bad", { provider: "mock", model: "mock" }, "dev");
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

describe("channels contracts & table schemas", () => {
  it("defines ChannelTableSchema and ModelSettingTableSchema keys", () => {
    assert.equal(ChannelTableSchema.logicalName, "Channel");
    assert.equal(ChannelTableSchema.hashKey, "owner");
    assert.equal(ChannelTableSchema.rangeKey, "id");
    assert.deepEqual(ChannelTableSchema.buildKey({ owner: "u1", id: VALID_ULID }), {
      owner: "u1",
      id: VALID_ULID,
    });

    assert.equal(ModelSettingTableSchema.logicalName, "ModelSetting");
    assert.equal(ModelSettingTableSchema.hashKey, "channelId");
    assert.equal(ModelSettingTableSchema.rangeKey, "step");
    assert.deepEqual(ModelSettingTableSchema.buildKey({ channelId: VALID_ULID, step: "bible" }), {
      channelId: VALID_ULID,
      step: "bible",
    });
  });

  it("rejects unknown fields and invalid language on CreateChannelRequestSchema", () => {
    const extra = CreateChannelRequestSchema.safeParse({
      name: "Space",
      nicheSeed: "probes",
      language: "en",
      owner: "should-not-pass",
    });
    assert.equal(extra.success, false);

    const badLang = CreateChannelRequestSchema.safeParse({
      name: "Space",
      nicheSeed: "probes",
      language: "english-invalid-123",
    });
    assert.equal(badLang.success, false);
  });

  it("strictly rejects owner or lastEditor in ChannelDtoSchema", () => {
    const base = {
      id: VALID_ULID,
      name: "Lost Probes",
      language: "en",
      nicheSeed: "space",
      status: "draft" as const,
      bibleStatus: "none" as const,
      youtubeLinked: false,
      createdAt: 1000,
      timestamp: 1000,
    };
    assert.equal(ChannelDtoSchema.safeParse(base).success, true);
    assert.equal(ChannelDtoSchema.safeParse({ ...base, owner: "leak" }).success, false);
    assert.equal(ChannelDtoSchema.safeParse({ ...base, lastEditor: "api" }).success, false);
  });

  it("strictly validates ModelSettingDtoSchema", () => {
    const valid = {
      step: "bible" as const,
      provider: "mock" as const,
      model: "mock-model",
      params: {},
      source: "channel" as const,
      timestamp: 1000,
    };
    assert.equal(ModelSettingDtoSchema.safeParse(valid).success, true);
    assert.equal(ModelSettingDtoSchema.safeParse({ ...valid, extra: true }).success, false);
  });

  it("channel-read-repo uses DynamoReadClient + DynamoReadModel and filters out name# guard items", async () => {
    const seenCommands: object[] = [];
    const readClient: DynamoReadClient = {
      async send(command) {
        seenCommands.push(command);
        return {
          Items: [
            {
              owner: "owner-1",
              id: VALID_ULID,
              name: "Lost Probes",
              language: "en",
              nicheSeed: "space",
              status: "draft",
              bibleStatus: "none",
              youtubeLinked: false,
              createdAt: 1000,
              timestamp: 1000,
              lastEditor: "api",
            },
          ],
        };
      },
    };

    const res = await listChannels(readClient, "VF-Channel", {
      requestId: "req-1",
      ownerId: "owner-1",
      stage: "dev",
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.length, 1);
      assert.equal("owner" in res.data[0]!, false);
      assert.equal("lastEditor" in res.data[0]!, false);
    }

    const queryCmd = seenCommands[0] as { input?: { KeyConditionExpression?: string; FilterExpression?: string; ExpressionAttributeValues?: Record<string, string> } };
    // DynamoDB rejects key attributes in FilterExpression, so guard rows are excluded by key range
    assert.equal(queryCmd.input?.KeyConditionExpression, "#owner = :owner AND #id < :namePrefix");
    assert.equal(queryCmd.input?.FilterExpression, undefined);
    assert.equal(queryCmd.input?.ExpressionAttributeValues?.[":namePrefix"], "name#");

    const model = new DynamoReadModel(readClient, "VF-Channel", ChannelTableSchema);
    assert.ok(model);
  });
});
