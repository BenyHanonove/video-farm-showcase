// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// DynamoDB update command recognised by the fake client
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";

// Shared contracts and code under test
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";
import type { DynamoWriteClient } from "@vf/runtime";
import {
  approveVideo,
  markVideoFailed,
  rejectVideo,
  setPreparingForRetry,
  addReviewComment,
  markVideoPublished,
} from "@vf/production/infrastructure/video/write.repository";
import type { VideoScanClient } from "@vf/production/infrastructure/video/read.repository";
import { canTransitionVideo, transitionSources } from "@vf/production/domain/video.domain";
import { VideoStatusSchema } from "@vf/production/domain/production.contract";
import { stepMarkFailed } from "@vf/production/application/steps/markFailed.step";
import { retryVideoCommand } from "@vf/production/application/commands/video/video.retry";

const ctx: RequestContext = { requestId: "r", ownerId: "owner-1", stage: "dev" };

function rec(status: string): Record<string, object | string | number> {
  return {
    owner: "owner-1", channelId: "CH", id: "V", pitchId: "V", status, attempt: 2, steps: {}, costs: {},
    reviewComments: [], createdAt: 1, timestamp: 5, lastEditor: "workflow",
  };
}

// Read client that returns one record from the byId index
const reader = (status = "awaiting_approval") =>
  ({ async send() { return { Items: [rec(status)] }; } }) as object as VideoScanClient;

// Write client recording update commands; `conflict` simulates a failed condition
function writer(opts: { conflict?: boolean; status?: string } = {}) {
  const sent: UpdateCommand[] = [];
  const client = {
    async send(cmd: object) {
      sent.push(cmd as UpdateCommand);
      if (opts.conflict) throw Object.assign(new Error("cond"), { name: "ConditionalCheckFailedException" });
      return { Attributes: rec(opts.status ?? "approved") };
    },
  } as object as DynamoWriteClient;
  return { client, sent };
}

