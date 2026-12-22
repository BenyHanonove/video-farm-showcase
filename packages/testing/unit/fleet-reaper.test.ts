// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Fleet reaper under test
import { runFleetReaper } from "@vf/production/infrastructure/jobs/fleetReaper.job";

describe("fleet reaper hardening (H6 T4)", () => {
  const now = 10 * 3600_000;

  it("spares a 4h instance with an in-flight job and reaps a 9h instance", async () => {
    const terminated: string[] = [];
    await runFleetReaper(
      {
        listWorkerInstances: async () => [
          { instanceId: "i-4h", launchedAtMs: now - 4 * 3600_000, tags: { "vf:role": "render-worker", "vf:stage": "dev" } },
          { instanceId: "i-9h", launchedAtMs: now - 9 * 3600_000, tags: { "vf:role": "render-worker", "vf:stage": "dev" } },
        ],
        getQueueCounts: async () => ({ visible: 0, inFlight: 0 }),
        hasInFlightJob: async () => true,
        terminateInstances: async (ids) => {
          terminated.push(...ids);
        },
      },
      now,
      undefined,
      undefined,
      "dev",
    );
    assert.deepEqual(terminated, ["i-9h"]);
  });

  it("reaps an instance with non-finite launchedAtMs and skips stage mismatches", async () => {
    const terminated: string[] = [];
    await runFleetReaper(
      {
        listWorkerInstances: async () => [
          { instanceId: "i-nan", launchedAtMs: Number.NaN, tags: { "vf:role": "render-worker", "vf:stage": "dev" } },
          { instanceId: "i-live", launchedAtMs: now - 10 * 3600_000, tags: { "vf:role": "render-worker", "vf:stage": "live" } },
        ],
        getQueueCounts: async () => ({ visible: 0, inFlight: 0 }),
        hasInFlightJob: async () => false,
        terminateInstances: async (ids) => {
          terminated.push(...ids);
        },
      },
      now,
      undefined,
      undefined,
      "dev",
    );
    assert.deepEqual(terminated, ["i-nan"]);
  });
});
