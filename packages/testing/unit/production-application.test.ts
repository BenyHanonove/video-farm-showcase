// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts and error helpers
import { err, ok, type Invoker, type JsonObject, type LayerResponse, type RequestContext } from "@vf/shared";

// Application commands and queries under test
import { retryVideoCommand } from "@vf/production/application/commands/video/video.retry";
import { startBuildCommand } from "@vf/production/application/commands/build/build.start";
import { archiveVideoCommand } from "@vf/production/application/commands/video/video.archive";
import { ARCHIVE_CALLS_PER_JOB, MAX_ARCHIVE_ROUNDS, MAX_ARCHIVE_STEP_ROUNDS } from "@vf/production/application/consts/production.consts";
import { runArchiveVideoJob } from "@vf/production/application/jobs/video/video.archive.job";
import { stepArchive } from "@vf/production/application/steps/archive.step";
import { getCostsQuery } from "@vf/production/application/queries/costs/costs.get";
import { getFleetQuery } from "@vf/production/application/queries/fleet/fleet.get";
import { getVideoQuery } from "@vf/production/application/queries/video/video.get";
import { listVideosQuery } from "@vf/production/application/queries/video/videos.list";

const ctx: RequestContext = {
  requestId: "req-1",
  ownerId: "owner-1",
  stage: "dev",
};

