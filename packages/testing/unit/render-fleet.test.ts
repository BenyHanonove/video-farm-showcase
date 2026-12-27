// Node built-in test runner and assertions
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Worker and fleet helpers under test
import { TimeoutError } from "@vf/runtime";
import type { JsonObject, JsonValue } from "@vf/shared/json/index";
import { buildJoinArgs, buildSegmentArgs } from "@vf/production/worker/ffmpegArgs.helper";
import {
  parseRenderMessage,
  processRenderMessage,
  runWorkerLoop,
  IDLE_EXIT_MS,
  type RawQueueMessage,
  type RenderQueueMessage,
  type WorkerDeps,
} from "@vf/production/worker/workerLoop.worker";
import {
  DEFAULT_RENDER_MAX_SECONDS,
  createRenderDeadlineSignal,
  markJobRunning,
  releaseJobClaim,
  runFfmpeg,
} from "@vf/production/worker/worker.handler";
import { handleDlqMessage } from "@vf/production/infrastructure/dlq/dlq.handler";
import {
  decideFleetAction,
  launchRenderWorker,
  launchWithSpotFallback,
} from "@vf/production/infrastructure/fleet/fleet.ops";
import {
  DEFAULT_IDLE_MAX_AGE_MS,
  DEFAULT_MAX_AGE_MS,
  runFleetReaper,
} from "@vf/production/infrastructure/jobs/fleetReaper.job";
import {
  DEFAULT_MAX_RENDER_INSTANCES,
  runFleetScaler,
} from "@vf/production/infrastructure/jobs/fleetScaler.job";
import { ConfigError } from "@vf/shared";

describe("render worker FFmpeg args", () => {
  it("builds 1920x1080 30fps H.264/AAC command args", () => {
    const segment = buildSegmentArgs({
      visual: "image",
      mediaPath: "/tmp/1.png",
      audioPath: "/tmp/1.mp3",
      outputPath: "/tmp/1.mov",
      durationSec: 8.5,
    });
    assert.ok(segment.args.some((a) => a.includes("1920:1080")));
    const { args } = buildJoinArgs({ concatPath: "/tmp/concat.txt", outputPath: "/tmp/final.mp4", scenes: [] });
    assert.ok(args.includes("libx264"));
    assert.ok(args.includes("aac"));
    assert.equal(args[args.length - 1], "/tmp/final.mp4");
  });
});

