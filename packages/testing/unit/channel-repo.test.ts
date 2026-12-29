// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared request context
import type { RequestContext } from "@vf/shared";

// Runtime CQRS client types
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

// Channel read & write repositories under test
import { listChannels } from "@vf/channels/infrastructure/channel/read.repository";
import {
  approveBible,
  putChannel,
  saveBible,
  setBibleGenerating,
  setChannelStatus,
  updateChannel,
} from "@vf/channels/infrastructure/channel/write.repository";
import { canChannelTransition } from "@vf/channels/domain/channel/channel.rules";
import type { ChannelBible } from "@vf/channels/domain/bible/bible.types";

const VALID_CHANNEL_ID = "01J00000000000000000000001";
const OTHER_STYLE_ID = "01J00000000000000000000008";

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
  motifs: [],
  narrator: { style: "measured", pace: "normal" },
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
    artStyleId: "01J00000000000000000000009",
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

// Command input shape as seen by the fake DynamoDB client
interface SentInput {
  ConditionExpression?: string;
  UpdateExpression?: string;
  ExpressionAttributeValues?: Record<string, string | number>;
  TransactItems?: Array<{
    Delete?: { Key: Record<string, string> };
    Put?: { Item: Record<string, string | number> };
    Update?: { Key: Record<string, string> };
  }>;
}

function fakeClients(record: ReturnType<typeof sampleChannelRecord> | undefined, onWrite?: (input: SentInput, n: number) => void) {
  const sent: SentInput[] = [];
  const readClient: DynamoReadClient = {
    async send() {
      return { Item: record };
    },
  };
  const writeClient: DynamoWriteClient = {
    async send(cmd) {
      const input = (cmd as object as { input: SentInput }).input;
      sent.push(input);
      onWrite?.(input, sent.length);
      return { Attributes: record };
    },
  };
  return { sent, readClient, writeClient };
}

function namedError(name: string, extra: object = {}): Error {
  return Object.assign(new Error(name), { name }, extra);
}

