// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Fleet scaler under test
import {
  MAX_LAUNCHES_PER_15_MIN,
  runFleetScaler,
  validateInstanceType,
} from "@vf/production/infrastructure/jobs/fleetScaler.job";

describe("fleet scaler hardening (H6 T4)", () => {
  it("does not launch when only in-flight messages exist (visible === 0)", async () => {
    let launched = 0;
    const res = await runFleetScaler(
      {
        getQueueCounts: async () => ({ visible: 0, inFlight: 3 }),
        listWorkerInstances: async () => [],
        getMaxWorkers: async () => 2,
        getMaxRenderInstances: async () => 2,
        launchWorker: async () => {
          launched += 1;
          return { instanceId: "i-1" };
        },
      },
      60_000,
    );
    assert.equal(res.action, "noop");
    assert.equal(launched, 0);
  });

  it("validates instance type against ALLOWED_INSTANCE_TYPES and emits WorkersLaunched", async () => {
    assert.equal(validateInstanceType("c7g.2xlarge"), "c7g.2xlarge");
    assert.equal(validateInstanceType("m5.24xlarge"), undefined);

    let launchedType: string | undefined;
    let emitted = 0;
    const res = await runFleetScaler(
      {
        getQueueCounts: async () => ({ visible: 1, inFlight: 0 }),
        listWorkerInstances: async () => [],
        getMaxWorkers: async () => 2,
        getMaxRenderInstances: async () => 2,
        getRecentLaunches: async () => 0,
        getInstanceType: async () => "c7g.2xlarge",
        launchWorker: async (input) => {
          launchedType = input.instanceType;
          return { instanceId: "i-2" };
        },
        emitLaunched: async () => {
          emitted += 1;
        },
      },
      120_000,
    );
    assert.equal(res.launched, 1);
    assert.equal(launchedType, "c7g.2xlarge");
    assert.equal(emitted, 1);
  });

  it("opens launch circuit breaker at MAX_LAUNCHES_PER_15_MIN", async () => {
    let launched = 0;
    const res = await runFleetScaler(
      {
        getQueueCounts: async () => ({ visible: 2, inFlight: 0 }),
        listWorkerInstances: async () => [],
        getMaxWorkers: async () => 2,
        getMaxRenderInstances: async () => 2,
        getRecentLaunches: async () => MAX_LAUNCHES_PER_15_MIN,
        launchWorker: async () => {
          launched += 1;
          return { instanceId: "i-3" };
        },
      },
      180_000,
    );
    assert.equal(res.action, "noop");
    assert.equal(launched, 0);
  });
});
