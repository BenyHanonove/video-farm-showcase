// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";
import type { JsonObject } from "@vf/shared/json/index";

// Drive chunk helper, review loop commands, and read/write repos under test
import { buildDriveUploadChunks } from "@vf/production/infrastructure/drive/drive.ops";
import { approveVideoCommand } from "@vf/production/application/commands/video/video.approve";
import { markPublishedCommand } from "@vf/production/application/commands/video/video.publish";
import { rejectVideoCommand } from "@vf/production/application/commands/video/video.reject";
import { requestChangesCommand } from "@vf/production/application/commands/video/video.requestChanges";
import { listVideos } from "@vf/production/infrastructure/video/read.repository";
import { markQueuedFailed } from "@vf/production/infrastructure/video/write.repository";
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

const ctx: RequestContext = {
  requestId: "req-1",
  ownerId: "owner-1",
  stage: "dev",
};

describe("Drive resumable upload chunking", () => {
  it("splits file sizes into 8 MB byte ranges", () => {
    const eightMb = 8 * 1024 * 1024;
    const chunks = buildDriveUploadChunks(eightMb * 2 + 500, eightMb);
    assert.deepEqual(chunks, [
      { start: 0, end: eightMb - 1 },
      { start: eightMb, end: eightMb * 2 - 1 },
      { start: eightMb * 2, end: eightMb * 2 + 499 },
    ]);
  });
});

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

  it("handles changes scope metadata by re-running finalize and returning awaiting_approval", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "videoRepo.addComment") return ok({ id: "v1", channelId: "c1" }) as never;
        if (op === "build.finalize") return ok({ thumbKey: "k" }) as never;
        if (op === "videoRepo.updateStatus") return ok({ ok: true }) as never;
        if (op === "videoRepo.getById") return ok({ id: "v1", channelId: "c1", status: "awaiting_approval" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await requestChangesCommand(invoker, { id: "v1", text: "brighter thumb", scope: "metadata", timestamp: 10 }, ctx);
    assert.equal(res.ok, true);
    assert.ok(calls.includes("build.finalize"));
    assert.ok(calls.includes("videoRepo.updateStatus"));
  });

  it("handles changes scope rebuild with attempt+1, resumeFrom script, and setQueuedForRetry", async () => {
    const calls: Array<{ op: string; payload: JsonObject }> = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        calls.push({ op, payload: payload as JsonObject });
        if (op === "videoRepo.addComment") {
          return ok({ id: "v1", channelId: "c1", pitchId: "p1", attempt: 2 }) as never;
        }
        if (op === "workflow.start") {
          return ok({ executionArn: "arn:aws:states:exec:v1-3" }) as never;
        }
        if (op === "videoRepo.setQueuedForRetry") {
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
    const retryCall = calls.find((c) => c.op === "videoRepo.setQueuedForRetry");
    assert.deepEqual(retryCall?.payload, {
      channelId: "c1",
      id: "v1",
      executionArn: "arn:aws:states:exec:v1-3",
      attempt: 3,
      expectedAttempt: 2,
    });
  });

  it("propagates workflow.start error on rebuild without calling setQueuedForRetry", async () => {
    const ops: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        ops.push(op);
        if (op === "videoRepo.addComment") {
          return ok({ id: "v1", channelId: "c1", pitchId: "p1", attempt: 1 }) as never;
        }
        if (op === "workflow.start") {
          return err("Upstream", "SFN start failed");
        }
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await requestChangesCommand(invoker, { id: "v1", text: "redo", scope: "rebuild", timestamp: 10 }, ctx);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Upstream");
    assert.deepEqual(ops, ["videoRepo.addComment", "workflow.start"]);
  });

  it("rejects video and marks approved video published with video.published event", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "videoRepo.reject") return ok({ id: "v1", channelId: "c1", status: "rejected" }) as never;
        if (op === "videoRepo.markPublished") return ok({ id: "v2", channelId: "c1", status: "published", youtubeVideoId: "yt123" }) as never;
        if (op === "events.publish") return ok({ published: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    assert.equal((await rejectVideoCommand(invoker, { id: "v1", timestamp: 10, reason: "no" }, ctx)).ok, true);
    assert.equal((await markPublishedCommand(invoker, { id: "v2", youtubeVideoId: "yt123", timestamp: 10 }, ctx)).ok, true);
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
