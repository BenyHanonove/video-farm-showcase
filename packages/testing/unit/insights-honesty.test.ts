// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS SDK commands
import { DeleteCommand, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import type { EventBridgeClient } from "@aws-sdk/client-eventbridge";

// Shared contracts and errors
import {
  ERROR_HTTP_STATUS,
  NotImplementedError,
  ok,
  type Invoker,
  type RequestContext,
} from "@vf/shared";
import type { JsonObject, JsonValue } from "@vf/shared/json/index";

// Runtime CQRS client interfaces
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

// Units under test
import { completeLinkCommand } from "@vf/insights/application/commands/link/link.complete";
import { startLinkCommand } from "@vf/insights/application/commands/link/link.start";
import { syncNowCommand } from "@vf/insights/application/commands/youtube/youtube.sync";
import { unlinkCommand } from "@vf/insights/application/commands/youtube/youtube.unlink";
import { getChannelMetricsQuery } from "@vf/insights/application/queries/channel/channelMetrics.get";
import { getSummaryQuery } from "@vf/insights/application/queries/summary/summary.get";
import { getVideoMetricsQuery } from "@vf/insights/application/queries/video/videoMetrics.get";
import {
  getChannel,
  type InsightsReadDeps,
} from "@vf/insights/infrastructure/insights/read.repository";
import {
  consumeOAuthState,
  syncChannelMetrics,
  type InsightsWriteDeps,
} from "@vf/insights/infrastructure/insights/write.repository";
import { uploadFromS3Fixture } from "@vf/production/infrastructure/drive/drive.ops";

function makeCtx(stage: "dev" | "live", ownerId = "owner-1"): RequestContext {
  return { requestId: "req-1", ownerId, stage };
}

function makeReadDeps(opts: {
  send: (cmd: object) => Promise<object>;
}): InsightsReadDeps {
  return {
    doc: { send: opts.send } as object as DynamoReadClient,
    oauthStateTable: "oauth-states",
    channelMetricTable: "ch-metrics",
    videoMetricTable: "vid-metrics",
    channelTable: "channels",
  };
}

function makeWriteDeps(opts: {
  fixtureMode: boolean;
  send: (cmd: object) => Promise<object>;
}): InsightsWriteDeps {
  return {
    readDoc: { send: opts.send } as object as DynamoReadClient,
    writeDoc: { send: opts.send } as object as DynamoWriteClient,
    events: { send: async () => ({}) } as object as EventBridgeClient,
    youtubeLinkTable: "yt-links",
    oauthStateTable: "oauth-states",
    channelMetricTable: "ch-metrics",
    videoMetricTable: "vid-metrics",
    busName: "vf-bus",
    fixtureMode: opts.fixtureMode,
  };
}

describe("insights honesty and ownership (R8, R13, R24)", () => {
  it("defines NotImplementedError with code NOT_IMPLEMENTED and HTTP 501", () => {
    const error = new NotImplementedError("Not yet built");
    assert.equal(error.code, "NOT_IMPLEMENTED");
    assert.equal(error.type, "NotImplemented");
    assert.equal(ERROR_HTTP_STATUS.NotImplemented, 501);
  });

  it("completeLink in live returns NOT_IMPLEMENTED and does not consume state", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        return ok({}) as never;
      },
    };

    const res = await completeLinkCommand(
      invoker,
      { code: "abc", state: "state-1" },
      makeCtx("live", ""),
    );

    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "NotImplemented");
      assert.deepEqual(res.error.details, { code: "NOT_IMPLEMENTED" });
    }
    assert.equal(calls.includes("oauth.consumeState"), false);
    assert.equal(calls.includes("events.publish"), false);
  });

  it("consumeOAuthState in non-fixture mode returns NotImplemented and does not delete state", async () => {
    const commands: object[] = [];
    const deps = makeWriteDeps({
      fixtureMode: false,
      send: async (cmd) => {
        commands.push(cmd);
        if (cmd instanceof GetCommand) {
          return {
            Item: {
              state: "st-1",
              channelId: "ch-1",
              expiresAt: Math.floor(Date.now() / 1000) + 300,
            },
          };
        }
        return {};
      },
    });

    const res = await consumeOAuthState(deps, "st-1");
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "NotImplemented");
    }
    assert.equal(commands.some((c) => c instanceof DeleteCommand), false);
    assert.equal(commands.some((c) => c instanceof PutCommand), false);
  });

  it("consumeOAuthState atomically deletes state before writing link and propagates write failures", async () => {
    const commands: object[] = [];
    const deps = makeWriteDeps({
      fixtureMode: true,
      send: async (cmd) => {
        commands.push(cmd);
        if (cmd instanceof DeleteCommand) {
          return {
            Attributes: {
              state: "st-2",
              ownerId: "owner-1",
              channelId: "01J123456789ABCDEFGHJKMNPQ",
              codeVerifier: "verifier-2",
              expiresAt: Math.floor(Date.now() / 1000) + 300,
            },
          };
        }
        if (cmd instanceof PutCommand) {
          throw new Error("DynamoDB write failed");
        }
        return {};
      },
    });

    await assert.rejects(() => consumeOAuthState(deps, "st-2"), /DynamoDB write failed/);
    assert.equal(commands.some((c) => c instanceof DeleteCommand), true);
  });

  it("marks fixture youtube link record with source: 'fixture' and consumes state atomically before write", async () => {
    const order: string[] = [];
    let writtenItem: JsonObject | undefined;
    const deps = makeWriteDeps({
      fixtureMode: true,
      send: async (cmd) => {
        if (cmd instanceof DeleteCommand) {
          order.push("delete");
          return {
            Attributes: {
              state: "st-3",
              ownerId: "owner-1",
              channelId: "01J123456789ABCDEFGHJKMNPQ",
              codeVerifier: "verifier-3",
              expiresAt: Math.floor(Date.now() / 1000) + 300,
            },
          };
        }
        if (cmd instanceof PutCommand) {
          order.push("put");
          writtenItem = cmd.input.Item as JsonObject;
          return {};
        }
        return {};
      },
    });

    const res = await consumeOAuthState(deps, "st-3");
    assert.equal(res.ok, true);
    assert.deepEqual(order, ["delete", "put"]);
    assert.equal(writtenItem?.source, "fixture");
  });

  it("uploadFromS3Fixture in live throws NotImplementedError", async () => {
    let caught: Error | undefined;
    try {
      await uploadFromS3Fixture({ channelId: "ch-1", videoId: "v-1" }, "live");
    } catch (err: unknown) {
      if (err instanceof Error) caught = err;
    }
    assert.ok(caught instanceof NotImplementedError);
    assert.equal(caught.code, "NOT_IMPLEMENTED");
  });

  it("uploadFromS3Fixture in dev returns fixture payload marked source: 'fixture'", async () => {
    const res = await uploadFromS3Fixture(
      { channelId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", videoId: "01ARZ3NDEKTSV4RRFFQ69G5FB0" },
      "dev",
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.source, "fixture");
    }
  });

  it("syncChannelMetrics outside fixture mode returns NotImplementedError, not { synced: false }", async () => {
    const deps = makeWriteDeps({
      fixtureMode: false,
      send: async () => ({}),
    });
    const res = await syncChannelMetrics(deps, "ch-1");
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "NotImplemented");
      assert.deepEqual(res.error.details, { code: "NOT_IMPLEMENTED" });
    }
  });

  it("startLink/unlink/sync/metrics return Forbidden for another owner's channelId and pass ownerId", async () => {
    const channelGetPayloads: (JsonValue | object)[] = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "channel.get") {
          channelGetPayloads.push(payload);
          return ok({ channelId: "ch-other", ownerId: "owner-2" }) as never;
        }
        throw new Error(`Should not call ${op} when ownership check fails`);
      },
    };
    const ctx = makeCtx("dev", "owner-1");

    const startRes = await startLinkCommand(
      invoker,
      { channelId: "ch-other", redirectUri: "https://api.example.com/youtube/oauth/callback" },
      ctx,
    );
    const unlinkRes = await unlinkCommand(invoker, { channelId: "ch-other" }, ctx);
    const syncRes = await syncNowCommand(invoker, { channelId: "ch-other" }, ctx);
    const metricsRes = await getChannelMetricsQuery(invoker, { channelId: "ch-other" }, ctx);
    const vidMetricsRes = await getVideoMetricsQuery(
      invoker,
      { videoId: "v-1", channelId: "ch-other" },
      ctx,
    );

    for (const r of [startRes, unlinkRes, syncRes, metricsRes, vidMetricsRes]) {
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.error.type, "Forbidden");
    }
    assert.equal(channelGetPayloads.length, 5);
    assert.deepEqual(channelGetPayloads[0], { channelId: "ch-other", ownerId: "owner-1" });
  });

  it("getChannel returns Upstream when channelTable is unset and queries { owner, id } via DynamoReadModel", async () => {
    const unconfiguredDeps: InsightsReadDeps = {
      ...makeReadDeps({ send: async () => ({}) }),
      channelTable: undefined,
    };
    const missingRes = await getChannel(unconfiguredDeps, "ch-1", "owner-1");
    assert.equal(missingRes.ok, false);
    if (!missingRes.ok) {
      assert.equal(missingRes.error.type, "Upstream");
    }

    const keys: Array<JsonObject | undefined> = [];
    const deps = makeReadDeps({
      send: async (cmd) => {
        if (cmd instanceof GetCommand) {
          keys.push(cmd.input.Key as JsonObject | undefined);
          return { Item: { owner: "owner-1", id: "ch-1" } };
        }
        return {};
      },
    });
    const res = await getChannel(deps, "ch-1", "owner-1");
    assert.deepEqual(keys, [{ owner: "owner-1", id: "ch-1" }]);
    assert.deepEqual(res, ok({ channelId: "ch-1", ownerId: "owner-1" }));
  });

  it("getVideoMetricsQuery checks ownership from derived channelId and filters spoofed channelId", async () => {
    const foreignRow = {
      channelVideo: "ch-other#v-1",
      date: "2026-12-10",
      views: 100,
      averageViewDurationSec: 60,
      averageViewPercentage: 50,
      likes: 10,
      comments: 2,
      impressions: 500,
      impressionsCtr: 0.02,
      estimatedRevenueUsd: 1,
    };
    const invoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "metrics.listVideo") {
          return ok([foreignRow]) as never;
        }
        if (op === "channel.get") {
          const p = payload as { channelId: string };
          if (p.channelId === "ch-own") return ok({ channelId: "ch-own", ownerId: "owner-1" }) as never;
          return ok({ channelId: p.channelId, ownerId: "owner-2" }) as never;
        }
        throw new Error(`Unexpected op ${op}`);
      },
    };
    const ctx = makeCtx("dev", "owner-1");

    const derivedRes = await getVideoMetricsQuery(invoker, { videoId: "v-1" }, ctx);
    assert.equal(derivedRes.ok, false);
    if (!derivedRes.ok) assert.equal(derivedRes.error.type, "Forbidden");

    const spoofedRes = await getVideoMetricsQuery(invoker, { videoId: "v-1", channelId: "ch-own" }, ctx);
    assert.deepEqual(spoofedRes, ok([]));
  });

  it("getSummaryQuery translates days and channelIds into { channelIds, from, to }", async () => {
    const listAllPayloads: (JsonValue | object)[] = [];
    let summarizePayload: JsonValue | object | undefined;
    const channelUlid = "01J123456789ABCDEFGHJKMNPQ";
    const invoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "channel.listIds") {
          return ok([]) as never;
        }
        if (op === "channel.get") {
          const p = payload as { channelId: string };
          return ok({ channelId: p.channelId, ownerId: "owner-1" }) as never;
        }
        if (op === "metrics.listAll") {
          listAllPayloads.push(payload);
          return ok({ channelRows: [], videoRows: [] }) as never;
        }
        if (op === "insights.summarize") {
          summarizePayload = payload;
          return ok({ channels: {}, leaderboard: [] }) as never;
        }
        throw new Error(`Unexpected op ${op}`);
      },
    };
    const ctx = makeCtx("dev", "owner-1");

    const emptyRes = await getSummaryQuery(invoker, { days: 7 }, ctx);
    assert.equal(emptyRes.ok, true);
    assert.equal(listAllPayloads.length, 0);
    assert.deepEqual(summarizePayload, { channelRows: [], videoRows: [] });

    const res = await getSummaryQuery(invoker, { days: 7, channelIds: [channelUlid] }, ctx);
    assert.equal(res.ok, true);
    assert.equal(listAllPayloads.length, 1);
    const p = listAllPayloads[0] as { channelIds: string[]; from: string; to: string };
    assert.deepEqual(p.channelIds, [channelUlid]);
    assert.match(p.from, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(p.to, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(
      (Date.parse(p.to) - Date.parse(p.from)) / (24 * 60 * 60 * 1000),
      7,
    );
  });
});
