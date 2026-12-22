// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Worker loop under test
import { processRenderMessage, type RenderQueueMessage, type WorkerDeps } from "@vf/production/worker/workerLoop.worker";

const MSG: RenderQueueMessage = {
  receiptHandle: "rh-1",
  jobId: "01ARZ3NDEKTSV4RRFFQ69G5FB0",
  manifestKey: "work/01ARZ3NDEKTSV4RRFFQ69G5FAV/01ARZ3NDEKTSV4RRFFQ69G5FB0/manifest.json",
  taskToken: "tok-1",
};

function makeDeps(overrides: Partial<WorkerDeps> = {}): { deps: WorkerDeps; calls: string[] } {
  const calls: string[] = [];
  const deps: WorkerDeps = {
    markRunning: async () => {
      calls.push("markRunning");
      return { claimed: true, attempts: 1 };
    },
    releaseJob: async () => {
      calls.push("releaseJob");
    },
    renewLease: async () => {
      calls.push("renewLease");
      return true;
    },
    renderJob: async () => {
      calls.push("renderJob");
      return "videos/c/v/render/final.mp4";
    },
    markDone: async () => {
      calls.push("markDone");
    },
    markFailed: async () => {
      calls.push("markFailed");
    },
    sendTaskSuccess: async () => {
      calls.push("sendTaskSuccess");
    },
    sendTaskFailure: async () => {
      calls.push("sendTaskFailure");
    },
    sendHeartbeat: async () => {
      calls.push("sendHeartbeat");
    },
    changeMessageVisibility: async () => {
      calls.push("changeMessageVisibility");
    },
    deleteMessage: async () => {
      calls.push("deleteMessage");
    },
    requeueMessage: async () => {
      calls.push("requeueMessage");
    },
    isSpotInterrupted: () => false,
    ...overrides,
  };
  return { deps, calls };
}

describe("worker lease and retry-safe completion (H6 T3)", () => {
  it("transient markRunning error leaves message alone and never calls markFailed/sendTaskFailure", async () => {
    const { deps, calls } = makeDeps({
      markRunning: async () => {
        throw new Error("DynamoDB throttling");
      },
    });
    await assert.rejects(() => processRenderMessage(deps, MSG), /DynamoDB throttling/);
    assert.deepEqual(calls, []);
  });

  it("duplicate delivery of a done job deletes the message without rendering", async () => {
    const { deps, calls } = makeDeps({
      markRunning: async () => ({ claimed: false, status: "done" }),
    });
    await processRenderMessage(deps, MSG);
    assert.deepEqual(calls, ["deleteMessage"]);
  });

  it("sendTaskSuccess transient failures are retried and message is deleted after success", async () => {
    let attempts = 0;
    const { deps, calls } = makeDeps({
      sendTaskSuccess: async () => {
        attempts += 1;
        if (attempts <= 3) {
          const e = new Error("throttle");
          e.name = "ThrottlingException";
          throw e;
        }
        calls.push("sendTaskSuccess");
      },
    });
    await processRenderMessage(deps, MSG, { baseDelayMs: 1, maxDelayMs: 2 });
    assert.equal(attempts, 4);
    assert.deepEqual(calls, ["markRunning", "renderJob", "markDone", "sendTaskSuccess", "deleteMessage"]);
  });

  it("persistent transient sendTaskSuccess failure leaves message undeleted with markDone recorded", async () => {
    const { deps, calls } = makeDeps({
      sendTaskSuccess: async () => {
        const e = new Error("unavailable");
        e.name = "ServiceUnavailable";
        throw e;
      },
    });
    await processRenderMessage(deps, MSG, { baseDelayMs: 1, maxDelayMs: 2 });
    assert.deepEqual(calls, ["markRunning", "renderJob", "markDone"]);
  });

  it("exceeded max attempts marks job failed, fails task, deletes message, and skips render", async () => {
    const { deps, calls } = makeDeps({
      markRunning: async () => ({ claimed: true, attempts: 4 }),
    });
    await processRenderMessage(deps, MSG);
    assert.deepEqual(calls, ["markFailed", "sendTaskFailure", "deleteMessage"]);
  });

  it("renewLease returning false aborts the render signal and skips markDone", async () => {
    let aborted = false;
    const { deps, calls } = makeDeps({
      renewLease: async () => false,
      renderJob: async (_m, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("lease lost"));
          });
        }),
    });
    await processRenderMessage(deps, MSG, { leaseIntervalMs: 10 });
    assert.equal(aborted, true);
    assert.equal(calls.includes("markDone"), false);
    assert.equal(calls.includes("markFailed"), false);
    assert.equal(calls.includes("deleteMessage"), false);
  });
});
