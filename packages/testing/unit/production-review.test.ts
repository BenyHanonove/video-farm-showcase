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
import { approveScriptCommand } from "@vf/production/application/commands/video/video.approveScript";
import { rewriteScriptCommand } from "@vf/production/application/commands/video/video.rewriteScript";
import { requestChangesCommand } from "@vf/production/application/commands/video/video.requestChanges";
import { listVideos } from "@vf/production/infrastructure/video/read.repository";
import { addReviewComment, markQueuedFailed } from "@vf/production/infrastructure/video/write.repository";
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
        if (op === "build.checkArtifacts") return ok({ present: true }) as never;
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
      beforeAssets: true,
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
        if (op === "build.checkArtifacts") return ok({ present: true }) as never;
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
    assert.deepEqual(ops, ["videoRepo.getById", "build.loadContext", "videoRepo.addComment", "build.checkArtifacts", "videoRepo.setPreparingForRetry", "workflow.start", "videoRepo.updateStatus"]);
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

describe("script approval and rewrite", () => {
  // A waiting script whose transition succeeds once per attempt; `fail` names the ops that answer with an error
  function world(options: { status?: string; channel?: string; missing?: string[]; fail?: string[] } = {}) {
    const calls: Array<{ op: string; payload: JsonObject }> = [];
    let attempt = 1;
    const invoker: Invoker = {
      async call(_target, op, payload) {
        const p = payload as JsonObject;
        calls.push({ op, payload: p });
        if (options.fail?.includes(op)) return err("Upstream", `${op} down`);
        const video = { id: "v1", channelId: "c1", pitchId: "v1", attempt: 1, visuals: "mixed", reviewComments: [{ at: 1, text: "again", scope: "rebuild" }], status: options.status ?? "awaiting_script_approval" };
        if (op === "videoRepo.getById" || op === "videoRepo.addComment") return ok(video) as never;
        if (op === "build.loadContext") return ok({ status: options.channel ?? "active", bibleStatus: "approved" }) as never;
        if (op === "build.checkArtifacts") return ok({ present: !options.missing?.includes(String(p.step)) }) as never;
        if (op === "videoRepo.setPreparingForRetry") {
          if (p.expectedAttempt !== attempt) return err("Conflict", "Video is not in the expected state");
          attempt = Number(p.attempt);
        }
        return ok({ ok: true }) as never;
      },
    };
    const of = (op: string) => calls.filter((c) => c.op === op).map((c) => c.payload);
    return { invoker, of };
  }
  const approve = (w: ReturnType<typeof world>) => approveScriptCommand(w.invoker, { id: "v1", timestamp: 10 }, ctx);
  const rewrite = (w: ReturnType<typeof world>) => rewriteScriptCommand(w.invoker, { id: "v1", comment: "darker", timestamp: 10 }, ctx);

  it("approving twice starts one execution, at the assets", async () => {
    const w = world();
    const [first, second] = [await approve(w), await approve(w)];
    assert.equal(first.ok, true);
    assert.ok(!second.ok && second.error.type === "Conflict");
    assert.deepEqual(w.of("workflow.start"), [
      { channelId: "c1", videoId: "v1", pitchId: "v1", ownerId: "owner-1", attempt: 2, visuals: "mixed", resumeFrom: "assets" },
    ]);
    assert.equal(w.of("videoRepo.setPreparingForRetry")[0]!.expectedTimestamp, 10);
    assert.equal(w.of("videoRepo.setPreparingForRetry")[0]!.approvedRevision, 1);
  });

  it("neither approves nor rewrites while the build runs or when the video is finished", async () => {
    for (const status of ["preparing", "awaiting_approval"]) {
      for (const run of [approve, rewrite]) {
        const w = world({ status });
        const res = await run(w);
        assert.ok(!res.ok && res.error.type === "Conflict");
        assert.deepEqual([...w.of("workflow.start"), ...w.of("videoRepo.addComment")], []);
      }
    }
  });

  it("does not approve on a paused channel or without the script files", async () => {
    const paused = await approve(world({ channel: "paused" }));
    assert.ok(!paused.ok && paused.error.type === "Policy");
    const w = world({ missing: ["assets"] });
    const expired = await approve(w);
    assert.ok(!expired.ok && expired.error.type === "Conflict" && /rewrite/i.test(expired.error.message));
    assert.deepEqual(w.of("workflow.start"), []);
  });

  it("an approval that cannot start leaves the script waiting", async () => {
    const w = world({ fail: ["workflow.start"] });
    assert.equal((await approve(w)).ok, false);
    assert.deepEqual(w.of("videoRepo.updateStatus"), [
      { channelId: "c1", id: "v1", status: "awaiting_script_approval", from: ["preparing"], expectedAttempt: 2 },
    ]);
  });

  it("a rewrite records a rebuild comment and resumes from the script, or starts over once the research expired", async () => {
    const w = world();
    assert.equal((await rewrite(w)).ok, true);
    assert.deepEqual(w.of("videoRepo.addComment"), [{ id: "v1", text: "darker", scope: "rebuild", timestamp: 10 }]);
    assert.equal(w.of("workflow.start")[0]!.resumeFrom, "script");
    const expired = world({ missing: ["script"] });
    assert.equal((await rewrite(expired)).ok, true);
    assert.equal("resumeFrom" in expired.of("workflow.start")[0]!, false);
  });

  it("a rewrite that cannot start is failed at the script, so a retry does it", async () => {
    const w = world({ fail: ["workflow.start"] });
    assert.equal((await rewrite(w)).ok, false);
    assert.equal(w.of("videoRepo.markFailed")[0]!.step, "script");
    assert.deepEqual(w.of("videoRepo.updateStatus"), []);
  });

  it("a rewrite whose new attempt cannot be written is failed too, under the old attempt", async () => {
    const w = world({ fail: ["videoRepo.setPreparingForRetry"] });
    assert.equal((await rewrite(w)).ok, false);
    const [failed] = w.of("videoRepo.markFailed");
    assert.deepEqual([failed?.step, failed?.attempt], ["script", 1]);
    assert.deepEqual(w.of("workflow.start"), []);
  });

  it("only a rendered video takes a metadata or thumbnail change; a waiting script takes a rebuild", async () => {
    const pkg = { title: "t", description: "d", tags: [], thumbKey: "k", thumbText: "" };
    const comment = async (scope: string, video: object) => {
      const row = { owner: "owner-1", channelId: "c1", id: "v1", pitchId: "v1", steps: {}, costs: {}, reviewComments: [], createdAt: 1, timestamp: 10, lastEditor: "workflow", ...video };
      let sources: JsonObject = {};
      const client = { async send(cmd: { input: { ExpressionAttributeValues?: JsonObject } }) { sources = cmd.input.ExpressionAttributeValues ?? {}; return { Items: [row], Attributes: row }; } };
      const res = await addReviewComment(client as never, client as never, "T", { id: "v1", text: "x", scope, timestamp: 10 }, ctx);
      return { res, waiting: Object.values(sources).includes("awaiting_script_approval") };
    };
    for (const scope of ["metadata", "thumbnail"]) {
      for (const video of [{ status: "changes_requested" }, { status: "changes_requested", package: pkg }]) {
        const { res } = await comment(scope, video);
        assert.ok(!res.ok && res.error.type === "Conflict", scope);
      }
      const { res, waiting } = await comment(scope, { status: "awaiting_approval", package: { ...pkg, videoKey: "v" } });
      assert.equal(res.ok, true);
      assert.equal(waiting, false);
    }
    const rebuild = await comment("rebuild", { status: "awaiting_script_approval" });
    assert.equal(rebuild.res.ok && rebuild.waiting, true);
  });
});
