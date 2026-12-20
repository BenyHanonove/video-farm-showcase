// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared request context
import type { RequestContext } from "@vf/shared";

// Runtime CQRS client types
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

// Channel read & write repositories under test
import { listChannels } from "@vf/channels/infrastructure/channel/read.repository";
import { saveBible, setBibleGenerating } from "@vf/channels/infrastructure/channel/write.repository";
import type { ChannelBible } from "@vf/channels/domain/bible/bible.types";

const VALID_CHANNEL_ID = "01J00000000000000000000001";

const ctx: RequestContext = {
  requestId: "req-1",
  ownerId: "owner-1",
  stage: "dev",
};

const validBible: ChannelBible = {
  niche: "Space history",
  angle: "Forensic mission storytelling",
  audience: "Curious adults",
  tone: "Calm",
  artStyle: {
    name: "Retro Space Oil",
    description: "Painterly",
    basePrompt: "cinematic retro oil painting",
    negativePrompt: "watermark",
    palette: ["#0b132b", "#e0fbfc"],
    aspectRatio: "16:9",
  },
  motifs: [],
  narrator: { voiceId: "onyx", style: "measured", pace: "normal" },
  hookPatterns: ["h1", "h2", "h3", "h4", "h5"],
  titleRules: ["Under 70 chars"],
  thumbnailRules: ["Max 5 words"],
  bannedTopics: ["conspiracies"],
  length: { minMinutes: 8, maxMinutes: 12 },
};

function sampleChannelRecord(bibleStatus: string, status = "draft") {
  return {
    owner: "owner-1",
    id: VALID_CHANNEL_ID,
    name: "Lost Probes",
    language: "en",
    nicheSeed: "space",
    status,
    bibleStatus,
    youtubeLinked: false,
    createdAt: 1000,
    timestamp: 2000,
    lastEditor: "api" as const,
  };
}

describe("channel write repository guards", () => {
  it("setBibleGenerating guards against concurrent generation and demotes active channels to draft", async () => {
    const sent: Array<{ input?: { ConditionExpression?: string; UpdateExpression?: string; ExpressionAttributeValues?: Record<string, string | number> } }> = [];
    const writeClient: DynamoWriteClient = {
      async send(cmd) {
        sent.push(cmd as object as { input?: { ConditionExpression?: string; UpdateExpression?: string; ExpressionAttributeValues?: Record<string, string | number> } });
        return { Attributes: sampleChannelRecord("generating", "draft") };
      },
    };

    const res = await setBibleGenerating(writeClient, "VF-Channel", { id: VALID_CHANNEL_ID, timestamp: 2000 }, ctx);
    assert.equal(res.ok, true);
    assert.match(sent[0]!.input?.ConditionExpression ?? "", /bibleStatus\s*<>\s*:generating/);
    assert.match(sent[0]!.input?.UpdateExpression ?? "", /#st\s*=\s*:draft/);
    assert.equal(sent[0]!.input?.ExpressionAttributeValues?.[":draft"], "draft");
  });

  it("saveBible enforces bibleStatus = :generating for job mode and <> :generating for edit mode", async () => {
    const sent: Array<{ input?: { ConditionExpression?: string } }> = [];
    let currentStatus = "generating";
    const readClient: DynamoReadClient = {
      async send() {
        return { Item: sampleChannelRecord(currentStatus) };
      },
    };
    const writeClient: DynamoWriteClient = {
      async send(cmd) {
        sent.push(cmd as object as { input?: { ConditionExpression?: string } });
        return { Attributes: { ...sampleChannelRecord("ready"), bible: validBible } };
      },
    };

    // Job mode requires bibleStatus = :generating
    const jobRes = await saveBible(
      writeClient,
      readClient,
      "VF-Channel",
      { id: VALID_CHANNEL_ID, bible: validBible, lastEditor: "workflow", mode: "job" },
      ctx,
    );
    assert.equal(jobRes.ok, true);
    assert.match(sent[0]!.input?.ConditionExpression ?? "", /bibleStatus\s*=\s*:generating/);

    // Edit mode on a ready channel sends bibleStatus <> :generating
    currentStatus = "ready";
    const editRes = await saveBible(
      writeClient,
      readClient,
      "VF-Channel",
      { id: VALID_CHANNEL_ID, bible: validBible, timestamp: 2000, lastEditor: "api", mode: "edit" },
      ctx,
    );
    assert.equal(editRes.ok, true);
    assert.match(sent[1]!.input?.ConditionExpression ?? "", /bibleStatus\s*<>\s*:generating/);

    // Edit mode while generating returns Conflict without writing
    currentStatus = "generating";
    const conflictEdit = await saveBible(
      writeClient,
      readClient,
      "VF-Channel",
      { id: VALID_CHANNEL_ID, bible: validBible, timestamp: 2000, lastEditor: "api", mode: "edit" },
      ctx,
    );
    assert.equal(conflictEdit.ok, false);
    if (!conflictEdit.ok) assert.equal(conflictEdit.error.type, "Conflict");
    assert.equal(sent.length, 2);
  });

  it("listChannels follows LastEvaluatedKey and omits bibleRevisions from returned DTOs", async () => {
    const secondId = "01J00000000000000000000002";
    const queries: Array<{ input?: { ProjectionExpression?: string; ExclusiveStartKey?: Record<string, string | number> } }> = [];
    const pages = [
      {
        Items: [
          {
            ...sampleChannelRecord("ready"),
            bible: validBible,
            bibleRevisions: [{ n: 1, bible: validBible, at: 1000 }],
          },
        ],
        LastEvaluatedKey: { owner: "owner-1", id: VALID_CHANNEL_ID },
      },
      {
        Items: [{ ...sampleChannelRecord("none"), id: secondId, name: "Second Channel" }],
        LastEvaluatedKey: undefined,
      },
    ];
    let pageIdx = 0;
    const readClient: DynamoReadClient = {
      async send(cmd) {
        queries.push(cmd as object as { input?: { ProjectionExpression?: string; ExclusiveStartKey?: Record<string, string | number> } });
        return pages[pageIdx++] ?? { Items: [] };
      },
    };

    const res = await listChannels(readClient, "VF-Channel", ctx);
    assert.equal(res.ok, true);
    assert.equal(queries.length, 2);
    assert.deepEqual(queries[1]!.input?.ExclusiveStartKey, { owner: "owner-1", id: VALID_CHANNEL_ID });
    assert.ok(queries[0]!.input?.ProjectionExpression, "listChannels must send a ProjectionExpression");
    assert.equal(queries[0]!.input?.ProjectionExpression?.includes("bibleRevisions"), false);
    if (res.ok) {
      assert.equal(res.data.length, 2);
      assert.equal("bibleRevisions" in res.data[0]!, false);
      assert.equal("bible" in res.data[0]!, false);
    }
  });
});
