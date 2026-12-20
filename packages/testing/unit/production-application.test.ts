// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts and error helpers
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";

// Application commands and queries under test
import { retryVideoCommand } from "@vf/production/application/commands/video/video.retry";
import { startBuildCommand } from "@vf/production/application/commands/build/build.start";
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
