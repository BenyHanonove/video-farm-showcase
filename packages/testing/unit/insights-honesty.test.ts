// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS SDK commands
import { DeleteCommand, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { EventBridgeClient } from "@aws-sdk/client-eventbridge";

// Shared contracts and errors
import {
  ERROR_HTTP_STATUS,
  NotImplementedError,
  ok,
  type Invoker,
  type RequestContext,
} from "@vf/shared";

// Units under test
import {
  completeLinkUseCase,
  getChannelMetricsUseCase,
  startLinkUseCase,
  syncNowUseCase,
  unlinkUseCase,
} from "@vf/insights/application/use-cases";
import {
  consumeOAuthState,
  syncChannelMetrics,
  type InsightsDeps,
} from "@vf/insights/infrastructure/insights-repo";
import { uploadFromS3Fixture } from "@vf/production/infrastructure/drive-ops";

function makeCtx(stage: "dev" | "live", ownerId = "owner-1"): RequestContext {
  return { requestId: "req-1", ownerId, stage };
}

function makeDeps(opts: {
  fixtureMode: boolean;
  send: (cmd: unknown) => Promise<unknown>;
}): InsightsDeps {
  return {
    doc: { send: opts.send } as unknown as DynamoDBDocumentClient,
    events: { send: async () => ({}) } as unknown as EventBridgeClient,
    youtubeLinkTable: "yt-links",
    oauthStateTable: "oauth-states",
    channelMetricTable: "ch-metrics",
    videoMetricTable: "vid-metrics",
    channelTable: "channels",
    busName: "vf-bus",
    apiBaseUrl: "https://api.example.com",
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

    const res = await completeLinkUseCase(
      invoker,
      { code: "abc", state: "state-1" },
      makeCtx("live", "oauth-callback"),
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
    const commands: unknown[] = [];
    const deps = makeDeps({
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

  it("state is not consumed when later work throws", async () => {
    const commands: unknown[] = [];
    const deps = makeDeps({
      fixtureMode: true,
      send: async (cmd) => {
        commands.push(cmd);
        if (cmd instanceof GetCommand) {
          return {
            Item: {
              state: "st-2",
              channelId: "ch-1",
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
    assert.equal(commands.some((c) => c instanceof DeleteCommand), false);
  });

  it("marks fixture youtube link record with source: 'fixture' and deletes state after write", async () => {
    const order: string[] = [];
    let writtenItem: Record<string, unknown> | undefined;
    const deps = makeDeps({
      fixtureMode: true,
      send: async (cmd) => {
        if (cmd instanceof GetCommand) {
          order.push("get");
          return {
            Item: {
              state: "st-3",
              channelId: "ch-1",
              expiresAt: Math.floor(Date.now() / 1000) + 300,
            },
          };
        }
        if (cmd instanceof PutCommand) {
          order.push("put");
          writtenItem = cmd.input.Item as Record<string, unknown>;
          return {};
        }
        if (cmd instanceof DeleteCommand) {
          order.push("delete");
          return {};
        }
        return {};
      },
    });

    const res = await consumeOAuthState(deps, "st-3");
    assert.equal(res.ok, true);
    assert.deepEqual(order, ["get", "put", "delete"]);
    assert.equal(writtenItem?.source, "fixture");
  });

  it("uploadFromS3Fixture in live throws NotImplementedError", async () => {
    await assert.rejects(
      () => uploadFromS3Fixture({ channelId: "ch-1", videoId: "v-1" }, "live"),
      (err: unknown) => {
        assert.ok(err instanceof NotImplementedError);
        assert.equal(err.code, "NOT_IMPLEMENTED");
        return true;
      },
    );
  });

  it("uploadFromS3Fixture in dev returns fixture payload marked source: 'fixture'", async () => {
    const res = await uploadFromS3Fixture({ channelId: "ch-1", videoId: "v-1" }, "dev");
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.source, "fixture");
    }
  });

  it("syncChannelMetrics outside fixture mode returns NotImplementedError, not { synced: false }", async () => {
    const deps = makeDeps({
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

  it("startLink/unlink/sync/metrics return Forbidden for another owner's channelId", async () => {
    const invoker: Invoker = {
      async call(_target, op) {
        if (op === "channel.get") {
          return ok({ channelId: "ch-other", ownerId: "owner-2" }) as never;
        }
        throw new Error(`Should not call ${op} when ownership check fails`);
      },
    };
    const ctx = makeCtx("dev", "owner-1");

    const startRes = await startLinkUseCase(invoker, { channelId: "ch-other" }, ctx);
    const unlinkRes = await unlinkUseCase(invoker, { channelId: "ch-other" }, ctx);
    const syncRes = await syncNowUseCase(invoker, { channelId: "ch-other" }, ctx);
    const metricsRes = await getChannelMetricsUseCase(invoker, { channelId: "ch-other" }, ctx);

    for (const r of [startRes, unlinkRes, syncRes, metricsRes]) {
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.error.type, "Forbidden");
    }
  });
});