describe("render fleet scaling decisions", () => {
  it("schedules a start when fleet is empty and no start is pending", () => {
    const action = decideFleetAction({
      runningCount: 0,
      startScheduled: false,
      queueDepth: 1,
      maxWorkers: 2,
    });
    assert.equal(action, "schedule_start");
  });

  it("does not schedule another start when one is pending or worker has capacity", () => {
    assert.equal(
      decideFleetAction({ runningCount: 0, startScheduled: true, queueDepth: 3, maxWorkers: 2 }),
      "noop",
    );
    assert.equal(
      decideFleetAction({ runningCount: 1, startScheduled: false, queueDepth: 4, maxWorkers: 2 }),
      "noop",
    );
  });

  it("scales up when queue depth per worker exceeds 6 and below max", () => {
    assert.equal(
      decideFleetAction({ runningCount: 1, startScheduled: false, queueDepth: 7, maxWorkers: 2 }),
      "scale_up",
    );
    assert.equal(
      decideFleetAction({ runningCount: 2, startScheduled: false, queueDepth: 20, maxWorkers: 2 }),
      "noop",
    );
  });

  it("falls back to on-demand once when spot throws capacity error", async () => {
    const modes: boolean[] = [];
    const instanceId = await launchWithSpotFallback(true, async (useSpot) => {
      modes.push(useSpot);
      if (useSpot) {
        const err = new Error("InsufficientInstanceCapacity");
        err.name = "InsufficientInstanceCapacity";
        throw err;
      }
      return "i-ondemand123";
    });
    assert.equal(instanceId, "i-ondemand123");
    assert.deepEqual(modes, [true, false]);
  });

  it("launchWithSpotFallback falls back on AuthFailure.ServiceLinkedRole", async () => {
    const calls: boolean[] = [];
    const id = await launchWithSpotFallback(true, async (spot) => {
      calls.push(spot);
      if (spot) {
        const err = new Error("missing SLR");
        err.name = "AuthFailure.ServiceLinkedRole";
        throw err;
      }
      return "i-od-slr";
    });
    assert.equal(id, "i-od-slr");
    assert.deepEqual(calls, [true, false]);
  });

  it("launchWithSpotFallback falls back on InsufficientInstanceCapacity and not on UnauthorizedOperation", async () => {
    for (const code of [
      "InsufficientInstanceCapacity",
      "MaxSpotInstanceCountExceeded",
      "SpotMaxPriceTooLow",
      "Server.SpotInstanceCapacity",
    ]) {
      const modes: boolean[] = [];
      const id = await launchWithSpotFallback(true, async (useSpot) => {
        modes.push(useSpot);
        if (useSpot) {
          const err = new Error(code);
          err.name = code;
          throw err;
        }
        return `i-od-${code}`;
      });
      assert.equal(id, `i-od-${code}`);
      assert.deepEqual(modes, [true, false], `expected fallback for ${code}`);
    }

    const authModes: boolean[] = [];
    let authErr: Error | undefined;
    try {
      await launchWithSpotFallback(true, async (useSpot) => {
        authModes.push(useSpot);
        const err = new Error("You are not authorized to perform this operation.");
        err.name = "UnauthorizedOperation";
        throw err;
      });
    } catch (err: unknown) {
      if (err instanceof Error) authErr = err;
    }
    assert.ok(authErr instanceof Error && authErr.name === "UnauthorizedOperation");
    assert.deepEqual(authModes, [true]);
  });

  it("launchRenderWorker passes ClientToken derived from jobId", async () => {
    const sent: Array<{ input?: JsonObject }> = [];
    const fakeEc2 = {
      send: async (cmd: { input?: JsonObject }) => {
        sent.push(cmd);
        return { Instances: [{ InstanceId: "i-abc123" }] };
      },
    };
    const res = await launchRenderWorker(
      {
        ec2: fakeEc2 as never,
        launchTemplateId: "lt-012345",
        useSpot: false,
        renderAmiId: "ami-0123456789abcdef0",
        now: () => new Date("2026-12-19T12:00:00.000Z"),
      },
      { jobId: "job-42" },
    );
    assert.deepEqual(res, { instanceId: "i-abc123" });
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.input?.ClientToken, "render-job-42");
  });

  it("launchRenderWorker sets terminate-on-shutdown and tags", async () => {
    const sent: Array<{ input?: JsonObject }> = [];
    const fakeEc2 = {
      send: async (cmd: { input?: JsonObject }) => {
        sent.push(cmd);
        return { Instances: [{ InstanceId: "i-tagged" }] };
      },
    };
    await launchRenderWorker(
      {
        ec2: fakeEc2 as never,
        launchTemplateId: "lt-012345",
        useSpot: true,
        renderAmiId: "ami-0123456789abcdef0",
        stage: "dev",
        now: () => new Date("2026-12-19T12:34:56.000Z"),
      },
      { jobId: "job-tags" },
    );
    const input = sent[0]?.input as {
      InstanceInitiatedShutdownBehavior?: string;
      TagSpecifications?: Array<{
        ResourceType?: string;
        Tags?: Array<{ Key: string; Value: string }>;
      }>;
    };
    assert.equal(input.InstanceInitiatedShutdownBehavior, "terminate");
    const instanceSpec = input.TagSpecifications?.find((s) => s.ResourceType === "instance");
    assert.ok(instanceSpec, "expected instance TagSpecifications");
    const tags = new Map((instanceSpec.Tags ?? []).map((t) => [t.Key, t.Value]));
    assert.equal(tags.get("vf:role"), "render-worker");
    assert.equal(tags.get("vf:launchedAt"), "2026-12-19T12:34:56.000Z");
    assert.equal(tags.get("vf:stage"), "dev");
  });

  it('launchRenderWorker refuses to launch if render-ami-id is "unconfigured"', async () => {
    let called = false;
    const fakeEc2 = {
      send: async () => {
        called = true;
        return { Instances: [{ InstanceId: "i-should-not-launch" }] };
      },
    };
    let unconfErr: Error | undefined;
    try {
      await launchRenderWorker(
        {
          ec2: fakeEc2 as never,
          launchTemplateId: "lt-012345",
          useSpot: false,
          renderAmiId: "unconfigured",
        },
        { jobId: "job-unconf" },
      );
    } catch (err: unknown) {
      if (err instanceof Error) unconfErr = err;
    }
    assert.ok(unconfErr instanceof ConfigError);
    assert.equal(called, false);
  });

  it("launchRenderWorker passes ImageId from configured render-ami-id", async () => {
    const sent: Array<{ input?: JsonObject }> = [];
    const fakeEc2 = {
      send: async (cmd: { input?: JsonObject }) => {
        sent.push(cmd);
        return { Instances: [{ InstanceId: "i-with-ami" }] };
      },
    };
    const res = await launchRenderWorker(
      {
        ec2: fakeEc2 as never,
        launchTemplateId: "lt-012345",
        useSpot: false,
        renderAmiId: "ami-0abc1234def567890",
      },
      { jobId: "job-ami" },
    );
    assert.deepEqual(res, { instanceId: "i-with-ami" });
    assert.equal(sent[0]?.input?.ImageId, "ami-0abc1234def567890");
  });

  it("launchRenderWorker uses distinct ClientToken on on-demand fallback after spot capacity error", async () => {
    const tokens: string[] = [];
    const fakeEc2 = {
      send: async (cmd: { input?: JsonObject }) => {
        tokens.push(String(cmd.input?.ClientToken ?? ""));
        if (cmd.input?.InstanceMarketOptions) {
          const err = new Error("No spot capacity");
          err.name = "MaxSpotInstanceCountExceeded";
          throw err;
        }
        return { Instances: [{ InstanceId: "i-fallback-1" }] };
      },
    };
    const res = await launchRenderWorker(
      {
        ec2: fakeEc2 as never,
        launchTemplateId: "lt-012345",
        useSpot: true,
        renderAmiId: "ami-0123456789abcdef0",
      },
      { jobId: "job-spot" },
    );
    assert.deepEqual(res, { instanceId: "i-fallback-1" });
    assert.deepEqual(tokens, ["render-job-spot", "render-job-spot-od"]);
  });
});

