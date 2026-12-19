// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts and error helpers
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";

// Application use cases under test
import {
  retryVideoUseCase,
  startBuildUseCase,
} from "@vf/production/application/use-cases";

const ctx: RequestContext = {
  requestId: "req-1",
  ownerId: "owner-1",
  stage: "dev",
};

describe("production application use cases", () => {
  it("creates Video idempotently and starts build workflow once", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "videoRepo.createQueued") return ok({ created: true, video: { id: "p1", channelId: "c1" } }) as never;
        if (op === "workflow.start") return ok({ executionArn: "arn:aws:states:exec-1" }) as never;
        if (op === "videoRepo.setExecutionArn") return ok({ ok: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await startBuildUseCase(invoker, { channelId: "c1", pitchId: "p1" }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, ["videoRepo.createQueued", "workflow.start", "videoRepo.setExecutionArn"]);

    // Duplicate pitch.approved must NOT start a second workflow execution
    const dupCalls: string[] = [];
    const dupInvoker: Invoker = {
      async call(_target, op) {
        dupCalls.push(op);
        return ok({ created: false }) as never;
      },
    };
    const dup = await startBuildUseCase(dupInvoker, { channelId: "c1", pitchId: "p1" }, ctx);
    assert.equal(dup.ok, true);
    assert.deepEqual(dupCalls, ["videoRepo.createQueued"]);
  });

  it("retries only videos in failed status", async () => {
    const invoker: Invoker = {
      async call(_target, op) {
        if (op === "videoRepo.getById") return ok({ id: "v1", channelId: "c1", status: "awaiting_approval" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await retryVideoUseCase(invoker, { id: "v1" }, ctx);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Conflict");
  });
});
