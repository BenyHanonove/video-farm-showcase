import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Reconciler under test
import {
  reconcileStrandedVideos,
  type ExecutionState,
  type ReconcilerDeps,
  type StrandedVideoRef,
} from "@vf/production/infrastructure/jobs/reconciler.job";

const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;
const NOW = 100 * HOUR;

function makeDeps(active: StrandedVideoRef[], states: Record<string, ExecutionState>, conflict = false) {
  const failed: Array<{ id: string; step: string; message: string }> = [];
  const deps: ReconcilerDeps = {
    async listQueuedWithoutExecution() {
      return [];
    },
    async markQueuedFailed() {},
    async listActive() {
      return active;
    },
    async describeExecution(arn) {
      return states[arn] ?? "NOT_FOUND";
    },
    async markFailed(input) {
      if (conflict) return false;
      failed.push({ id: input.id, step: input.step, message: input.message });
      return true;
    },
    async listAbandonedThumbnails() {
      return [];
    },
    async expireThumbnail() {
      return true;
    },
  };
  return { deps, failed };
}

describe("abandoned chat thumbnails", () => {
  it("are put back in review, except one that moved on meanwhile", async () => {
    const { deps } = makeDeps([], {});
    deps.listAbandonedThumbnails = async (nowMs) => (nowMs === NOW ? [{ channelId: "c", id: "a" }, { channelId: "c", id: "b" }] : []);
    deps.expireThumbnail = async ({ id }) => id === "a";
    assert.deepEqual(await reconcileStrandedVideos(deps, NOW), { failed: [], released: ["a"], executionsChecked: 0 });
  });
});

function video(id: string, ageMs: number, arn?: string): StrandedVideoRef {
  return { channelId: "c", id, status: "preparing", createdAt: NOW - ageMs, timestamp: NOW - ageMs, attempt: 1, ...(arn ? { executionArn: arn } : {}) };
}

describe("reconcileStrandedVideos for active videos (H5 T12)", () => {
  it("fails a video whose execution already ended", async () => {
    const { deps, failed } = makeDeps([video("a", 30 * MIN, "arn-a")], { "arn-a": "FAILED" });
    const res = await reconcileStrandedVideos(deps, NOW);
    assert.deepEqual(res.failed, ["a"]);
    assert.equal(failed[0]?.step, "reconciler");
    assert.equal(res.executionsChecked, 1);
  });

  it("leaves a running recent video alone", async () => {
    const { deps } = makeDeps([video("a", 30 * MIN, "arn-a")], { "arn-a": "RUNNING" });
    assert.deepEqual((await reconcileStrandedVideos(deps, NOW)).failed, []);
  });

  it("fails a running video older than 11 h", async () => {
    const { deps } = makeDeps([video("a", 12 * HOUR, "arn-a")], { "arn-a": "RUNNING" });
    assert.deepEqual((await reconcileStrandedVideos(deps, NOW)).failed, ["a"]);
  });

  it("gives a missing execution a 5 minute grace", async () => {
    const fresh = makeDeps([video("a", 2 * MIN, "arn-a")], {});
    assert.deepEqual((await reconcileStrandedVideos(fresh.deps, NOW)).failed, []);
    const old = makeDeps([video("b", 10 * MIN, "arn-b")], {});
    assert.deepEqual((await reconcileStrandedVideos(old.deps, NOW)).failed, ["b"]);
  });

  it("ignores a Conflict because the video moved on", async () => {
    const { deps } = makeDeps([video("a", 30 * MIN, "arn-a")], { "arn-a": "FAILED" }, true);
    const res = await reconcileStrandedVideos(deps, NOW);
    assert.deepEqual(res.failed, []);
  });
});