describe("production application CQRS", () => {
  it("creates Video idempotently and starts build workflow once", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "pitchRead.verifyApproved") return ok({ approved: true }) as never;
        if (op === "videoRepo.createQueued") return ok({ created: true, video: { id: "p1", channelId: "c1" } }) as never;
        if (op === "workflow.start") return ok({ executionArn: "arn:aws:states:exec-1" }) as never;
        if (op === "videoRepo.setExecutionArn") return ok({ ok: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await startBuildCommand(invoker, { channelId: "c1", pitchId: "p1" }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, ["pitchRead.verifyApproved", "videoRepo.createQueued", "workflow.start", "videoRepo.setExecutionArn"]);

    // Duplicate pitch.approved must NOT start a second workflow execution
    const dupCalls: string[] = [];
    const dupInvoker: Invoker = {
      async call(_target, op) {
        dupCalls.push(op);
        return ok({ created: false }) as never;
      },
    };
    const dup = await startBuildCommand(dupInvoker, { channelId: "c1", pitchId: "p1" }, ctx);
    assert.equal(dup.ok, true);
    assert.deepEqual(dupCalls, ["pitchRead.verifyApproved", "videoRepo.createQueued"]);
  });

  it("refuses to retry on a channel that is no longer active", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "videoRepo.getById") return ok({ id: "v1", channelId: "c1", status: "failed" }) as never;
        if (op === "build.loadContext") return ok({ status: "archived", bibleStatus: "approved" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await retryVideoCommand(invoker, { id: "v1" }, ctx);
    assert.equal(!res.ok && res.error.type, "Policy");
    assert.deepEqual(calls, ["videoRepo.getById", "build.loadContext"]);
  });

  it("retries only videos in failed status", async () => {
    const invoker: Invoker = {
      async call(_target, op) {
        if (op === "videoRepo.getById") return ok({ id: "v1", channelId: "c1", status: "awaiting_approval" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await retryVideoCommand(invoker, { id: "v1" }, ctx);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Conflict");
  });

  it("routes read-only queries to infrastructure read ops and domain cost aggregation", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "videoRepo.list") return ok({ items: [] }) as never;
        if (op === "videoRepo.getById") return ok({ id: "v1" }) as never;
        if (op === "videoRepo.listCostEntries") return ok({ entries: [] }) as never;
        if (op === "cost.compute") return ok({ totalUsd: 0, byStep: {}, byModel: {} }) as never;
        if (op === "fleet.status") return ok({ queueDepth: 0 }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    assert.equal((await listVideosQuery(invoker, { channelId: "c1" }, ctx)).ok, true);
    assert.equal((await getVideoQuery(invoker, { id: "v1" }, ctx)).ok, true);
    assert.equal((await getCostsQuery(invoker, { channelId: "c1" }, ctx)).ok, true);
    assert.equal((await getFleetQuery(invoker, ctx)).ok, true);
    assert.deepEqual(calls, [
      "videoRepo.list",
      "videoRepo.getById",
      "videoRepo.listCostEntries",
      "cost.compute",
      "fleet.status",
    ]);
  });
});

describe("Drive archive application flow", () => {
  type Call = { op: string; payload: JsonObject };
  const recorder = (replies: Record<string, () => LayerResponse<object>>) => {
    const calls: Call[] = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        calls.push({ op, payload: payload as JsonObject });
        return (replies[op]?.() ?? err("Validation", `unexpected ${op}`)) as never;
      },
    };
    return { invoker, calls };
  };
  const input = { channelId: "c1", videoId: "v1" };

  it("the step runs one archive call and reports pending", async () => {
    const { invoker, calls } = recorder({ "drive.archiveVideo": () => ok({ pending: false, skipped: true }) });
    assert.deepEqual(await stepArchive(invoker, { ...input, pitchId: "v1" }, ctx), { ok: true, data: { pending: false, round: 1 } });
    assert.deepEqual(calls, [{ op: "drive.archiveVideo", payload: input }]);
  });

  it("the step counts its rounds and stops at the limit", async () => {
    const { invoker } = recorder({ "drive.archiveVideo": () => ok({ pending: true }) });
    const at = (round: number) => stepArchive(invoker, { ...input, pitchId: "v1", archive: { round } }, ctx);
    assert.deepEqual(await at(4), { ok: true, data: { pending: true, round: 5 } });
    const last = await at(MAX_ARCHIVE_STEP_ROUNDS - 1);
    assert.equal(!last.ok && last.error.type, "Upstream");
  });

  it("a busy archive fails the job, so it is retried", async () => {
    const { invoker } = recorder({ "drive.archiveVideo": () => err("Conflict", "busy") });
    const res = await runArchiveVideoJob(invoker, input, ctx);
    assert.equal(!res.ok && res.error.type, "Conflict");
  });

  it("the command dispatches a job for a finished video", async () => {
    const { invoker, calls } = recorder({
      "videoRepo.getById": () => ok({ id: "v1", channelId: "c1", status: "awaiting_approval", package: { videoKey: "k" } }),
      "jobs.dispatch": () => ok({}),
    });
    assert.deepEqual(await archiveVideoCommand(invoker, { id: "v1" }, ctx), { ok: true, data: { accepted: true } });
    assert.deepEqual(calls.at(-1)?.payload, { op: "production.job.archive", payload: input, ctx });
  });

  it("the command refuses a video without a render or in the middle of a rebuild", async () => {
    for (const video of [{ status: "awaiting_approval" }, { status: "rendering", package: { videoKey: "k" } }]) {
      const { invoker, calls } = recorder({ "videoRepo.getById": () => ok({ id: "v1", channelId: "c1", ...video }) });
      const res = await archiveVideoCommand(invoker, { id: "v1" }, ctx);
      assert.equal(!res.ok && res.error.type, "Conflict");
      assert.equal(calls.length, 1);
    }
  });

  it("the job stops as soon as nothing is pending", async () => {
    let left = 2;
    const { invoker, calls } = recorder({ "drive.archiveVideo": () => ok({ pending: --left > 0 }) });
    assert.deepEqual(await runArchiveVideoJob(invoker, input, ctx), { ok: true, data: { pending: false } });
    assert.equal(calls.length, 2);
  });

  it("the job hands over to a new job after a bounded number of calls", async () => {
    const { invoker, calls } = recorder({ "drive.archiveVideo": () => ok({ pending: true }), "jobs.dispatch": () => ok({}) });
    assert.deepEqual(await runArchiveVideoJob(invoker, input, ctx), { ok: true, data: { pending: true } });
    assert.equal(calls.filter((c) => c.op === "drive.archiveVideo").length, ARCHIVE_CALLS_PER_JOB);
    assert.deepEqual(calls.at(-1), { op: "jobs.dispatch", payload: { op: "production.job.archive", payload: { ...input, round: 2 }, ctx } });
  });

  it("the chain of jobs ends, and a Drive error ends it at once", async () => {
    const endless = recorder({ "drive.archiveVideo": () => ok({ pending: true }) });
    const last = await runArchiveVideoJob(endless.invoker, { ...input, round: MAX_ARCHIVE_ROUNDS }, ctx);
    assert.equal(!last.ok && last.error.type, "Upstream");
    const failing = recorder({ "drive.archiveVideo": () => err("Upstream", "Google Drive link expired. Connect it again in the dashboard Settings.") });
    const res = await runArchiveVideoJob(failing.invoker, input, ctx);
    assert.equal(!res.ok && res.error.message, "Google Drive link expired. Connect it again in the dashboard Settings.");
    assert.equal(failing.calls.length, 1);
  });
});
