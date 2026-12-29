// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Domain functions and schemas under test
import { appendBibleRevision, validateBible } from "@vf/channels/domain/bible/bible.rules";
import { normalizeChannelNameKey, toChannelDto, validateCreateChannel } from "@vf/channels/domain/channel/channel.rules";
import { type ChannelBible } from "@vf/channels/domain/bible/bible.types";
import { type ChannelRecord } from "@vf/channels/domain/channel/channel.types";
import { ChannelDtoSchema, ChannelTableSchema, CreateChannelRequestSchema } from "@vf/channels/domain/channel/channel.schema";
import { DynamoReadModel, type DynamoReadClient } from "@vf/runtime";
import { listChannels } from "@vf/channels/infrastructure/channel/read.repository";

const validBible: ChannelBible = {
  niche: "Space disasters",
  angle: "Forensic mission breakdowns",
  audience: "Curious adults",
  tone: "Calm and suspenseful",
  motifs: [{ name: "Signal wave", description: "Fading radio arc", promptSnippet: "glowing radio wave" }],
  narrator: { style: "measured", pace: "normal" },
  hookPatterns: ["h1", "h2", "h3", "h4", "h5"],
  titleRules: ["Under 70 chars"],
  thumbnailRules: ["Max 5 words"],
  bannedTopics: ["conspiracies"],
  length: { minMinutes: 8, maxMinutes: 12 },
};

const VALID_ULID = "01J00000000000000000000001";
const STYLE_ID = "01J00000000000000000000009";

describe("channels domain", () => {
  it("normalizes channel name keys for case-insensitive uniqueness", () => {
    assert.equal(normalizeChannelNameKey("  Space Mysteries  "), "name#space mysteries");
  });

  it("validates valid create input and defaults language to en", () => {
    const res = validateCreateChannel({ name: "  Lost Probes ", nicheSeed: "deep space history", artStyleId: STYLE_ID });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.deepEqual(res.data, {
        name: "Lost Probes",
        nicheSeed: "deep space history",
        language: "en",
        artStyleId: STYLE_ID,
        nameKey: "name#lost probes",
      });
    }
  });

  it("requires an art style and keeps an optional voice", () => {
    const base = { name: "Space", nicheSeed: "probes" };
    const without = validateCreateChannel(base);
    assert.equal(!without.ok && without.error.type, "Validation");
    const voiced = validateCreateChannel({ ...base, artStyleId: STYLE_ID, voiceId: " nova " });
    assert.equal(voiced.ok && voiced.data.voiceId, "nova");
    assert.equal(validateCreateChannel({ ...base, artStyleId: STYLE_ID, voiceId: "v".repeat(65) }).ok, false);
  });

  it("rejects empty name or nicheSeed", () => {
    const bad1 = validateCreateChannel({ name: " ", nicheSeed: "space", artStyleId: STYLE_ID });
    assert.equal(bad1.ok, false);
    if (!bad1.ok) assert.equal(bad1.error.type, "Validation");

    const bad2 = validateCreateChannel({ name: "Space", nicheSeed: "", artStyleId: STYLE_ID });
    assert.equal(bad2.ok, false);
    if (!bad2.ok) assert.equal(bad2.error.type, "Validation");

    // Name > 100 chars and nicheSeed > 500 chars rejected
    const longName = validateCreateChannel({ name: "A".repeat(101), nicheSeed: "space", artStyleId: STYLE_ID });
    assert.equal(longName.ok, false);
    if (!longName.ok) assert.equal(longName.error.type, "Validation");

    const longSeed = validateCreateChannel({ name: "Space", nicheSeed: "s".repeat(501), artStyleId: STYLE_ID });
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

  it("strictly validates ChannelBible bounds and rejects unknown keys and invalid shapes", () => {
    const invalidCases: Array<[string, object | null | Array<object>]> = [
      ["null", null],
      ["array", []],
      ["empty object", {}],
      ["missing length", { ...validBible, length: undefined }],
      ["min > max", { ...validBible, length: { minMinutes: 20, maxMinutes: 5 } }],
      ["huge minutes", { ...validBible, length: { minMinutes: 1, maxMinutes: 1e9 } }],
      ["non-int minutes", { ...validBible, length: { minMinutes: 5.5, maxMinutes: 10 } }],
      ["an art style, which belongs to the styles service", { ...validBible, artStyle: { basePrompt: "oil" } }],
      ["a voice, which belongs to the channel", { ...validBible, narrator: { ...validBible.narrator, voiceId: "onyx" } }],
      ["an unknown key", { ...validBible, isAdmin: true }],
      ["31 bannedTopics", { ...validBible, bannedTopics: Array.from({ length: 31 }, (_, i) => `t${i}`) }],
      ["40000-char niche", { ...validBible, niche: "n".repeat(40_000) }],
    ];
    for (const [label, input] of invalidCases) {
      const res = validateBible(input as never);
      assert.equal(res.ok, false, `Expected failure for ${label}`);
      if (!res.ok) assert.equal(res.error.type, "Validation");
    }

    const valid = validateBible(validBible);
    assert.deepEqual(valid.ok && valid.data, validBible);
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

  it("strips storage-only fields when projecting ChannelDto", () => {
    const record: ChannelRecord = {
      owner: "sub-secret",
      id: "01J00000000000000000000000",
      name: "Lost Probes",
      language: "en",
      nicheSeed: "space",
      status: "draft",
      bibleStatus: "none",
      artStyleId: STYLE_ID,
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
  it("defines ChannelTableSchema keys", () => {
    assert.equal(ChannelTableSchema.logicalName, "ChannelsChannel");
    assert.equal(ChannelTableSchema.hashKey, "owner");
    assert.equal(ChannelTableSchema.rangeKey, "id");
    assert.deepEqual(ChannelTableSchema.buildKey({ owner: "u1", id: VALID_ULID }), {
      owner: "u1",
      id: VALID_ULID,
    });
  });

  it("rejects unknown fields and invalid language on CreateChannelRequestSchema", () => {
    const extra = CreateChannelRequestSchema.safeParse({
      name: "Space",
      nicheSeed: "probes",
      language: "en",
      artStyleId: STYLE_ID,
      owner: "should-not-pass",
    });
    assert.equal(extra.success, false);

    const badLang = CreateChannelRequestSchema.safeParse({
      name: "Space",
      nicheSeed: "probes",
      language: "english-invalid-123",
      artStyleId: STYLE_ID,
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
      artStyleId: STYLE_ID,
      createdAt: 1000,
      timestamp: 1000,
    };
    assert.equal(ChannelDtoSchema.safeParse(base).success, true);
    assert.equal(ChannelDtoSchema.safeParse({ ...base, owner: "leak" }).success, false);
    assert.equal(ChannelDtoSchema.safeParse({ ...base, lastEditor: "api" }).success, false);
    assert.equal(ChannelDtoSchema.safeParse({ ...base, voiceId: "nova" }).success, true);
    // Fields that moved to other services
    assert.equal(ChannelDtoSchema.safeParse({ ...base, youtubeLinked: false }).success, false);
    assert.equal(ChannelDtoSchema.safeParse({ ...base, defaultArtStyleId: STYLE_ID }).success, false);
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
              artStyleId: STYLE_ID,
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
