// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS SDK commands
import { QueryCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { EventBridgeClient } from "@aws-sdk/client-eventbridge";

// Units under test
import {
  listChannelMetrics,
  listVideoMetrics,
  queryAll,
  type InsightsDeps,
} from "@vf/insights/infrastructure/insights-repo";

function makeDeps(send: (cmd: unknown) => Promise<unknown>): InsightsDeps {
  return {
    doc: { send } as unknown as DynamoDBDocumentClient,
    events: { send: async () => ({}) } as unknown as EventBridgeClient,
    youtubeLinkTable: "yt-links",
    oauthStateTable: "oauth-states",
    channelMetricTable: "ch-metrics",
    videoMetricTable: "vid-metrics",
    channelTable: "channels",
    busName: "vf-bus",
    apiBaseUrl: "https://api.example.com",
    fixtureMode: true,
  };
}

describe("insights pagination and range queries", () => {
  it("queryAll follows LastEvaluatedKey across 3 pages", async () => {
    const startKeys: Array<Record<string, unknown> | undefined> = [];
    const pages = [
      { Items: [{ id: "1" }, { id: "2" }], LastEvaluatedKey: { id: "2" } },
      { Items: [{ id: "3" }, { id: "4" }], LastEvaluatedKey: { id: "4" } },
      { Items: [{ id: "5" }], LastEvaluatedKey: undefined },
    ];
    let callIdx = 0;
    const doc = {
      send: async (cmd: unknown) => {
        assert.ok(cmd instanceof QueryCommand);
        startKeys.push(cmd.input.ExclusiveStartKey as Record<string, unknown> | undefined);
        return pages[callIdx++];
      },
    } as unknown as DynamoDBDocumentClient;

    const rows = await queryAll<{ id: string }>(doc, {
      TableName: "ch-metrics",
      KeyConditionExpression: "channelId = :cid",
      ExpressionAttributeValues: { ":cid": "ch-1" },
    });

    assert.equal(callIdx, 3);
    assert.deepEqual(startKeys, [undefined, { id: "2" }, { id: "4" }]);
    assert.deepEqual(rows.map((r) => r.id), ["1", "2", "3", "4", "5"]);
  });

  it("listVideoMetrics uses Query with BETWEEN range when from/to are provided (no Scan)", async () => {
    const seen: QueryCommand[] = [];
    const deps = makeDeps(async (cmd) => {
      assert.equal(cmd instanceof ScanCommand, false, "must not use ScanCommand");
      assert.ok(cmd instanceof QueryCommand);
      seen.push(cmd);
      return {
        Items: [
          {
            channelVideo: "ch-1#v-1",
            date: "2026-12-05",
            views: 100,
            averageViewDurationSec: 120,
            averageViewPercentage: 50,
            likes: 10,
            comments: 2,
            impressions: 1000,
            impressionsCtr: 0.05,
            estimatedRevenueUsd: 1.5,
          },
        ],
      };
    });

    const res = await listVideoMetrics(deps, "v-1", {
      from: "2026-12-01",
      to: "2026-12-10",
    });

    assert.equal(res.ok, true);
    assert.equal(seen.length, 1);
    const input = seen[0]!.input;
    assert.equal(input.IndexName, "byVideoDate");
    assert.match(input.KeyConditionExpression ?? "", /BETWEEN/i);
    assert.equal(input.ExpressionAttributeValues?.[":vid"], "v-1");
    assert.equal(input.ExpressionAttributeValues?.[":from"], "2026-12-01");
    assert.equal(input.ExpressionAttributeValues?.[":to"], "2026-12-10");
  });

  it("listChannelMetrics uses Query with BETWEEN range when from/to are provided", async () => {
    const seen: QueryCommand[] = [];
    const deps = makeDeps(async (cmd) => {
      assert.ok(cmd instanceof QueryCommand);
      seen.push(cmd);
      return { Items: [] };
    });

    const res = await listChannelMetrics(deps, "ch-1", {
      from: "2026-12-01",
      to: "2026-12-15",
    });

    assert.equal(res.ok, true);
    assert.equal(seen.length, 1);
    const input = seen[0]!.input;
    assert.match(input.KeyConditionExpression ?? "", /BETWEEN/i);
    assert.equal(input.ExpressionAttributeValues?.[":cid"], "ch-1");
    assert.equal(input.ExpressionAttributeValues?.[":from"], "2026-12-01");
    assert.equal(input.ExpressionAttributeValues?.[":to"], "2026-12-15");
  });
});