describe("render worker message processing", () => {
  it("completes render, uploads output, sends TaskSuccess, and deletes message", async () => {
    const events: string[] = [];
    const deps: WorkerDeps = {
      markRunning: async () => { events.push("running"); return { claimed: true }; },
      renderJob: async () => { events.push("render"); return "videos/c1/v1/render/final.mp4"; },
      markDone: async () => { events.push("done"); },
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => { events.push("taskSuccess"); },
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => { events.push("heartbeat"); },
      changeMessageVisibility: async () => {},
      deleteMessage: async () => { events.push("delete"); },
      requeueMessage: async () => { events.push("requeue"); },
      isSpotInterrupted: () => false,
    };
    await processRenderMessage(deps, {
      receiptHandle: "rh-1",
      jobId: "j1",
      manifestKey: "videos/c1/v1/manifest.json",
      taskToken: "tok-1",
    });
    assert.deepEqual(events, ["running", "render", "done", "taskSuccess", "delete"]);
  });

  it("requeues message with visibility 0 when spot interruption is detected", async () => {
    const events: string[] = [];
    const deps: WorkerDeps = {
      markRunning: async () => ({ claimed: true }),
      renderJob: async () => { throw new Error("interrupted"); },
      markDone: async () => {},
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => {},
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async () => { events.push("delete"); },
      requeueMessage: async () => { events.push("requeue"); },
      isSpotInterrupted: () => true,
    };
    await processRenderMessage(deps, {
      receiptHandle: "rh-1",
      jobId: "j1",
      manifestKey: "videos/c1/v1/manifest.json",
      taskToken: "tok-1",
    });
    assert.deepEqual(events, ["requeue"]);
  });

  it("sends TaskFailure and deletes message on non-interruption render error", async () => {
    const events: string[] = [];
    const deps: WorkerDeps = {
      markRunning: async () => ({ claimed: true }),
      renderJob: async () => { throw new Error("ffmpeg exited 1"); },
      markDone: async () => {},
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => {},
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async () => { events.push("delete"); },
      requeueMessage: async () => { events.push("requeue"); },
      isSpotInterrupted: () => false,
    };
    await processRenderMessage(deps, {
      receiptHandle: "rh-1",
      jobId: "j1",
      manifestKey: "videos/c1/v1/manifest.json",
      taskToken: "tok-1",
    });
    assert.deepEqual(events, ["failed", "taskFailure", "delete"]);
  });

  it("malformed JSON body is deleted and loop continues", async () => {
    const events: string[] = [];
    const deleted: string[] = [];
    const validJobId = "01ARZ3NDEKTSV4RRFFQ69G5FB1";
    const validMsg = JSON.stringify({
      jobId: validJobId,
      manifestKey: "work/c1/v1/manifest.json",
      taskToken: "tok-valid",
    });
    const queue: Array<RawQueueMessage | null> = [
      { body: "{not json", receiptHandle: "rh-bad", messageId: "m-bad" },
      { body: validMsg, receiptHandle: "rh-good", messageId: "m-good" },
      null,
      null,
    ];
    let idx = 0;
    const deps: WorkerDeps = {
      markRunning: async (jobId) => { events.push(`running:${jobId}`); return { claimed: true }; },
      renderJob: async () => "videos/c1/v1/render/final.mp4",
      markDone: async (jobId) => { events.push(`done:${jobId}`); },
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => { events.push("taskSuccess"); },
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async (rh) => { deleted.push(rh); },
      requeueMessage: async () => { events.push("requeue"); },
      isSpotInterrupted: () => false,
    };

    const parsed = parseRenderMessage("{not json");
    assert.ok("invalid" in parsed && parsed.invalid === true);

    await runWorkerLoop(deps, async () => queue[idx++] ?? null, { idleMs: 0 });
    assert.deepEqual(deleted, ["rh-bad", "rh-good"]);
    assert.deepEqual(events, [`running:${validJobId}`, `done:${validJobId}`, "taskSuccess"]);
  });

  it("message missing jobId is deleted and loop continues", async () => {
    const events: string[] = [];
    const deleted: string[] = [];
    const missingJobId = JSON.stringify({
      manifestKey: "videos/c1/v1/manifest.json",
      taskToken: "tok-1",
    });
    const validJobId = "01ARZ3NDEKTSV4RRFFQ69G5FB2";
    const validMsg = JSON.stringify({
      jobId: validJobId,
      manifestKey: "work/c1/v2/manifest.json",
      taskToken: "tok-2",
    });
    const queue: Array<RawQueueMessage | null> = [
      { body: missingJobId, receiptHandle: "rh-missing", messageId: "m-missing" },
      { body: validMsg, receiptHandle: "rh-2", messageId: "m-2" },
      null,
      null,
    ];
    let idx = 0;
    const deps: WorkerDeps = {
      markRunning: async (jobId) => { events.push(`running:${jobId}`); return { claimed: true }; },
      renderJob: async () => "videos/c1/v2/render/final.mp4",
      markDone: async (jobId) => { events.push(`done:${jobId}`); },
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => { events.push("taskSuccess"); },
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async (rh) => { deleted.push(rh); },
      requeueMessage: async () => { events.push("requeue"); },
      isSpotInterrupted: () => false,
    };

    const parsed = parseRenderMessage(missingJobId);
    assert.ok("invalid" in parsed && parsed.invalid === true);

    await runWorkerLoop(deps, async () => queue[idx++] ?? null, { idleMs: 0 });
    assert.deepEqual(deleted, ["rh-missing", "rh-2"]);
    assert.deepEqual(events, [`running:${validJobId}`, `done:${validJobId}`, "taskSuccess"]);
  });

  it("markFailed throwing inside the failure handler does not reject processRenderMessage", async () => {
    const events: string[] = [];
    const deps: WorkerDeps = {
      markRunning: async () => ({ claimed: true }),
      renderJob: async () => { throw new Error("render boom"); },
      markDone: async () => {},
      markFailed: async () => {
        events.push("failed");
        throw new Error("ddb unavailable");
      },
      sendTaskSuccess: async () => {},
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async () => { events.push("delete"); },
      requeueMessage: async () => {},
      isSpotInterrupted: () => false,
    };

    await assert.doesNotReject(() =>
      processRenderMessage(deps, {
        receiptHandle: "rh-1",
        jobId: "j1",
        manifestKey: "videos/c1/v1/manifest.json",
        taskToken: "tok-1",
      }),
    );
    assert.deepEqual(events, ["failed", "taskFailure", "delete"]);
  });

  it("sendTaskFailure throwing TaskTimedOut does not reject and message is still deleted", async () => {
    const events: string[] = [];
    const deps: WorkerDeps = {
      markRunning: async () => ({ claimed: true }),
      renderJob: async () => { throw new Error("render boom"); },
      markDone: async () => {},
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => {},
      sendTaskFailure: async () => {
        events.push("taskFailure");
        const err = new Error("task timed out");
        err.name = "TaskTimedOut";
        throw err;
      },
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async () => { events.push("delete"); },
      requeueMessage: async () => {},
      isSpotInterrupted: () => false,
    };

    await assert.doesNotReject(() =>
      processRenderMessage(deps, {
        receiptHandle: "rh-1",
        jobId: "j1",
        manifestKey: "videos/c1/v1/manifest.json",
        taskToken: "tok-1",
      }),
    );
    assert.deepEqual(events, ["failed", "taskFailure", "delete"]);
  });

  it("sendTaskSuccess throwing TaskTimedOut does not flip job to failed", async () => {
    const events: string[] = [];
    const deps: WorkerDeps = {
      markRunning: async () => { events.push("running"); return { claimed: true }; },
      renderJob: async () => { events.push("render"); return "videos/c1/v1/render/final.mp4"; },
      markDone: async () => { events.push("done"); },
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => {
        events.push("taskSuccess");
        const err = new Error("task timed out");
        err.name = "TaskTimedOut";
        throw err;
      },
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async () => { events.push("delete"); },
      requeueMessage: async () => {},
      isSpotInterrupted: () => false,
    };

    await assert.doesNotReject(() =>
      processRenderMessage(deps, {
        receiptHandle: "rh-1",
        jobId: "j1",
        manifestKey: "videos/c1/v1/manifest.json",
        taskToken: "tok-1",
      }),
    );
    assert.deepEqual(events, ["running", "render", "done", "taskSuccess", "delete"]);
  });

  it("sendTaskSuccess throwing non-terminal error returns cleanly without markFailed or sendTaskFailure", async () => {
    const events: string[] = [];
    const deps: WorkerDeps = {
      markRunning: async () => { events.push("running"); return { claimed: true }; },
      renderJob: async () => { events.push("render"); return "videos/c1/v1/render/final.mp4"; },
      markDone: async () => { events.push("done"); },
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => {
        events.push("taskSuccess");
        const err = new Error("transient network error");
        err.name = "ServiceUnavailable";
        throw err;
      },
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async () => { events.push("delete"); },
      requeueMessage: async () => { events.push("requeue"); },
      isSpotInterrupted: () => false,
    };

    await assert.doesNotReject(() =>
      processRenderMessage(deps, {
        receiptHandle: "rh-1",
        jobId: "j1",
        manifestKey: "videos/c1/v1/manifest.json",
        taskToken: "tok-1",
      }),
    );
    assert.deepEqual(events, ["running", "render", "done", "taskSuccess"]);
  });

  it("receiveMessage throwing a transient error is retried with backoff, loop survives", async () => {
    let calls = 0;
    const processed: string[] = [];
    const sleeps: number[] = [];
    const deps: WorkerDeps = {
      markRunning: async (jobId) => { processed.push(jobId); return { claimed: true }; },
      renderJob: async () => "videos/c1/v1/render/final.mp4",
      markDone: async () => {},
      markFailed: async () => {},
      sendTaskSuccess: async () => {},
      sendTaskFailure: async () => {},
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async () => {},
      requeueMessage: async () => {},
      isSpotInterrupted: () => false,
    };

    const msg: RenderQueueMessage = {
      receiptHandle: "rh-ok",
      jobId: "j-after-retry",
      manifestKey: "videos/c1/v1/manifest.json",
      taskToken: "tok-ok",
    };

    await runWorkerLoop(
      deps,
      async () => {
        calls += 1;
        if (calls === 1) {
          const err = new Error("throttled");
          err.name = "ThrottlingException";
          throw err;
        }
        if (calls === 2) return msg;
        return null;
      },
      {
        baseDelayMs: 10,
        maxDelayMs: 30_000,
        sleep: async (ms) => { sleeps.push(ms); },
        random: () => 0.5,
        idleMs: 0,
      },
    );

    assert.equal(calls, 3); // 1 fail + 1 msg + 1 empty poll
    assert.deepEqual(processed, ["j-after-retry"]);
    assert.equal(sleeps.length, 1);
  });

  it("keeps polling until idle for idleMs", async () => {
    let clock = 0;
    let calls = 0;
    const deps: WorkerDeps = {
      markRunning: async () => ({ claimed: true }),
      renderJob: async () => "videos/c1/v1/render/final.mp4",
      markDone: async () => {},
      markFailed: async () => {},
      sendTaskSuccess: async () => {},
      sendTaskFailure: async () => {},
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async () => {},
      requeueMessage: async () => {},
      isSpotInterrupted: () => false,
    };

    await runWorkerLoop(
      deps,
      async () => {
        calls += 1;
        clock += 20_000;
        return null;
      },
      { idleMs: 60_000, now: () => clock },
    );

    assert.equal(calls, 3);
  });

  it("a finished job restarts the idle clock", async () => {
    let clock = 0;
    let calls = 0;
    const msg: RenderQueueMessage = {
      receiptHandle: "rh-idle",
      jobId: "j-idle",
      manifestKey: "videos/c1/v1/manifest.json",
      taskToken: "tok-idle",
    };
    const deps: WorkerDeps = {
      markRunning: async () => ({ claimed: true }),
      renderJob: async () => {
        clock += 100_000; // render longer than the idle window
        return "videos/c1/v1/render/final.mp4";
      },
      markDone: async () => {},
      markFailed: async () => {},
      sendTaskSuccess: async () => {},
      sendTaskFailure: async () => {},
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async () => {},
      requeueMessage: async () => {},
      isSpotInterrupted: () => false,
    };

    await runWorkerLoop(
      deps,
      async () => {
        calls += 1;
        clock += 20_000;
        return calls === 3 ? msg : null;
      },
      { idleMs: 60_000, now: () => clock },
    );

    assert.equal(calls, 6); // 2 empty + 1 job + 3 empty after the job ends
  });

  it("IDLE_EXIT_MS is 15 minutes", () => {
    assert.equal(IDLE_EXIT_MS, 15 * 60_000);
  });

  it("SIGTERM/spot interrupt aborts in-flight render and requeues message (no delete)", async () => {
    const events: string[] = [];
    const controller = new AbortController();
    let interrupted = false;

    const deps: WorkerDeps = {
      markRunning: async () => { events.push("running"); return { claimed: true }; },
      renderJob: async (_msg, signal) => {
        events.push("render-start");
        return new Promise<string>((_, reject) => {
          signal?.addEventListener("abort", () => {
            events.push("render-aborted");
            reject(new Error("aborted"));
          });
          setTimeout(() => {
            interrupted = true;
            controller.abort(new Error("SIGTERM"));
          }, 10);
        });
      },
      markDone: async () => { events.push("done"); },
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => { events.push("taskSuccess"); },
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async () => { events.push("delete"); },
      requeueMessage: async () => { events.push("requeue"); },
      isSpotInterrupted: () => interrupted,
    };

    await processRenderMessage(
      deps,
      {
        receiptHandle: "rh-int",
        jobId: "j-int",
        manifestKey: "videos/c1/v1/manifest.json",
        taskToken: "tok-int",
      },
      { signal: controller.signal },
    );

    assert.deepEqual(events, ["running", "render-start", "render-aborted", "requeue"]);
  });

  it("runFfmpeg kills child and rejects with TimeoutError after timeoutMs", async () => {
    const controller = new AbortController();
    const start = Date.now();
    let timeoutErr: Error | undefined;
    try {
      await runFfmpeg(["-e", "setTimeout(()=>{},60000)"], {
        cmd: process.execPath,
        timeoutMs: 150,
        signal: controller.signal,
      });
    } catch (err: unknown) {
      if (err instanceof Error) timeoutErr = err;
    }
    assert.ok(timeoutErr instanceof TimeoutError);
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 5_000, `Expected quick termination after timeout, got ${elapsed}ms`);
  });

  it("heartbeat tick also extends message visibility to 900s", async (t) => {
    mock.timers.enable({ apis: ["setInterval"] });
    t.after(() => mock.timers.reset());

    const heartbeats: string[] = [];
    const visCalls: Array<{ receiptHandle: string; seconds: number }> = [];
    let finishRender!: (key: string) => void;

    const deps: WorkerDeps = {
      markRunning: async () => ({ claimed: true }),
      renderJob: () => new Promise<string>((resolve) => { finishRender = resolve; }),
      markDone: async () => {},
      markFailed: async () => {},
      sendTaskSuccess: async () => {},
      sendTaskFailure: async () => {},
      sendHeartbeat: async (token) => { heartbeats.push(token); },
      changeMessageVisibility: async (receiptHandle, seconds) => {
        visCalls.push({ receiptHandle, seconds });
      },
      deleteMessage: async () => {},
      requeueMessage: async () => {},
      isSpotInterrupted: () => false,
    };

    const done = processRenderMessage(deps, {
      receiptHandle: "rh-hb",
      jobId: "j-hb",
      manifestKey: "videos/c1/v1/manifest.json",
      taskToken: "tok-hb",
    });

    await Promise.resolve();
    mock.timers.tick(60_000);
    await Promise.resolve();
    mock.timers.tick(60_000);
    await Promise.resolve();

    finishRender("videos/c1/v1/render/final.mp4");
    await done;

    assert.deepEqual(heartbeats, ["tok-hb", "tok-hb"]);
    assert.deepEqual(visCalls, [
      { receiptHandle: "rh-hb", seconds: 900 },
      { receiptHandle: "rh-hb", seconds: 900 },
    ]);
  });

  it("second worker receiving a message for a job already running is skipped without deleting", async () => {
    const events: string[] = [];
    const deps: WorkerDeps = {
      markRunning: async () => { events.push("claim"); return { claimed: false }; },
      renderJob: async () => { events.push("render"); return "videos/c1/v1/render/final.mp4"; },
      markDone: async () => { events.push("done"); },
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => { events.push("taskSuccess"); },
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async () => { events.push("delete"); },
      requeueMessage: async () => { events.push("requeue"); },
      isSpotInterrupted: () => false,
    };

    await processRenderMessage(deps, {
      receiptHandle: "rh-dup",
      jobId: "j-dup",
      manifestKey: "videos/c1/v1/manifest.json",
      taskToken: "tok-dup",
    });

    assert.deepEqual(events, ["claim"]);
  });

  it("markRunning returns claimed:false on ConditionalCheckFailedException", async () => {
    const sentInputs: (JsonObject | undefined)[] = [];
    const fakeDoc = {
      send: async (cmd: { input?: JsonObject }) => {
        sentInputs.push(cmd.input);
        const err = new Error("Conditional check failed");
        err.name = "ConditionalCheckFailedException";
        throw err;
      },
    };

    const res = await markJobRunning(fakeDoc as never, "VF-Dev-RenderJob", "j-race", "worker-1");
    assert.deepEqual(res, { claimed: false, status: "running" });
    assert.equal(sentInputs.length, 2);
    const input = sentInputs[0] as { ConditionExpression?: string; UpdateExpression?: string; ExpressionAttributeValues?: JsonObject };
    assert.ok(input.ConditionExpression?.includes(":queued"));
    assert.ok(input.ConditionExpression?.includes(":running"));
    assert.ok(input.ConditionExpression?.includes("workerId"));
    assert.ok(input.ConditionExpression?.includes("leaseExpiresAt < :now"));
    assert.ok(input.UpdateExpression?.includes("ADD attempts :one"));
    assert.equal(input.ExpressionAttributeValues?.[":workerId"], "worker-1");
  });

  it("handleDlqMessage marks job failed and sends task failure; swallows TaskTimedOut", async () => {
    const calls: Array<{ fn: string; args: JsonValue[] }> = [];
    await handleDlqMessage(
      {
        receiptHandle: "rh-dlq",
        jobId: "j-dlq",
        manifestKey: "videos/c1/v1/manifest.json",
        taskToken: "tok-dlq",
      },
      {
        markFailed: async (jobId, message) => {
          calls.push({ fn: "markFailed", args: [jobId, message] });
        },
        sendTaskFailure: async (taskToken, message, error) => {
          calls.push({ fn: "sendTaskFailure", args: [taskToken, message, error] });
        },
      },
    );

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.fn, "markFailed");
    assert.equal(calls[0]?.args[0], "j-dlq");
    assert.equal(calls[1]?.fn, "sendTaskFailure");
    assert.equal(calls[1]?.args[0], "tok-dlq");
    assert.equal(calls[1]?.args[2], "RenderDeadLettered");

    // Swallows TaskTimedOut without rejecting
    await assert.doesNotReject(() =>
      handleDlqMessage(
        {
          receiptHandle: "rh-dlq2",
          jobId: "j-dlq2",
          manifestKey: "videos/c1/v1/manifest.json",
          taskToken: "tok-expired",
        },
        {
          markFailed: async () => {},
          sendTaskFailure: async () => {
            const err = new Error("Task timed out");
            err.name = "TaskTimedOut";
            throw err;
          },
        },
      ),
    );
  });

  it("releases job claim on spot-interruption requeue so another worker can claim it", async () => {
    const state = { status: "queued", workerId: undefined as string | undefined };
    const events: string[] = [];

    const fakeDoc = {
      send: async (cmd: { input?: JsonObject }) => {
        const input = cmd.input ?? {};
        const expr = String(input.UpdateExpression ?? "");
        const values = (input.ExpressionAttributeValues ?? {}) as JsonObject;
        if (expr.includes("REMOVE workerId")) {
          if (state.status !== "running" || state.workerId !== values[":workerId"]) {
            const err = new Error("Conditional check failed");
            err.name = "ConditionalCheckFailedException";
            throw err;
          }
          state.status = "queued";
          state.workerId = undefined;
          return {};
        }
        // markJobRunning
        const canClaim =
          state.status === "queued" ||
          (state.status === "running" && state.workerId === values[":workerId"]);
        if (!canClaim) {
          const err = new Error("Conditional check failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        state.status = "running";
        state.workerId = String(values[":workerId"]);
        return {};
      },
    };

    const msg: RenderQueueMessage = {
      receiptHandle: "rh-spot",
      jobId: "j-spot",
      manifestKey: "videos/c1/v1/manifest.json",
      taskToken: "tok-spot",
    };

    const workerADeps: WorkerDeps = {
      markRunning: (jobId) => markJobRunning(fakeDoc as never, "VF-Dev-RenderJob", jobId, "worker-A"),
      releaseJob: async (jobId) => {
        events.push("release:worker-A");
        await releaseJobClaim(fakeDoc as never, "VF-Dev-RenderJob", jobId, "worker-A");
      },
      renderJob: async () => {
        events.push("render:worker-A");
        throw new Error("spot interruption");
      },
      markDone: async () => {},
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => {},
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => {},
      changeMessageVisibility: async () => {},
      deleteMessage: async () => { events.push("delete"); },
      requeueMessage: async () => { events.push("requeue"); },
      isSpotInterrupted: () => true,
    };

    await processRenderMessage(workerADeps, msg);
    assert.deepEqual(events, ["render:worker-A", "release:worker-A", "requeue"]);
    assert.equal(state.status, "queued");
    assert.equal(state.workerId, undefined);

    // Worker B can now claim the released job
    const workerBClaim = await markJobRunning(fakeDoc as never, "VF-Dev-RenderJob", "j-spot", "worker-B");
    assert.equal(workerBClaim.claimed, true);
    assert.equal(state.status, "running");
    assert.equal(state.workerId, "worker-B");

    // Releasing by worker-A after worker-B claimed is a no-op (swallows ConditionalCheckFailedException)
    await assert.doesNotReject(() =>
      releaseJobClaim(fakeDoc as never, "VF-Dev-RenderJob", "j-spot", "worker-A"),
    );
    assert.equal(state.workerId, "worker-B");
  });
});