describe("bible job on an archived channel", () => {
  it("saves the bible without touching the status", async () => {
    const { sent, readClient, writeClient } = fakeClients(sampleChannelRecord("generating", "archived"));
    const res = await saveBible(writeClient, readClient, "VF-Channel", { id: VALID_CHANNEL_ID, bible: validBible, lastEditor: "workflow", mode: "job" }, ctx);
    assert.equal(res.ok, true);
    assert.doesNotMatch(sent[0]!.UpdateExpression ?? "", /#st|\bstatus\b/);
    assert.equal(sent[0]!.ExpressionAttributeValues?.[":active"], undefined);
  });
});

describe("channel update", () => {
  it("moves the name guard when the name changes", async () => {
    const { sent, readClient, writeClient } = fakeClients(sampleChannelRecord("approved", "active"));
    const res = await updateChannel(writeClient, readClient, "VF-Channel", { id: VALID_CHANNEL_ID, name: "Deep Sea", timestamp: 2000 }, ctx);
    assert.equal(res.ok, true);
    const items = sent[0]!.TransactItems!;
    assert.deepEqual(items[0]!.Delete?.Key, { owner: "owner-1", id: "name#lost probes" });
    assert.equal(items[1]!.Put?.Item.id, "name#deep sea");
    assert.deepEqual(items[2]!.Update?.Key, { owner: "owner-1", id: VALID_CHANNEL_ID });
    if (res.ok) assert.equal(res.data.name, "Deep Sea");
  });

  it("uses a plain update for a case-only rename", async () => {
    const { sent, readClient, writeClient } = fakeClients(sampleChannelRecord("none"));
    const res = await updateChannel(writeClient, readClient, "VF-Channel", { id: VALID_CHANNEL_ID, name: "LOST PROBES", timestamp: 2000 }, ctx);
    assert.equal(res.ok, true);
    assert.equal(sent[0]!.TransactItems, undefined);
    assert.match(sent[0]!.ConditionExpression ?? "", /#ts = :expectedTs/);
  });

  it("returns AlreadyExists (409) when another channel holds the name", async () => {
    const { readClient, writeClient } = fakeClients(sampleChannelRecord("none"), () => {
      throw namedError("TransactionCanceledException", {
        CancellationReasons: [{ Code: "None" }, { Code: "ConditionalCheckFailed" }, { Code: "None" }],
      });
    });
    const res = await updateChannel(writeClient, readClient, "VF-Channel", { id: VALID_CHANNEL_ID, name: "Taken", timestamp: 2000 }, ctx);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "AlreadyExists");
  });

  it("returns Conflict for a stale timestamp and NotFound for another owner's channel", async () => {
    const stale = fakeClients(sampleChannelRecord("none"));
    const res = await updateChannel(stale.writeClient, stale.readClient, "VF-Channel", { id: VALID_CHANNEL_ID, nicheSeed: "x", timestamp: 1 }, ctx);
    assert.equal(!res.ok && res.error.type, "Conflict");
    assert.equal(stale.sent.length, 0);

    const missing = fakeClients(undefined);
    const gone = await updateChannel(missing.writeClient, missing.readClient, "VF-Channel", { id: VALID_CHANNEL_ID, nicheSeed: "x", timestamp: 2000 }, ctx);
    assert.equal(!gone.ok && gone.error.type, "NotFound");
  });

  it("sets the art style and the voice", async () => {
    const { sent, readClient, writeClient } = fakeClients(sampleChannelRecord("none"));
    const input = { id: VALID_CHANNEL_ID, artStyleId: OTHER_STYLE_ID, voiceId: "nova", timestamp: 2000 };
    const res = await updateChannel(writeClient, readClient, "VF-Channel", input, ctx);
    assert.match(sent[0]!.UpdateExpression ?? "", /artStyleId = :style, voiceId = :voice/);
    assert.equal(sent[0]!.ExpressionAttributeValues?.[":style"], OTHER_STYLE_ID);
    assert.deepEqual(res.ok && [res.data.artStyleId, res.data.voiceId], [OTHER_STYLE_ID, "nova"]);
  });
});

describe("channel create", () => {
  const input = { name: "Lost Probes", nicheSeed: "space", language: "en", artStyleId: OTHER_STYLE_ID, nameKey: "name#lost probes" };

  it("stores the art style, and the voice only when it is given", async () => {
    const { sent, writeClient } = fakeClients(undefined);
    const plain = await putChannel(writeClient, "VF-Channel", input, ctx);
    const voiced = await putChannel(writeClient, "VF-Channel", { ...input, voiceId: "nova" }, ctx);
    assert.equal(plain.ok && plain.data.artStyleId, OTHER_STYLE_ID);
    assert.equal(plain.ok && "voiceId" in plain.data, false);
    assert.equal(sent[0]!.TransactItems![1]!.Put?.Item.artStyleId, OTHER_STYLE_ID);
    assert.equal("voiceId" in sent[0]!.TransactItems![1]!.Put!.Item, false);
    assert.equal(voiced.ok && voiced.data.voiceId, "nova");
  });
});

describe("channel status", () => {
  it("allows only the lifecycle transitions", () => {
    assert.equal(canChannelTransition("active", "paused"), true);
    assert.equal(canChannelTransition("paused", "archived"), true);
    assert.equal(canChannelTransition("paused", "paused"), false);
    assert.equal(canChannelTransition("archived", "paused"), false);
    assert.equal(canChannelTransition("archived", "archived"), false);
  });

  const cases = [
    { action: "pause", from: "active", bible: "approved", to: "paused" },
    { action: "resume", from: "paused", bible: "approved", to: "active" },
    { action: "resume", from: "paused", bible: "ready", to: "draft" },
    { action: "archive", from: "active", bible: "approved", to: "archived" },
    { action: "unarchive", from: "archived", bible: "approved", to: "active" },
    { action: "unarchive", from: "archived", bible: "none", to: "draft" },
  ] as const;
  for (const c of cases) {
    it(`${c.action} moves ${c.from} (bible ${c.bible}) to ${c.to}`, async () => {
      const { sent, readClient, writeClient } = fakeClients(sampleChannelRecord(c.bible, c.from));
      const res = await setChannelStatus(writeClient, readClient, "VF-Channel", { id: VALID_CHANNEL_ID, action: c.action, timestamp: 2000 }, ctx);
      assert.equal(res.ok, true);
      assert.equal(sent[0]!.ExpressionAttributeValues?.[":status"], c.to);
      assert.match(sent[0]!.ConditionExpression ?? "", /#ts = :expectedTs/);
    });
  }

  it("refuses a wrong action and a stale timestamp with Conflict", async () => {
    const paused = fakeClients(sampleChannelRecord("approved", "paused"));
    const wrong = await setChannelStatus(paused.writeClient, paused.readClient, "VF-Channel", { id: VALID_CHANNEL_ID, action: "unarchive", timestamp: 2000 }, ctx);
    assert.equal(!wrong.ok && wrong.error.type, "Conflict");
    const stale = await setChannelStatus(paused.writeClient, paused.readClient, "VF-Channel", { id: VALID_CHANNEL_ID, action: "resume", timestamp: 1 }, ctx);
    assert.equal(!stale.ok && stale.error.type, "Conflict");
    assert.equal(paused.sent.length, 0);
  });

  it("approve never un-pauses or revives: it keeps paused and refuses archived", async () => {
    // Paused channel: the activating write fails, the status-preserving write succeeds
    const paused = fakeClients(sampleChannelRecord("approved", "paused"), (_input, n) => {
      if (n === 1) throw namedError("ConditionalCheckFailedException");
    });
    const res = await approveBible(paused.writeClient, "VF-Channel", { id: VALID_CHANNEL_ID, timestamp: 2000 }, ctx);
    assert.equal(res.ok, true);
    assert.match(paused.sent[0]!.ConditionExpression ?? "", /#st <> :paused AND #st <> :archived/);
    assert.match(paused.sent[1]!.ConditionExpression ?? "", /#st = :paused/);
    assert.doesNotMatch(paused.sent[1]!.UpdateExpression ?? "", /#st/);

    const archived = fakeClients(sampleChannelRecord("ready", "archived"), () => {
      throw namedError("ConditionalCheckFailedException");
    });
    const refused = await approveBible(archived.writeClient, "VF-Channel", { id: VALID_CHANNEL_ID, timestamp: 2000 }, ctx);
    assert.equal(!refused.ok && refused.error.type, "Conflict");
  });

  it("generating a bible never un-pauses or revives", async () => {
    const paused = fakeClients(sampleChannelRecord("generating", "paused"), (_input, n) => {
      if (n === 1) throw namedError("ConditionalCheckFailedException");
    });
    const res = await setBibleGenerating(paused.writeClient, "VF-Channel", { id: VALID_CHANNEL_ID }, ctx);
    assert.equal(res.ok, true);
    assert.match(paused.sent[0]!.ConditionExpression ?? "", /#st <> :paused AND #st <> :archived/);
    assert.match(paused.sent[1]!.ConditionExpression ?? "", /#st = :paused/);
    assert.doesNotMatch(paused.sent[1]!.UpdateExpression ?? "", /#st/);
  });

  it("lists archived channels only when asked for", async () => {
    const items = [sampleChannelRecord("none"), { ...sampleChannelRecord("none", "archived"), id: "01J00000000000000000000002" }];
    const readClient: DynamoReadClient = {
      async send() {
        return { Items: items };
      },
    };
    const live = await listChannels(readClient, "VF-Channel", ctx);
    assert.deepEqual(live.ok && live.data.map((c) => c.status), ["draft"]);
    const old = await listChannels(readClient, "VF-Channel", ctx, { archived: true });
    assert.deepEqual(old.ok && old.data.map((c) => c.status), ["archived"]);
  });
});
