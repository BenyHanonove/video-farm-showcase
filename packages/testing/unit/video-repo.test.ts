// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// DynamoDB commands recognised by the fake client
import { QueryCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";

// Repositories under test
import { findVideoRecord, listCostEntries, listVideos, type VideoScanClient } from "@vf/production/infrastructure/video/read.repository";
import { encodeCursor } from "@vf/production/infrastructure/video/cursor.helper";

const CTX = { ownerId: "owner-1", role: "admin" as const, requestId: "r" } as never;

function record(id: string, createdAt: number, usd = 0, owner = "owner-1"): Record<string, object | string | number> {
  return {
    owner,
    channelId: "CH",
    id,
    pitchId: id,
    status: "awaiting_approval",
    steps: {},
    costs: usd > 0 ? { [id]: { step: "s", provider: "p", model: "m", usd, units: 1, key: id } } : {},
    reviewComments: [],
    createdAt,
    timestamp: createdAt,
    lastEditor: "workflow",
  };
}

// Fake client serving a fixed sequence of pages and recording the commands
function pagedClient(pages: Array<{ items: Array<Record<string, object | string | number>>; last?: Record<string, string> }>) {
  const sent: object[] = [];
  let call = 0;
  const client = {
    async send(cmd: object) {
      sent.push(cmd);
      const page = pages[call++] ?? { items: [] };
      return { Items: page.items, ...(page.last ? { LastEvaluatedKey: page.last } : {}) };
    },
  } as object as VideoScanClient;
  return { client, sent };
}

describe("video repository paging and indexed lookup (H5 T3)", () => {
  it("listVideos continues past an empty first page and returns a cursor when limit is hit", async () => {
    const { client } = pagedClient([
      { items: [], last: { channelId: "CH", id: "A" } },
      { items: [record("B", 2000), record("C", 3000)], last: { channelId: "CH", id: "C" } },
    ]);
    const res = await listVideos(client, "T", { limit: 2 }, CTX);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.deepEqual(res.data.items.map((v) => v.id), ["C", "B"]);
      assert.equal(typeof res.data.nextCursor, "string");
    }
  });

  it("listVideos by channel uses Query and passes the decoded cursor", async () => {
    const { client, sent } = pagedClient([{ items: [record("B", 1)] }]);
    const cursor = encodeCursor({ channelId: "CH", id: "A" });
    const res = await listVideos(client, "T", { channelId: "CH", cursor }, CTX);
    assert.equal(res.ok, true);
    assert.ok(sent[0] instanceof QueryCommand);
    assert.deepEqual((sent[0] as QueryCommand).input.ExclusiveStartKey, { channelId: "CH", id: "A" });
  });

  it("listVideos rejects a malformed cursor", async () => {
    const { client } = pagedClient([]);
    const res = await listVideos(client, "T", { cursor: "not a cursor!" }, CTX);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Validation");
  });

  it("findVideoRecord queries the byId index and never scans", async () => {
    const { client, sent } = pagedClient([{ items: [record("A", 1)] }]);
    const res = await findVideoRecord(client, "T", "A", CTX);
    assert.equal(res.ok, true);
    assert.ok(sent[0] instanceof QueryCommand);
    assert.equal((sent[0] as QueryCommand).input.IndexName, "byId");
    assert.equal(sent.some((c) => c instanceof ScanCommand), false);
  });

  it("findVideoRecord hides a record owned by someone else", async () => {
    const { client } = pagedClient([{ items: [record("A", 1, 0, "owner-2")] }]);
    const res = await findVideoRecord(client, "T", "A", CTX);
    assert.equal(res.ok && res.data, null);
  });

  it("listCostEntries sums every page and honors from/to", async () => {
    const { client } = pagedClient([
      { items: [record("A", 1000, 0.5)], last: { channelId: "CH", id: "A" } },
      { items: [record("B", 2000, 0.25), record("C", 9000, 4)] },
    ]);
    const res = await listCostEntries(client, "T", { to: 5000 }, CTX);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.videos, 2);
      assert.equal(res.data.entries.reduce((n, e) => n + e.usd, 0), 0.75);
    }
  });
});
