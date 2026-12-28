// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared helpers and layer contracts
import { err, ok, type Invoker, type JsonObject, type JsonValue, type RequestContext } from "@vf/shared";

// Production application use cases and infrastructure under test
import { retryVideoCommand } from "@vf/production/application/commands/video/video.retry";
import { startBuildCommand } from "@vf/production/application/commands/build/build.start";
import { startWorkflow, type BuildDeps } from "@vf/production/infrastructure/build/build.ops";
import { reconcileStrandedVideos } from "@vf/production/infrastructure/jobs/reconciler.job";
import { createQueuedVideo } from "@vf/production/infrastructure/video/write.repository";

const ctx: RequestContext = {
  requestId: "req-r7",
  ownerId: "owner-1",
  stage: "dev",
};

const STATE_MACHINE_ARN = "arn:aws:states:eu-west-1:123456789012:stateMachine:vf-dev-build-video";

function makeFakeBuildDeps(sendFn: (cmd: object) => Promise<object>): BuildDeps {
  return {
    doc: {} as BuildDeps["doc"],
    s3: {} as BuildDeps["s3"],
    ssm: {} as BuildDeps["ssm"],
    sfn: { send: sendFn } as object as BuildDeps["sfn"],
    events: {} as BuildDeps["events"],
    stage: "dev",
    ownerId: "owner-1",
    userTables: { settings: "settings", catalog: "catalog" },
    promptTable: "prompts",
    resolveKey: async () => undefined,
    videoTable: "VF-Dev-Video",
    channelTable: "VF-Dev-Channel",
    modelTable: "VF-Dev-Model",
    pitchTable: "VF-Dev-Pitch",
    assetsBucket: "vf-dev-assets",
    busName: "vf-dev-bus",
    stateMachineArn: STATE_MACHINE_ARN,
  };
}