describe("fleet reaper", () => {
  const nowMs = Date.parse("2026-12-19T18:00:00.000Z");

  it("reaper terminates instances older than maxAgeMs", async () => {
    const terminated: string[][] = [];
    const res = await runFleetReaper(
      {
        listWorkerInstances: async () => [
          {
            instanceId: "i-old",
            launchedAtMs: nowMs - 8 * 3600_000 - 60_000,
            tags: { "vf:role": "render-worker" },
          },
        ],
        getQueueCounts: async () => ({ visible: 3, inFlight: 1 }),
        hasInFlightJob: async () => true,
        terminateInstances: async (ids) => {
          terminated.push(ids);
        },
      },
      nowMs,
      DEFAULT_MAX_AGE_MS,
    );
    assert.deepEqual(res, { terminated: ["i-old"] });
    assert.deepEqual(terminated, [["i-old"]]);
  });

  it("reaper leaves young instances", async () => {
    const terminated: string[][] = [];
    const res = await runFleetReaper(
      {
        listWorkerInstances: async () => [
          {
            instanceId: "i-young",
            launchedAtMs: nowMs - 5 * 60_000,
            tags: { "vf:role": "render-worker" },
          },
        ],
        getQueueCounts: async () => ({ visible: 0, inFlight: 0 }),
        hasInFlightJob: async () => false,
        terminateInstances: async (ids) => {
          terminated.push(ids);
        },
      },
      nowMs,
      DEFAULT_MAX_AGE_MS,
    );
    assert.deepEqual(res, { terminated: [] });
    assert.deepEqual(terminated, []);
  });

  it("reaper ignores untagged instances", async () => {
    const terminated: string[][] = [];
    const res = await runFleetReaper(
      {
        listWorkerInstances: async () => [
          {
            instanceId: "i-untagged",
            launchedAtMs: nowMs - DEFAULT_MAX_AGE_MS * 2,
            tags: {} as Record<string, string>,
          },
          {
            instanceId: "i-other-role",
            launchedAtMs: nowMs - DEFAULT_MAX_AGE_MS * 2,
            tags: { "vf:role": "bastion" },
          },
        ],
        getQueueCounts: async () => ({ visible: 0, inFlight: 0 }),
        hasInFlightJob: async () => false,
        terminateInstances: async (ids) => {
          terminated.push(ids);
        },
      },
      nowMs,
      DEFAULT_MAX_AGE_MS,
    );
    assert.deepEqual(res, { terminated: [] });
    assert.deepEqual(terminated, []);
  });

  it("reaper terminates instance running > 15 min when queue is empty and no in-flight job", async () => {
    const terminated: string[][] = [];
    const res = await runFleetReaper(
      {
        listWorkerInstances: async () => [
          {
            instanceId: "i-idle",
            launchedAtMs: nowMs - DEFAULT_IDLE_MAX_AGE_MS - 1_000,
            tags: { "vf:role": "render-worker" },
          },
        ],
        getQueueCounts: async () => ({ visible: 0, inFlight: 0 }),
        hasInFlightJob: async () => false,
        terminateInstances: async (ids) => {
          terminated.push(ids);
        },
      },
      nowMs,
      DEFAULT_MAX_AGE_MS,
    );
    assert.deepEqual(res, { terminated: ["i-idle"] });
    assert.deepEqual(terminated, [["i-idle"]]);
  });

  it("reaper leaves instance running > 15 min when queue has work or job is in-flight", async () => {
    const terminated: string[][] = [];
    const busyQueueRes = await runFleetReaper(
      {
        listWorkerInstances: async () => [
          {
            instanceId: "i-busy-q",
            launchedAtMs: nowMs - 30 * 60_000,
            tags: { "vf:role": "render-worker" },
          },
        ],
        getQueueCounts: async () => ({ visible: 0, inFlight: 1 }),
        hasInFlightJob: async () => false,
        terminateInstances: async (ids) => {
          terminated.push(ids);
        },
      },
      nowMs,
      DEFAULT_MAX_AGE_MS,
    );
    assert.deepEqual(busyQueueRes, { terminated: [] });

    const busyJobRes = await runFleetReaper(
      {
        listWorkerInstances: async () => [
          {
            instanceId: "i-busy-ddb",
            launchedAtMs: nowMs - 30 * 60_000,
            tags: { "vf:role": "render-worker" },
          },
        ],
        getQueueCounts: async () => ({ visible: 0, inFlight: 0 }),
        hasInFlightJob: async () => true,
        terminateInstances: async (ids) => {
          terminated.push(ids);
        },
      },
      nowMs,
      DEFAULT_MAX_AGE_MS,
    );
    assert.deepEqual(busyJobRes, { terminated: [] });
    assert.deepEqual(terminated, []);
  });
});

