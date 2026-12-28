// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// DynamoDB update command recognised by the fake table
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";

// Shared contracts and code under test
import { err, ok, type Invoker, type JsonObject, type LayerResponse, type RequestContext } from "@vf/shared";
import type { DynamoWriteClient } from "@vf/runtime";
import {
  markVideoFailed,
  setExecutionArn,
  setPreparingForRetry,
  updateVideoStatus,
} from "@vf/production/infrastructure/video/write.repository";
import { executionArnOf } from "@vf/production/domain/keys.domain";
import { reconcileStrandedVideos, type ExecutionState } from "@vf/production/infrastructure/jobs/reconciler.job";
import { RENDERABLE_STATUSES, type VideoStatus } from "@vf/production/domain/video.domain";
import { retryVideoCommand } from "@vf/production/application/commands/video/video.retry";
import { requestChangesCommand } from "@vf/production/application/commands/video/video.requestChanges";
import { stepLoadContext } from "@vf/production/application/steps/loadContext.step";

const ctx: RequestContext = { requestId: "r", ownerId: "owner-1", stage: "dev" };
const MACHINE = "arn:aws:states:eu-west-1:1:stateMachine:build";
const MIN = 60_000;

type Row = Record<string, JsonObject[string]>;

// One video in a table that applies SET and REMOVE and checks the status and attempt conditions
function world(status: VideoStatus, start: LayerResponse<{ executionArn: string }> = ok({ executionArn: "arn" })) {
  const row: Row = {
    owner: "owner-1", channelId: "CH", id: "V", pitchId: "V", status, attempt: 1, steps: {}, costs: {},
    reviewComments: [], createdAt: 1, timestamp: 1, lastEditor: "workflow",
    ...(status === "failed" ? { failure: { step: "script", message: "boom" } } : {}),
  };
  const client = {
    async send(cmd: object) {
      const { ConditionExpression: condition = "", UpdateExpression: update = "", ExpressionAttributeNames: names = {}, ExpressionAttributeValues: values = {} } =
        (cmd as UpdateCommand).input;
      const sources = [...condition.matchAll(/:f\d+/g)].map((m) => values[m[0]]);
      const fenced = /attempt = (:\w+)/.exec(condition)?.[1];
      if ((sources.length && !sources.includes(row.status)) || (fenced && values[fenced] !== row.attempt)) {
        throw Object.assign(new Error("cond"), { name: "ConditionalCheckFailedException" });
      }
      const [set = "", remove = ""] = update.split(" REMOVE ");
      for (const [, name, value] of set.matchAll(/([#\w]+) = (:\w+)/g)) row[names[name!] ?? name!] = values[value!];
      for (const name of remove.split(", ").filter(Boolean)) delete row[name];
      return { Attributes: { ...row } };
    },
  } as object as DynamoWriteClient;
  // The video as it was when the execution was asked to start
  const started: Array<{ payload: JsonObject; row: Row }> = [];
  const invoker: Invoker = {
    async call(_target, op, payload) {
      const p = payload as never;
      if (op === "videoRepo.getById") return ok({ ...row }) as never;
      if (op === "videoRepo.addComment") {
        row.status = "changes_requested";
        return ok({ ...row }) as never;
      }
      if (op === "build.loadContext") return ok({ status: "active", bibleStatus: "approved" }) as never;
      if (op === "build.checkArtifacts") return ok({ present: true }) as never;
      if (op === "videoRepo.setPreparingForRetry") return setPreparingForRetry(client, "T", MACHINE, p) as never;
      if (op === "videoRepo.markFailed") return markVideoFailed(client, "T", p) as never;
      if (op === "videoRepo.updateStatus") return updateVideoStatus(client, "T", p) as never;
      if (op === "workflow.start") {
        started.push({ payload: payload as JsonObject, row: { ...row } });
        return start as never;
      }
      return err("Validation", `unexpected ${op}`);
    },
  };
  return { row, client, invoker, started };
}

const retry = (w: ReturnType<typeof world>) => retryVideoCommand(w.invoker, { id: "V" }, ctx);
const rebuild = (w: ReturnType<typeof world>) => requestChangesCommand(w.invoker, { id: "V", text: "again", scope: "rebuild", timestamp: 1 }, ctx);

describe("a resumed build is rendered", () => {
  for (const [name, from, run] of [["retry", "failed", retry], ["rebuild", "awaiting_approval", rebuild]] as const) {
    it(`a ${name} has a status the worker accepts before its execution starts`, async () => {
      const w = world(from);
      assert.equal((await run(w)).ok, true);
      assert.equal(w.started.length, 1);
      const { payload, row } = w.started[0]!;
      assert.ok(RENDERABLE_STATUSES.includes(row.status as VideoStatus));
      assert.equal(row.attempt, 2);
      assert.equal(payload.attempt, 2);
      assert.equal(row.failure, undefined);
      // Known in advance, so the reconciler never sees a started run without it
      assert.equal(row.executionArn, executionArnOf(MACHINE, "V", 2));
      assert.equal(w.row.status, "preparing");
    });

    it(`a ${name} that lost the race starts nothing`, async () => {
      const w = world(from);
      const { invoker } = w;
      const racing: Invoker = {
        async call(target, op, payload, c) {
          if (op === "videoRepo.setPreparingForRetry") w.row.attempt = 2;
          return invoker.call(target, op, payload, c);
        },
      };
      const res = await run({ ...w, invoker: racing });
      assert.ok(!res.ok && res.error.type === "Conflict");
      assert.equal(w.started.length, 0);
    });
  }

  it("a retry that cannot start is failed again and keeps the step to resume from", async () => {
    const w = world("failed", err("Validation", "No video model is selected"));
    const res = await retry(w);
    assert.ok(!res.ok && res.error.message === "No video model is selected");
    assert.equal(w.row.status, "failed");
    assert.deepEqual(w.row.failure, { step: "script", message: "No video model is selected" });
    assert.equal(w.row.attempt, 2);
  });

  it("a rebuild that cannot start leaves the finished video in review", async () => {
    const w = world("awaiting_approval", err("Upstream", "down"));
    assert.equal((await rebuild(w)).ok, false);
    assert.equal(w.row.status, "awaiting_approval");
  });

  it("LoadContext accepts a run that is already preparing, but not another attempt", async () => {
    const w = world("preparing");
    const input = { channelId: "CH", videoId: "V", pitchId: "V" };
    assert.equal((await stepLoadContext(w.invoker, { ...input, attempt: 1 }, ctx)).ok, true);
    assert.equal((await stepLoadContext(w.invoker, { ...input, attempt: 2 }, ctx)).ok, false);
  });

  it("a late execution ARN does not land on a newer attempt", async () => {
    const w = world("preparing");
    w.row.attempt = 2;
    const res = await setExecutionArn(w.client, "T", { channelId: "CH", id: "V", executionArn: "old", attempt: 1 });
    assert.equal(res.ok, false);
    assert.equal(w.row.executionArn, undefined);
  });
});

describe("the reconciler covers resumed runs", () => {
  const reconcile = async (video: { status: string; ageMs: number }, state: ExecutionState) => {
    const now = 1_000 * MIN;
    const res = await reconcileStrandedVideos(
      {
        async listAbandonedThumbnails() { return []; },
        async expireThumbnail() { return true; },
        async listQueuedWithoutExecution() { return []; },
        async markQueuedFailed() {},
        async listActive() {
          return [{ channelId: "CH", id: "V", status: video.status, executionArn: "arn", createdAt: 1, timestamp: now - video.ageMs, attempt: 2 }];
        },
        async describeExecution() { return state; },
        async markFailed() { return true; },
      },
      now,
    );
    return res.failed;
  };

  it("leaves a run that was only just asked to start", async () => {
    assert.deepEqual(await reconcile({ status: "preparing", ageMs: MIN }, "NOT_FOUND"), []);
  });

  it("fails a run that never started, and a queued one whose execution ended", async () => {
    assert.deepEqual(await reconcile({ status: "preparing", ageMs: 10 * MIN }, "NOT_FOUND"), ["V"]);
    assert.deepEqual(await reconcile({ status: "queued", ageMs: 10 * MIN }, "FAILED"), ["V"]);
  });
});