describe("R7 deterministic start, rollback, and reconciler", () => {
  it("startBuild marks video failed and returns the error when workflow.start fails", async () => {
    const records = new Map<string, { status: string; failure?: string }>();
    const calls: Array<{ op: string; payload: JsonValue | object | undefined }> = [];
    let shouldFailStart = true;

    const invoker: Invoker = {
      async call(_target, op, payload) {
        calls.push({ op, payload });
        const p = payload as Record<string, string>;
        if (op === "pitchRead.verifyApproved") return ok({ approved: true }) as never;
        if (op === "videoRepo.createQueued") {
          const pitchId = p.pitchId ?? "";
          const existing = records.get(pitchId);
          if (existing && existing.status !== "failed") {
            return ok({ created: false }) as never;
          }
          records.set(pitchId, { status: "queued" });
          return ok({ created: true }) as never;
        }
        if (op === "workflow.start") {
          if (shouldFailStart) {
            return err("Upstream", "SFN unavailable");
          }
          return ok({ executionArn: `${STATE_MACHINE_ARN.replace(":stateMachine:", ":execution:")}:${p.videoId}-1` }) as never;
        }
        if (op === "videoRepo.markQueuedFailed") {
          const id = p.id ?? "";
          const existing = records.get(id);
          if (existing?.status === "queued") {
            records.set(id, { status: "failed", failure: p.reason });
          }
          return ok({ failed: true }) as never;
        }
        if (op === "videoRepo.setExecutionArn") {
          return ok({ ok: true }) as never;
        }
        return err("Validation", `unexpected ${op}`);
      },
    };

    const first = await startBuildCommand(invoker, { channelId: "c1", pitchId: "p1" }, ctx);
    assert.equal(first.ok, false);
    if (!first.ok) {
      assert.equal(first.error.type, "Upstream");
      assert.equal(first.error.message, "SFN unavailable");
    }
    assert.equal(records.get("p1")?.status, "failed");
    assert.equal(records.get("p1")?.failure, "SFN unavailable");

    const rollbackCall = calls.find((c) => c.op === "videoRepo.markQueuedFailed");
    assert.ok(rollbackCall, "expected videoRepo.markQueuedFailed to be called");
    assert.deepEqual(rollbackCall.payload, {
      channelId: "c1",
      id: "p1",
      reason: "SFN unavailable",
    });

    // Second startBuild call for the same pitch succeeds in creating a new queue entry
    shouldFailStart = false;
    const second = await startBuildCommand(invoker, { channelId: "c1", pitchId: "p1" }, ctx);
    assert.equal(second.ok, true);
    if (second.ok) {
      assert.equal(second.data.started, true);
      assert.equal(second.data.videoId, "p1");
    }
  });

  it("startBuild twice concurrently starts one execution (ExecutionAlreadyExists => started:true, same ARN)", async () => {
    const seenNames = new Set<string>();
    const expectedArn = `${STATE_MACHINE_ARN.replace(":stateMachine:", ":execution:")}:p-conc-1`;
    let startCount = 0;

    const deps = makeFakeBuildDeps(async (cmd) => {
      const input = (cmd as { input: { name?: string } }).input;
      assert.equal(input.name, "p-conc-1");
      if (seenNames.has(input.name!)) {
        const e = new Error("Execution Already Exists");
        e.name = "ExecutionAlreadyExists";
        throw e;
      }
      seenNames.add(input.name!);
      startCount += 1;
      return { executionArn: expectedArn };
    });

    const recordedArns: string[] = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "pitchRead.verifyApproved") return ok({ approved: true }) as never;
        if (op === "videoRepo.createQueued") return ok({ created: true }) as never;
        if (op === "workflow.start") {
          const p = payload as { videoId: string; attempt?: number } & JsonObject;
          return startWorkflow(deps, p, p.attempt ?? 1) as never;
        }
        if (op === "videoRepo.setExecutionArn") {
          recordedArns.push((payload as { executionArn: string }).executionArn);
          return ok({ ok: true }) as never;
        }
        return err("Validation", `unexpected ${op}`);
      },
    };

    const [r1, r2] = await Promise.all([
      startBuildCommand(invoker, { channelId: "c1", pitchId: "p-conc" }, ctx),
      startBuildCommand(invoker, { channelId: "c1", pitchId: "p-conc" }, ctx),
    ]);

    assert.equal(startCount, 1);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    if (r1.ok) assert.equal(r1.data.started, true);
    if (r2.ok) assert.equal(r2.data.started, true);
    assert.deepEqual(recordedArns, [expectedArn, expectedArn]);
  });

  it("retryVideo uses attempt+1 in the execution name", async () => {
    let capturedName: string | undefined;
    let capturedRetryPayload: JsonValue | object | undefined;
    const deps = makeFakeBuildDeps(async (cmd) => {
      capturedName = (cmd as { input: { name?: string } }).input.name;
      return { executionArn: `${STATE_MACHINE_ARN.replace(":stateMachine:", ":execution:")}:${capturedName}` };
    });

    const invoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "build.loadContext") return ok({ status: "active", bibleStatus: "approved" }) as never;
        if (op === "videoRepo.getById") {
          return ok({
            id: "vid-42",
            channelId: "c1",
            pitchId: "vid-42",
            status: "failed",
            attempt: 2,
            failure: { step: "script", message: "boom" },
          }) as never;
        }
        if (op === "workflow.start") {
          const p = payload as { videoId: string; attempt?: number } & JsonObject;
          return startWorkflow(deps, p, p.attempt ?? 1) as never;
        }
        if (op === "videoRepo.setPreparingForRetry") {
          capturedRetryPayload = payload;
          return ok({ ok: true }) as never;
        }
        return err("Validation", `unexpected ${op}`);
      },
    };

    const res = await retryVideoCommand(invoker, { id: "vid-42" }, ctx);
    assert.equal(res.ok, true);
    assert.equal(capturedName, "vid-42-3");
    assert.equal((capturedRetryPayload as { attempt?: number })?.attempt, 3);
  });

  it("reconcileStrandedVideos fails queued videos older than threshold with no executionArn and leaves fresh ones", async () => {
    const nowMs = 1_000_000_000;
    const tenMinMs = 10 * 60 * 1000;
    const failedCalls: Array<{ channelId: string; id: string; reason: string }> = [];

    const result = await reconcileStrandedVideos(
      {
        async listAbandonedThumbnails() { return []; },
        async expireThumbnail() { return true; },
        async listQueuedWithoutExecution() {
          return [
            { channelId: "c1", id: "old-stranded", status: "queued", createdAt: nowMs - tenMinMs - 1000 },
            { channelId: "c1", id: "fresh-queued", status: "queued", createdAt: nowMs - 60_000 },
            {
              channelId: "c1",
              id: "old-with-arn",
              status: "queued",
              executionArn: "arn:aws:states:exec-1",
              createdAt: nowMs - tenMinMs - 5000,
            },
            { channelId: "c1", id: "already-preparing", status: "preparing", createdAt: nowMs - tenMinMs - 5000 },
          ];
        },
        async markQueuedFailed(input) {
          failedCalls.push(input);
        },
        async listActive() {
          return [];
        },
        async describeExecution() {
          return "RUNNING";
        },
        async markFailed() {
          return true;
        },
      },
      nowMs,
      tenMinMs,
    );

    assert.deepEqual(result.failed, ["old-stranded"]);
    assert.equal(failedCalls.length, 1);
    const firstFailed = failedCalls[0]!;
    assert.equal(firstFailed.channelId, "c1");
    assert.equal(firstFailed.id, "old-stranded");
    assert.ok(firstFailed.reason.length > 0);
  });

  it("re-calling startBuild on a failed video with an existing executionArn increments attempt instead of reusing the failed execution", async () => {
    const existingArn = `${STATE_MACHINE_ARN.replace(":stateMachine:", ":execution:")}:p-restart-1`;
    const newArn = `${STATE_MACHINE_ARN.replace(":stateMachine:", ":execution:")}:p-restart-2`;
    const seenNames = new Set<string>(["p-restart-1"]);
    const capturedNames: string[] = [];
    let recordedArn: string | undefined;

    const deps = makeFakeBuildDeps(async (cmd) => {
      const name = (cmd as { input: { name?: string } }).input.name!;
      capturedNames.push(name);
      if (seenNames.has(name)) {
        const e = new Error("Execution Already Exists");
        e.name = "ExecutionAlreadyExists";
        throw e;
      }
      seenNames.add(name);
      return { executionArn: `${STATE_MACHINE_ARN.replace(":stateMachine:", ":execution:")}:${name}` };
    });

    const invoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "pitchRead.verifyApproved") return ok({ approved: true }) as never;
        if (op === "videoRepo.createQueued") {
          // Simulates createQueuedVideo reading the failed record (attempt: 1, executionArn: existingArn)
          // and returning attempt: 2
          return ok({ created: true, attempt: 2 }) as never;
        }
        if (op === "workflow.start") {
          const p = payload as { videoId: string; attempt?: number } & JsonObject;
          return startWorkflow(deps, p, p.attempt ?? 1) as never;
        }
        if (op === "videoRepo.setExecutionArn") {
          recordedArn = (payload as { executionArn: string }).executionArn;
          return ok({ ok: true }) as never;
        }
        return err("Validation", `unexpected ${op}`);
      },
    };

    const res = await startBuildCommand(invoker, { channelId: "c1", pitchId: "p-restart" }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(capturedNames, ["p-restart-2"]);
    assert.equal(recordedArn, newArn);
    assert.notEqual(recordedArn, existingArn);
  });

  it("createQueuedVideo preserves and increments attempt when restarting a failed video with an executionArn", async () => {
    const existingItem = {
      owner: "owner-1",
      channelId: "c1",
      id: "p-restart",
      pitchId: "p-restart",
      status: "failed",
      attempt: 1,
      executionArn: `${STATE_MACHINE_ARN.replace(":stateMachine:", ":execution:")}:p-restart-1`,
      createdAt: 1000,
      timestamp: 1000,
      lastEditor: "workflow",
    };
    const commands: Array<{ name: string; input: JsonObject }> = [];
    const doc = {
      async send(cmd: { constructor: { name: string }; input: JsonObject }) {
        commands.push({ name: cmd.constructor.name, input: cmd.input });
        if (cmd.constructor.name === "PutCommand") {
          const e = new Error("Conditional check failed");
          e.name = "ConditionalCheckFailedException";
          throw e;
        }
        if (cmd.constructor.name === "GetCommand") {
          return { Item: existingItem };
        }
        if (cmd.constructor.name === "UpdateCommand") {
          return {};
        }
        throw new Error(`unexpected ${cmd.constructor.name}`);
      },
    } as object as BuildDeps["doc"];

    const res = await createQueuedVideo(doc, doc, "VF-Dev-Video", { channelId: "c1", pitchId: "p-restart" }, ctx);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.created, true);
      assert.equal(res.data.attempt, 2);
    }
    const updateCmd = commands.find((c) => c.name === "UpdateCommand");
    assert.ok(updateCmd, "expected UpdateCommand to restart failed record");
    assert.equal(
      (updateCmd.input.ExpressionAttributeValues as JsonObject)[":attempt"],
      2,
    );
    assert.match(String(updateCmd.input.UpdateExpression), /REMOVE executionArn, failure/);
  });
});

describe("pitch approval gate (H5 T11)", () => {
  it("does not create a video when the pitch is not approved", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_t, op) {
        calls.push(op);
        if (op === "pitchRead.verifyApproved") return err("Conflict", "Pitch is not approved");
        return ok({}) as never;
      },
    };
    const res = await startBuildCommand(invoker, { channelId: "c", pitchId: "p" }, ctx);
    assert.equal(res.ok, false);
    assert.deepEqual(calls, ["pitchRead.verifyApproved"]);
  });
});