describe("fenced Video transitions (H5 T4)", () => {
  it("domain allows changes_requested -> queued and lists sources", () => {
    assert.equal(canTransitionVideo("changes_requested", "queued"), true);
    for (const s of ["queued", "preparing", "rendering"]) assert.ok(transitionSources("failed").includes(s as never));
    assert.ok(transitionSources("queued").includes("failed"));
  });

  it("every writer carries a status condition; approve fences on timestamp", async () => {
    const w = writer();
    await approveVideo(w.client, reader(), "T", { id: "V", timestamp: 5 }, ctx);
    const cond = w.sent[0]!.input.ConditionExpression ?? "";
    assert.match(cond, /#st IN/);
    assert.match(cond, /#ts = :ets/);
  });

  it("approve without a timestamp is a Validation error", async () => {
    const w = writer();
    const res = await approveVideo(w.client, reader(), "T", { id: "V", timestamp: 0 }, ctx);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Validation");
    assert.equal(w.sent.length, 0);
  });

  it("markVideoFailed fences on the failed attempt", async () => {
    const w = writer({ status: "failed" });
    await markVideoFailed(w.client, "T", { channelId: "CH", id: "V", step: "x", message: "m", attempt: 2 });
    assert.match(w.sent[0]!.input.ConditionExpression ?? "", /attempt = :att/);
    assert.equal(w.sent[0]!.input.ExpressionAttributeValues?.[":att"], 2);
  });

  it("a failed condition becomes Conflict for reject, publish and comment", async () => {
    const w = writer({ conflict: true });
    for (const res of [
      await rejectVideo(w.client, reader("approved"), "T", { id: "V", timestamp: 5 }, ctx),
      await markVideoPublished(w.client, reader("approved"), "T", { id: "V", youtubeVideoId: "dQw4w9WgXcQ", timestamp: 5 }, ctx),
      await addReviewComment(w.client, reader(), "T", { id: "V", text: "t", scope: "rebuild", timestamp: 5 }, ctx),
    ]) {
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.error.type, "Conflict");
    }
  });

  it("addReviewComment sets changes_requested", async () => {
    const w = writer({ status: "changes_requested" });
    await addReviewComment(w.client, reader(), "T", { id: "V", text: "t", scope: "rebuild", timestamp: 5 }, ctx);
    assert.equal(w.sent[0]!.input.ExpressionAttributeValues?.[":to"], "changes_requested");
  });

  it("a build may stop for the script, and go on, change or be rejected from there", () => {
    assert.deepEqual(transitionSources("awaiting_script_approval"), ["preparing"]);
    for (const to of ["preparing", "changes_requested", "rejected"] as const) assert.equal(canTransitionVideo("awaiting_script_approval", to), true);
    for (const to of ["approved", "rendering", "failed"] as const) assert.equal(canTransitionVideo("awaiting_script_approval", to), false);
    assert.equal(VideoStatusSchema.safeParse("awaiting_script_approval").success, true);
  });

  it("a waiting script can be rejected", async () => {
    const w = writer({ status: "rejected" });
    const res = await rejectVideo(w.client, reader("awaiting_script_approval"), "T", { id: "V", timestamp: 5 }, ctx);
    assert.equal(res.ok, true);
    assert.ok(Object.values(w.sent[0]!.input.ExpressionAttributeValues ?? {}).includes("awaiting_script_approval"));
  });

  it("setPreparingForRetry fences on the old attempt and only from a stopped status", async () => {
    const w = writer({ status: "preparing" });
    await setPreparingForRetry(w.client, "T", "arn:stateMachine:b", { channelId: "CH", id: "V", attempt: 3, expectedAttempt: 2 });
    const v = w.sent[0]!.input.ExpressionAttributeValues ?? {};
    assert.equal(v[":att"], 2);
    assert.deepEqual([v[":f0"], v[":f1"], v[":f2"], v[":f3"]], ["failed", "changes_requested", "awaiting_script_approval", undefined]);
  });

  it("a script approval is fenced on the timestamp and records the approved revision", async () => {
    const w = writer({ status: "preparing" });
    await setPreparingForRetry(w.client, "T", "arn:stateMachine:b", { channelId: "CH", id: "V", attempt: 3, expectedAttempt: 2, expectedTimestamp: 5, approvedRevision: 1 });
    const { ConditionExpression, UpdateExpression, ExpressionAttributeValues } = w.sent[0]!.input;
    assert.match(ConditionExpression ?? "", /#ts = :ets/);
    assert.equal(ExpressionAttributeValues?.[":ets"], 5);
    assert.match(UpdateExpression ?? "", /approvedRevision = :rev/);
    assert.equal(ExpressionAttributeValues?.[":rev"], 1);
  });

  it("stepMarkFailed treats Conflict as success and never publishes", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_t, op) {
        calls.push(op);
        return op === "videoRepo.markFailed" ? err("Conflict", "newer attempt") : (ok({}) as never);
      },
    };
    const res = await stepMarkFailed(invoker, { channelId: "CH", videoId: "V", pitchId: "V", attempt: 1, step: "script", message: "x" }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, ["videoRepo.markFailed"]);
  });

  it("a losing concurrent retry gets Conflict from setPreparingForRetry", async () => {
    const invoker: Invoker = {
      async call(_t, op) {
        if (op === "build.loadContext") return ok({ status: "active", bibleStatus: "approved" }) as never;
        if (op === "videoRepo.getById") return ok({ id: "V", channelId: "CH", pitchId: "V", status: "failed", attempt: 1 }) as never;
        if (op === "workflow.start") return ok({ executionArn: "arn" }) as never;
        return err("Conflict", "Video is not in the expected state");
      },
    };
    const res = await retryVideoCommand(invoker, { id: "V" }, ctx);
    assert.equal(res.ok, false);
  });

  it("retry of a non-failed video never starts a workflow", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_t, op) {
        calls.push(op);
        return ok({ id: "V", channelId: "CH", pitchId: "V", status: "preparing" }) as never;
      },
    };
    const res = await retryVideoCommand(invoker, { id: "V" }, ctx);
    assert.equal(res.ok, false);
    assert.equal(calls.includes("workflow.start"), false);
  });
});