describe("fleet scaler", () => {
  const nowMs = Date.parse("2026-12-19T18:00:00.000Z");

  it("scaler never exceeds MAX_RENDER_INSTANCES", async () => {
    const launched: string[] = [];
    const atCap = await runFleetScaler(
      {
        getQueueCounts: async () => ({ visible: 50, inFlight: 10 }),
        listWorkerInstances: async () => [
          { instanceId: "i-1", launchedAtMs: nowMs - 60_000, tags: { "vf:role": "render-worker" } },
          { instanceId: "i-2", launchedAtMs: nowMs - 60_000, tags: { "vf:role": "render-worker" } },
        ],
        getMaxWorkers: async () => 10,
        getMaxRenderInstances: async () => DEFAULT_MAX_RENDER_INSTANCES,
        launchWorker: async ({ jobId }) => {
          launched.push(jobId);
          return { instanceId: "i-should-not-launch" };
        },
      },
      nowMs,
    );
    assert.deepEqual(atCap, { action: "noop", launched: 0 });
    assert.deepEqual(launched, []);

    const killLaunched: string[] = [];
    const killSwitch = await runFleetScaler(
      {
        getQueueCounts: async () => ({ visible: 10, inFlight: 0 }),
        listWorkerInstances: async () => [],
        getMaxWorkers: async () => 5,
        getMaxRenderInstances: async () => 0,
        launchWorker: async ({ jobId }) => {
          killLaunched.push(jobId);
          return { instanceId: "i-killswitch" };
        },
      },
      nowMs,
    );
    assert.deepEqual(killSwitch, { action: "noop", launched: 0 });
    assert.deepEqual(killLaunched, []);
  });

  it("scaler counts running instances from EC2 not DynamoDB", async () => {
    const launched: string[] = [];
    let listCalls = 0;
    const res = await runFleetScaler(
      {
        getQueueCounts: async () => ({ visible: 5, inFlight: 0 }),
        listWorkerInstances: async () => {
          listCalls += 1;
          return [
            { instanceId: "i-ec2-1", launchedAtMs: nowMs - 10_000, tags: { "vf:role": "render-worker" } },
          ];
        },
        getMaxWorkers: async () => 2,
        getMaxRenderInstances: async () => 2,
        launchWorker: async ({ jobId }) => {
          launched.push(jobId);
          return { instanceId: "i-2" };
        },
      },
      nowMs,
    );
    assert.equal(listCalls, 1);
    assert.deepEqual(res, { action: "noop", launched: 0 });
    assert.deepEqual(launched, []);
  });

  it("scaler noop when queue empty", async () => {
    const launched: string[] = [];
    const res = await runFleetScaler(
      {
        getQueueCounts: async () => ({ visible: 0, inFlight: 0 }),
        listWorkerInstances: async () => [],
        getMaxWorkers: async () => 2,
        getMaxRenderInstances: async () => 2,
        launchWorker: async ({ jobId }) => {
          launched.push(jobId);
          return { instanceId: "i-nope" };
        },
      },
      nowMs,
    );
    assert.deepEqual(res, { action: "noop", launched: 0 });
    assert.deepEqual(launched, []);
  });

  it("scaler launches one per 6 queued jobs", async () => {
    const launched: string[] = [];
    const first = await runFleetScaler(
      {
        getQueueCounts: async () => ({ visible: 1, inFlight: 0 }),
        listWorkerInstances: async () => [],
        getMaxWorkers: async () => 2,
        getMaxRenderInstances: async () => 2,
        launchWorker: async ({ jobId }) => {
          launched.push(jobId);
          return { instanceId: "i-first" };
        },
      },
      nowMs,
    );
    assert.deepEqual(first, { action: "schedule_start", launched: 1 });
    assert.equal(launched.length, 1);

    // At 6 queued jobs for 1 worker (6 / 1 > 6 is false): noop
    const sixJobs = await runFleetScaler(
      {
        getQueueCounts: async () => ({ visible: 6, inFlight: 0 }),
        listWorkerInstances: async () => [
          { instanceId: "i-first", launchedAtMs: nowMs - 10_000, tags: { "vf:role": "render-worker" } },
        ],
        getMaxWorkers: async () => 2,
        getMaxRenderInstances: async () => 2,
        launchWorker: async ({ jobId }) => {
          launched.push(jobId);
          return { instanceId: "i-not-yet" };
        },
      },
      nowMs,
    );
    assert.deepEqual(sixJobs, { action: "noop", launched: 0 });
    assert.equal(launched.length, 1);

    // At 7 queued jobs for 1 worker (7 / 1 > 6 is true): scale_up
    const sevenJobs = await runFleetScaler(
      {
        getQueueCounts: async () => ({ visible: 7, inFlight: 0 }),
        listWorkerInstances: async () => [
          { instanceId: "i-first", launchedAtMs: nowMs - 10_000, tags: { "vf:role": "render-worker" } },
        ],
        getMaxWorkers: async () => 2,
        getMaxRenderInstances: async () => 2,
        launchWorker: async ({ jobId }) => {
          launched.push(jobId);
          return { instanceId: "i-second" };
        },
      },
      nowMs,
    );
    assert.deepEqual(sevenJobs, { action: "scale_up", launched: 1 });
    assert.equal(launched.length, 2);
    assert.equal(launched[0], `scale-${Math.floor(nowMs / 60_000)}-0`);
    assert.equal(launched[1], `scale-${Math.floor(nowMs / 60_000)}-1`);
  });

  it("scaler emits RunningRenderInstances count for both empty and active queues", async () => {
    const emitted: number[] = [];
    await runFleetScaler(
      {
        getQueueCounts: async () => ({ visible: 0, inFlight: 0 }),
        listWorkerInstances: async () => [
          { instanceId: "i-1", launchedAtMs: nowMs - 10_000, tags: { "vf:role": "render-worker" } },
        ],
        getMaxWorkers: async () => 2,
        getMaxRenderInstances: async () => 2,
        launchWorker: async () => ({ instanceId: "i-unused" }),
        emitMetric: async (count) => { emitted.push(count); },
      },
      nowMs,
    );
    await runFleetScaler(
      {
        getQueueCounts: async () => ({ visible: 2, inFlight: 1 }),
        listWorkerInstances: async () => [
          { instanceId: "i-1", launchedAtMs: nowMs - 10_000, tags: { "vf:role": "render-worker" } },
          { instanceId: "i-2", launchedAtMs: nowMs - 10_000, tags: { "vf:role": "render-worker" } },
        ],
        getMaxWorkers: async () => 2,
        getMaxRenderInstances: async () => 2,
        launchWorker: async () => ({ instanceId: "i-unused" }),
        emitMetric: async (count) => { emitted.push(count); },
      },
      nowMs,
    );
    assert.deepEqual(emitted, [1, 2]);
  });
});

