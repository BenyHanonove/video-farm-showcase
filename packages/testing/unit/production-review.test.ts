// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";

// Drive chunk helper and review loop use cases under test
import { buildDriveUploadChunks } from "@vf/production/infrastructure/drive-ops";
import {
  approveVideoUseCase,
  markPublishedUseCase,
  rejectVideoUseCase,
  requestChangesUseCase,
} from "@vf/production/application/use-cases";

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

describe("production review loop use cases", () => {
  it("approves video and publishes video.approved", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "videoRepo.getById") return ok({ id: "v1", channelId: "c1", status: "awaiting_approval", steps: {} }) as never;
        if (op === "videoRepo.approve") return ok({ id: "v1", channelId: "c1", status: "approved" }) as never;
        if (op === "events.publish") return ok({ published: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await approveVideoUseCase(invoker, { id: "v1", timestamp: 10 }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, ["videoRepo.getById", "videoRepo.approve", "events.publish"]);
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
    const res = await requestChangesUseCase(invoker, { id: "v1", text: "brighter thumb", scope: "metadata", timestamp: 10 }, ctx);
    assert.equal(res.ok, true);
    assert.ok(calls.includes("build.finalize"));
    assert.ok(calls.includes("videoRepo.updateStatus"));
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
    assert.equal((await rejectVideoUseCase(invoker, { id: "v1", timestamp: 10, reason: "no" }, ctx)).ok, true);
    assert.equal((await markPublishedUseCase(invoker, { id: "v2", youtubeVideoId: "yt123", timestamp: 10 }, ctx)).ok, true);
    assert.ok(calls.includes("events.publish"));
  });
});
