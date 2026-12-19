// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Worker and fleet helpers under test
import { buildFfmpegArgs } from "@vf/production/worker/ffmpeg-args";
import { processRenderMessage, type WorkerDeps } from "@vf/production/worker/worker-loop";
import {
  decideFleetAction,
  launchWithSpotFallback,
} from "@vf/production/infrastructure/fleet-ops";

describe("render worker FFmpeg args", () => {
  it("builds 1920x1080 30fps H.264/AAC command args with overlay text", () => {
    const args = buildFfmpegArgs({
      imagePath: "/tmp/1.png",
      audioPath: "/tmp/1.mp3",
      outputPath: "/tmp/1.mp4",
      durationSec: 8.5,
      overlayText: "MARS 1999",
    });
    assert.ok(args.includes("1920x1080") || args.some((a) => a.includes("1920:1080")));
    assert.ok(args.includes("libx264"));
    assert.ok(args.includes("aac"));
    assert.ok(args.some((a) => a.includes("drawtext") && a.includes("MARS 1999")));
    assert.equal(args[args.length - 1], "/tmp/1.mp4");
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
});

describe("render worker message processing", () => {
  it("completes render, uploads output, sends TaskSuccess, and deletes message", async () => {
    const events: string[] = [];
    const deps: WorkerDeps = {
      markRunning: async () => { events.push("running"); },
      renderJob: async () => { events.push("render"); return "videos/c1/v1/render/final.mp4"; },
      markDone: async () => { events.push("done"); },
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => { events.push("taskSuccess"); },
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => { events.push("heartbeat"); },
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
      markRunning: async () => {},
      renderJob: async () => { throw new Error("interrupted"); },
      markDone: async () => {},
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => {},
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => {},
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
      markRunning: async () => {},
      renderJob: async () => { throw new Error("ffmpeg exited 1"); },
      markDone: async () => {},
      markFailed: async () => { events.push("failed"); },
      sendTaskSuccess: async () => {},
      sendTaskFailure: async () => { events.push("taskFailure"); },
      sendHeartbeat: async () => {},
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
});
