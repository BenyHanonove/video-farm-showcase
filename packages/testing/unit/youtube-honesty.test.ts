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
  err,
  ok,
  type Invoker,
  type RequestContext,
} from "@vf/shared";
import type { JsonObject, JsonValue } from "@vf/shared/json/index";

// Runtime CQRS client interfaces
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

// Units under test
import { completeLinkCommand } from "@vf/youtube/application/commands/link/link.complete";
import { startLinkCommand } from "@vf/youtube/application/commands/link/link.start";
import { syncNowCommand } from "@vf/youtube/application/commands/youtube/youtube.sync";
import { unlinkCommand } from "@vf/youtube/application/commands/youtube/youtube.unlink";
import { getChannelMetricsQuery } from "@vf/youtube/application/queries/channel/channelMetrics.get";
import { getSummaryQuery } from "@vf/youtube/application/queries/summary/summary.get";
import { getVideoMetricsQuery } from "@vf/youtube/application/queries/video/videoMetrics.get";
import {
  consumeOAuthState,
  syncChannelMetrics,
  type InsightsWriteDeps,
} from "@vf/youtube/infrastructure/insights/write.repository";

function makeCtx(stage: "dev" | "live", ownerId = "owner-1"): RequestContext {
  return { requestId: "req-1", ownerId, stage };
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

describe("youtube honesty and ownership (R8, R13, R24)", () => {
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

  it("marks fixture youtube link record with source: 'fixture' and owner, and consumes state atomically before write", async () => {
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
    assert.equal(writtenItem?.owner, "owner-1");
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

  it("startLink/unlink/sync/metrics check ownership via channel.get and return NotFound for another owner's channelId", async () => {
    const channelGetPayloads: (JsonValue | object)[] = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "channel.get") {
          channelGetPayloads.push(payload);
          return err("NotFound", "Channel not found") as never;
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
      if (!r.ok) assert.equal(r.error.type, "NotFound");
    }
    assert.equal(channelGetPayloads.length, 5);
    assert.deepEqual(channelGetPayloads[0], { id: "ch-other" });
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
          const p = payload as { id: string };
          if (p.id === "ch-own") return ok({ id: "ch-own", owner: "owner-1" }) as never;
          return err("NotFound", "Channel not found") as never;
        }
        throw new Error(`Unexpected op ${op}`);
      },
    };
    const ctx = makeCtx("dev", "owner-1");

    const derivedRes = await getVideoMetricsQuery(invoker, { videoId: "v-1" }, ctx);
    assert.equal(derivedRes.ok, false);
    if (!derivedRes.ok) assert.equal(derivedRes.error.type, "NotFound");

    const spoofedRes = await getVideoMetricsQuery(invoker, { videoId: "v-1", channelId: "ch-own" }, ctx);
    assert.deepEqual(spoofedRes, ok([]));
  });

  it("getSummaryQuery translates days and channelIds into { channelIds, from, to }", async () => {
    const listAllPayloads: (JsonValue | object)[] = [];
    let summarizePayload: JsonValue | object | undefined;
    const channelUlid = "01J123456789ABCDEFGHJKMNPQ";
    const invoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "youtube.listLinks") {
          return ok([]) as never;
        }
        if (op === "channel.get") {
          const p = payload as { id: string };
          return ok({ id: p.id, owner: "owner-1" }) as never;
        }
        if (op === "metrics.listAll") {
          listAllPayloads.push(payload);
          return ok({ channelRows: [], videoRows: [] }) as never;
        }
        if (op === "youtube.summarize") {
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
