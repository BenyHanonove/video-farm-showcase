// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared JSON type
import type { JsonObject, JsonValue } from "@vf/shared";

// Worker loop, job row operations, request handler and DLQ consumer under test
import { processRenderMessage, type RenderQueueMessage, type WorkerDeps } from "@vf/render/worker/workerLoop.worker";
import { finishJob, markJobRunning } from "@vf/render/worker/worker.handler";
import { handleRenderRequest } from "@vf/render/request/request.handler";
import { handleDlqMessage, markDeadLettered } from "@vf/render/infrastructure/dlq/dlq.handler";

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

describe("a retried render request (new task token for the same job)", () => {
  const CHANNEL = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
  const OUTPUT = "videos/c/v/render/final.mp4";
  const request = (taskToken: string) => ({
    jobId: MSG.jobId, videoId: MSG.jobId, channelId: CHANNEL, ownerId: "owner-1", attempt: 1, manifestKey: MSG.manifestKey, taskToken,
  });

  // One job row and one queue; the row checks the conditions the worker and the DLQ consumer send
  function world() {
    let row: JsonObject | undefined;
    const queue: JsonObject[] = [];
    const log: string[] = [];
    const doc = {
      async send(cmd: { input: { ConditionExpression?: string; ExpressionAttributeValues?: Record<string, JsonValue> } }) {
        const { ConditionExpression: condition, ExpressionAttributeValues: values } = cmd.input;
        if (!values) return { Item: row };
        const claim = condition?.includes("leaseExpiresAt") === true;
        const open = row?.status === "queued" || (row?.status === "running" && (!claim || row.workerId === values[":workerId"]));
        const needsOpen = claim || condition?.includes(":queued") === true;
        const tokenOk = !condition?.includes("taskToken = :token") || row?.taskToken === values[":token"];
        if (!row || !tokenOk || (needsOpen && !open)) {
          throw Object.assign(new Error("condition"), { name: "ConditionalCheckFailedException" });
        }
        row = claim
          ? { ...row, status: "running", workerId: values[":workerId"]!, attempts: Number(row.attempts) + 1 }
          : { ...row, status: values[":st"]! };
        return { Attributes: row };
      },
    };
    const send = (taskToken: string, startMachine = async () => ({ action: "none" })) =>
      handleRenderRequest(request(taskToken), {
        putJob: async (item) => { row = item; },
        sendQueueMessage: async (body) => { queue.push(body); },
        startMachine,
        now: () => 1,
      });
    const { deps } = makeDeps({
      markRunning: (jobId, token) => markJobRunning(doc as never, "jobs", jobId, "worker-1", token),
      markDone: (jobId, outputKey, token) => finishJob(doc as never, "jobs", jobId, token, { outputKey }),
      markFailed: (jobId, error, token) => finishJob(doc as never, "jobs", jobId, token, { error }),
      renderJob: async () => { log.push("render"); return OUTPUT; },
      sendTaskSuccess: async (token) => { log.push(`success ${token}`); },
      sendTaskFailure: async (token) => { log.push(`failure ${token}`); },
      deleteMessage: async (handle) => { log.push(`delete ${handle}`); },
    });
    const take = (): RenderQueueMessage => {
      const { taskToken } = queue.shift() as { taskToken: string };
      return { ...MSG, taskToken, receiptHandle: `msg-${taskToken}` };
    };
    return { doc, deps, log, queue, send, take, status: () => row?.status };
  }

  it("queues nothing when the machine cannot start, so the retry leaves one message with the live token", async () => {
    const w = world();
    await assert.rejects(() => w.send("old", async () => { throw new Error("render machine is still stopping"); }), /still stopping/);
    assert.equal(w.queue.length, 0);
    await w.send("new");
    await processRenderMessage(w.deps, w.take());
    assert.deepEqual(w.log, ["render", "success new", "delete msg-new"]);
  });

  it("ignores the message with the dead token and answers the live one", async () => {
    const w = world();
    // The first request was queued, but its Lambda failed afterwards
    await w.send("old");
    await w.send("new");
    await processRenderMessage(w.deps, w.take());
    assert.deepEqual(w.log, ["delete msg-old"]);
    await processRenderMessage(w.deps, w.take());
    assert.deepEqual(w.log, ["delete msg-old", "render", "success new", "delete msg-new"]);
    assert.equal(w.status(), "done");
  });

  for (const outcome of ["success", "failure"] as const) {
    it(`does not close the job when the retry arrives during the render (${outcome})`, async () => {
      const w = world();
      await w.send("old");
      const deps: WorkerDeps = {
        ...w.deps,
        renderJob: async () => {
          await w.send("new");
          if (outcome === "failure") throw new Error("ffmpeg failed");
          return OUTPUT;
        },
      };
      await processRenderMessage(deps, w.take(), { baseDelayMs: 1, maxDelayMs: 1 });
      assert.deepEqual(w.log, ["delete msg-old"]);
      assert.equal(w.status(), "queued");
      await processRenderMessage(w.deps, w.take());
      assert.deepEqual(w.log, ["delete msg-old", "render", "success new", "delete msg-new"]);
    });
  }

  it("a dead-lettered old message does not fail the job of the new one", async () => {
    const w = world();
    await w.send("old");
    await w.send("new");
    const failed: string[] = [];
    await handleDlqMessage(w.take(), {
      markFailed: (jobId, message, token) => markDeadLettered(w.doc as never, "jobs", jobId, message, token),
      sendTaskFailure: async (token) => { failed.push(token); },
    });
    assert.equal(w.status(), "queued");
    assert.deepEqual(failed, ["old"]);
  });
});
