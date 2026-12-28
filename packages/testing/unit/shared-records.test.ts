// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared research and chat records
import { ChatMessageRecordSchema, ResearchSchema } from "@vf/shared";

// New table schemas in the owning services
import { ArtStyleRecordSchema, ArtStyleTableSchema } from "@vf/channels/domain/artStyle/artStyle.schema";
import { PromptRecordSchema, PromptTableSchema } from "@vf/channels/domain/prompt/prompt.schema";
import { PitchChatRecordSchema, PitchChatTableSchema } from "@vf/pitches/domain/pitches.contract";
import { VideoChatRecordSchema, VideoChatTableSchema } from "@vf/production/domain/production.contract";

const ULID = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const message = { role: "owner", target: "script", text: "shorter intro", createdAt: 1 };

describe("research record", () => {
  it("accepts a fact without a source URL and one with an http URL", () => {
    const res = ResearchSchema.safeParse({
      origin: "ai",
      notes: "n",
      facts: [{ claim: "a" }, { claim: "b", sourceUrl: "https://example.com/x" }],
    });
    assert.equal(res.success, true);
  });

  it("rejects an invalid or non-web source URL", () => {
    for (const sourceUrl of ["not a url", "javascript:alert(1)"]) {
      const res = ResearchSchema.safeParse({ origin: "ai", notes: "", facts: [{ claim: "a", sourceUrl }] });
      assert.equal(res.success, false, sourceUrl);
    }
  });

  it("limits notes to 20000 chars and facts to 100", () => {
    const base = { origin: "owner", notes: "x".repeat(20000), facts: Array(100).fill({ claim: "a" }) };
    assert.equal(ResearchSchema.safeParse(base).success, true);
    assert.equal(ResearchSchema.safeParse({ ...base, notes: "x".repeat(20001) }).success, false);
    assert.equal(ResearchSchema.safeParse({ ...base, facts: Array(101).fill({ claim: "a" }) }).success, false);
  });
});

describe("chat message record", () => {
  it("accepts an owner message and an AI proposal", () => {
    assert.equal(ChatMessageRecordSchema.safeParse(message).success, true);
    const proposal = { ...message, role: "ai", proposal: { title: "new" }, before: { title: "old" }, appliedAt: 2 };
    assert.equal(ChatMessageRecordSchema.safeParse(proposal).success, true);
  });

  it("rejects role system and text over 4000 chars", () => {
    assert.equal(ChatMessageRecordSchema.safeParse({ ...message, role: "system" }).success, false);
    assert.equal(ChatMessageRecordSchema.safeParse({ ...message, text: "x".repeat(4001) }).success, false);
  });

  it("is extended by both chat tables, which keep rejecting role system", () => {
    for (const [schema, key] of [[PitchChatRecordSchema, "pitchId"], [VideoChatRecordSchema, "videoId"]] as const) {
      const row = { ...message, [key]: ULID, id: ULID };
      assert.equal(schema.safeParse(row).success, true);
      assert.equal(schema.safeParse({ ...row, role: "system" }).success, false);
    }
  });
});

describe("art style and prompt records", () => {
  const style = { owner: "u", id: ULID, name: "Ink", basePrompt: "ink wash", createdAt: 1, timestamp: 1, lastEditor: "api" };
  const prompt = { owner: "u", promptKey: "script", template: "t", version: 1, timestamp: 1, lastEditor: "api" };

  it("enforces art style limits", () => {
    assert.equal(ArtStyleRecordSchema.safeParse(style).success, true);
    assert.equal(ArtStyleRecordSchema.safeParse({ ...style, name: "x".repeat(81) }).success, false);
    assert.equal(ArtStyleRecordSchema.safeParse({ ...style, basePrompt: "x".repeat(2001) }).success, false);
    assert.equal(ArtStyleRecordSchema.safeParse({ ...style, negativePrompt: "x".repeat(1001) }).success, false);
  });

  it("enforces the 8000 char template limit", () => {
    assert.equal(PromptRecordSchema.safeParse({ ...prompt, previous: "x".repeat(8000) }).success, true);
    assert.equal(PromptRecordSchema.safeParse({ ...prompt, template: "x".repeat(8001) }).success, false);
    assert.equal(PromptRecordSchema.safeParse({ ...prompt, previous: "x".repeat(8001) }).success, false);
  });
});

describe("new table keys", () => {
  it("match the data model exactly", () => {
    assert.deepEqual(
      [ArtStyleTableSchema, PromptTableSchema, PitchChatTableSchema, VideoChatTableSchema].map((t) => [
        t.logicalName,
        t.hashKey,
        t.rangeKey,
      ]),
      [
        ["ArtStyle", "owner", "id"],
        ["Prompt", "owner", "promptKey"],
        ["PitchChat", "pitchId", "id"],
        ["VideoChat", "videoId", "id"],
      ],
    );
  });
});
