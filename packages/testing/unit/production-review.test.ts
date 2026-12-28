// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";
import type { JsonObject } from "@vf/shared/json/index";

// Review loop commands, and read/write repos under test
import { approveVideoCommand } from "@vf/production/application/commands/video/video.approve";
import { markPublishedCommand } from "@vf/production/application/commands/video/video.publish";
import { rejectVideoCommand } from "@vf/production/application/commands/video/video.reject";
import { runReviseMetadataJob } from "@vf/production/application/jobs/video/video.reviseMetadata.job";
import { requestChangesCommand } from "@vf/production/application/commands/video/video.requestChanges";
import { listVideos } from "@vf/production/infrastructure/video/read.repository";
import { markQueuedFailed } from "@vf/production/infrastructure/video/write.repository";
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

const ctx: RequestContext = {
  requestId: "req-1",
  ownerId: "owner-1",
  stage: "dev",
};

describe("production review loop commands", () => {
  it("approves video and publishes video.approved", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "videoRepo.getById") return ok({ id: "v1", channelId: "c1", status: "awaiting_approval", steps: {} }) as never;
        if (op === "build.verifyRender") return ok({ bytes: 20_000, contentType: "video/mp4" }) as never;
        if (op === "videoRepo.approve") return ok({ id: "v1", channelId: "c1", status: "approved" }) as never;
        if (op === "events.publish") return ok({ published: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await approveVideoCommand(invoker, { id: "v1", timestamp: 10 }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, ["videoRepo.getById", "build.verifyRender", "videoRepo.approve", "events.publish"]);
  });

  it("metadata changes dispatch an async job instead of running finalize inline", async () => {
    const calls: Array<{ op: string; payload: JsonObject }> = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        calls.push({ op, payload: payload as JsonObject });
        if (op === "videoRepo.addComment") return ok({ id: "v1", channelId: "c1" }) as never;
        if (op === "jobs.dispatch") return ok({ ok: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await requestChangesCommand(invoker, { id: "v1", text: "brighter thumb", scope: "metadata", timestamp: 10 }, ctx);
    assert.equal(res.ok, true);
    assert.equal(calls.some((c) => c.op === "build.finalize"), false);
    const dispatch = calls.find((c) => c.op === "jobs.dispatch");
    assert.equal(dispatch?.payload.op, "production.job.reviseMetadata");
  });

  it("puts the video back in review when the job cannot be dispatched", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "videoRepo.addComment") return ok({ id: "v1", channelId: "c1" }) as never;
        if (op === "jobs.dispatch") return err("Upstream", "bus down");
        if (op === "videoRepo.updateStatus") return ok({ ok: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await requestChangesCommand(invoker, { id: "v1", text: "x", scope: "metadata", timestamp: 10 }, ctx);
    assert.equal(res.ok, false);
    assert.ok(calls.includes("videoRepo.updateStatus"));
  });

  it("the revise job finalizes once and a duplicate delivery does nothing", async () => {
    let status = "changes_requested";
    let finalizeCalls = 0;
    const invoker: Invoker = {
      async call(_target, op) {
        if (op === "videoRepo.getById") return ok({ id: "v1", channelId: "c1", status, timestamp: 1 }) as never;
        if (op === "build.finalize") {
          finalizeCalls += 1;
          return ok({ thumbKey: "k" }) as never;
        }
        if (op === "videoRepo.updateStatus") {
          status = "awaiting_approval";
          return ok({ ok: true }) as never;
        }
        return err("Validation", `unexpected ${op}`);
      },
    };
    const input = { channelId: "c1", videoId: "v1", scope: "metadata" };
    const first = await runReviseMetadataJob(invoker, input, ctx);
    const second = await runReviseMetadataJob(invoker, input, ctx);
    assert.equal(first.ok && first.data.revised, true);
    assert.equal(second.ok && second.data.revised, false);
    assert.equal(finalizeCalls, 1);
  });

  it("handles changes scope rebuild with attempt+1, resumeFrom script, and setPreparingForRetry", async () => {
    const calls: Array<{ op: string; payload: JsonObject }> = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        calls.push({ op, payload: payload as JsonObject });
        if (op === "videoRepo.getById") return ok({ id: "v1", channelId: "c1" }) as never;
        if (op === "build.loadContext") return ok({ status: "active", bibleStatus: "approved" }) as never;
        if (op === "videoRepo.addComment") {
          return ok({ id: "v1", channelId: "c1", pitchId: "p1", attempt: 2 }) as never;
        }
        if (op === "workflow.start") {
          return ok({ executionArn: "arn:aws:states:exec:v1-3" }) as never;
        }
        if (op === "videoRepo.setPreparingForRetry") {
          return ok({ ok: true }) as never;
        }
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await requestChangesCommand(invoker, { id: "v1", text: "redo script", scope: "rebuild", timestamp: 10 }, ctx);
    assert.equal(res.ok, true);
    const startCall = calls.find((c) => c.op === "workflow.start");
    assert.ok(startCall);
    assert.equal(startCall.payload.attempt, 3);
    assert.equal(startCall.payload.resumeFrom, "script");
    const retryCall = calls.find((c) => c.op === "videoRepo.setPreparingForRetry");
    assert.deepEqual(retryCall?.payload, {
      channelId: "c1",
      id: "v1",
      attempt: 3,
      expectedAttempt: 2,
    });
  });

  it("propagates workflow.start error on rebuild and puts the video back in review", async () => {
    const ops: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        ops.push(op);
        if (op === "videoRepo.getById") return ok({ id: "v1", channelId: "c1" }) as never;
        if (op === "build.loadContext") return ok({ status: "active", bibleStatus: "approved" }) as never;
        if (op === "videoRepo.addComment") {
          return ok({ id: "v1", channelId: "c1", pitchId: "p1", attempt: 1 }) as never;
        }
        if (op === "workflow.start") {
          return err("Upstream", "SFN start failed");
        }
        if (op === "videoRepo.setPreparingForRetry" || op === "videoRepo.updateStatus") return ok({ ok: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await requestChangesCommand(invoker, { id: "v1", text: "redo", scope: "rebuild", timestamp: 10 }, ctx);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Upstream");
    assert.deepEqual(ops, ["videoRepo.getById", "build.loadContext", "videoRepo.addComment", "videoRepo.setPreparingForRetry", "workflow.start", "videoRepo.updateStatus"]);
  });

  it("refuses a rebuild on a paused or archived channel before recording or starting anything", async () => {
    for (const status of ["paused", "archived"]) {
      const ops: string[] = [];
      const invoker: Invoker = {
        async call(_target, op) {
          ops.push(op);
          if (op === "videoRepo.getById") return ok({ id: "v1", channelId: "c1" }) as never;
          if (op === "build.loadContext") return ok({ status, bibleStatus: "approved" }) as never;
          return err("Validation", `unexpected ${op}`);
        },
      };
      const res = await requestChangesCommand(invoker, { id: "v1", text: "redo", scope: "rebuild", timestamp: 10 }, ctx);
      assert.equal(!res.ok && res.error.type, "Policy");
      assert.deepEqual(ops, ["videoRepo.getById", "build.loadContext"]);
    }
  });

  it("rejects video and marks approved video published with video.published event", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "videoRepo.reject") return ok({ id: "v1", channelId: "c1", status: "rejected" }) as never;
        if (op === "videoRepo.markPublished") return ok({ id: "v2", channelId: "c1", status: "published", youtubeVideoId: "dQw4w9WgXcQ" }) as never;
        if (op === "events.publish") return ok({ published: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    assert.equal((await rejectVideoCommand(invoker, { id: "v1", timestamp: 10, reason: "no" }, ctx)).ok, true);
    assert.equal((await markPublishedCommand(invoker, { id: "v2", youtubeVideoId: "dQw4w9WgXcQ", timestamp: 10 }, ctx)).ok, true);
    assert.ok(calls.includes("events.publish"));
  });

  it("enforces DynamoReadClient vs DynamoWriteClient separation in video repos", async () => {
    const readClient: DynamoReadClient = {
      async send() {
        return {
          Items: [
            {
              owner: "owner-1",
              channelId: "01J00000000000000000000002",
              id: "01J00000000000000000000001",
              pitchId: "01J00000000000000000000003",
              status: "queued",
              steps: {},
              costs: {},
              reviewComments: [],
              createdAt: 1000,
              timestamp: 1000,
              lastEditor: "workflow",
            },
          ],
        };
      },
    };
    const listed = await listVideos(readClient, "VF-Dev-Video", { channelId: "01J00000000000000000000002" }, ctx);
    assert.equal(listed.ok, true);
    if (listed.ok) {
      assert.equal(listed.data.items.length, 1);
      assert.equal(listed.data.items[0]?.id, "01J00000000000000000000001");
    }

    const writeClient: DynamoWriteClient = {
      async send() {
        return {
          Attributes: {
            owner: "owner-1",
            channelId: "01J00000000000000000000002",
            id: "01J00000000000000000000001",
            pitchId: "01J00000000000000000000003",
            status: "failed",
            steps: {},
            costs: {},
            reviewComments: [],
            createdAt: 1000,
            timestamp: 1001,
            lastEditor: "workflow",
          },
        };
      },
    };
    const failed = await markQueuedFailed(writeClient, "VF-Dev-Video", {
      channelId: "01J00000000000000000000002",
      id: "01J00000000000000000000001",
      reason: "timeout",
    });
    assert.equal(failed.ok, true);
  });
});