describe("render hard deadline", () => {
  it("DEFAULT_RENDER_MAX_SECONDS is 5400 and createRenderDeadlineSignal aborts with TimeoutError", async () => {
    assert.equal(DEFAULT_RENDER_MAX_SECONDS, 5400);
    const base = new AbortController();
    const { signal, dispose } = createRenderDeadlineSignal(base.signal, 30);
    try {
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      assert.equal(signal.aborted, true);
      assert.ok(signal.reason instanceof TimeoutError);
    } finally {
      dispose();
    }
  });
});

describe("render worker IAM policy", () => {
  it("reads work/ and the worker bundle, writes only render output", () => {
    // Read as source: importing the infra file would pull SST globals into type-check
    const source = readFileSync("services/production/infra/render.infrastructure.ts", "utf8");
    const policy = source.slice(source.indexOf("function buildWorkerPolicy"), source.indexOf("function createRenderFleetInfrastructure"));
    const s3Resources = [...policy.matchAll(/arn:aws:s3:::\$\{bucket\}\/([^`]*)`/g)].map((m) => m[1]);
    assert.deepEqual(s3Resources, ["work/*", "worker/*", "videos/*/*/render/*"]);
    assert.deepEqual(policy.match(/s3:\w+/g), ["s3:GetObject", "s3:PutObject", "s3:AbortMultipartUpload"]);
  });
});
