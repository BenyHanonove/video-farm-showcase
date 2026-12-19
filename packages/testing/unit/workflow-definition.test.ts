// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts and helpers
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";

// Workflow builder and application step under test
import {
  WORKFLOW_TIMEOUT_SECONDS,
  buildStateMachineDefinition,
  type StateDefinition,
  type TaskStateDefinition,
} from "@vf/production/infra/workflow.infrastructure";
import { stepMarkFailed } from "@vf/production/application/use-cases";
import { buildEnqueueRender } from "@vf/production/infrastructure/build-ops";

const ctx: RequestContext = {
  requestId: "req-wf-1",
  ownerId: "owner-1",
  stage: "dev",
};

function taskStates(states: Record<string, StateDefinition>): Array<[string, TaskStateDefinition]> {
  return Object.entries(states).filter(
    (entry): entry is [string, TaskStateDefinition] => entry[1].Type === "Task",
  );
}

describe("buildStateMachineDefinition", () => {
  const def = buildStateMachineDefinition({
    apiArn: "arn:aws:lambda:eu-west-1:123456789012:function:vf-dev-production-api",
    renderQueueUrl: "https://sqs.eu-west-1.amazonaws.com/123456789012/vf-dev-render",
    stage: "dev",
  });

  it("every Task state has TimeoutSeconds", () => {
    const tasks = taskStates(def.States);
    assert.ok(tasks.length > 0, "expected at least one Task state");
    for (const [name, state] of tasks) {
      assert.equal(typeof state.TimeoutSeconds, "number", `${name} missing TimeoutSeconds`);
      assert.ok(state.TimeoutSeconds > 0, `${name} TimeoutSeconds must be positive`);
    }
  });

  it("state machine has top-level TimeoutSeconds", () => {
    assert.equal(typeof def.TimeoutSeconds, "number");
    assert.equal(def.TimeoutSeconds, WORKFLOW_TIMEOUT_SECONDS);
    assert.equal(def.TimeoutSeconds, 6 * 60 * 60);
  });

  it("no state retries States.TaskFailed or States.ALL", () => {
    for (const [name, state] of taskStates(def.States)) {
      for (const rule of state.Retry ?? []) {
        assert.equal(
          rule.ErrorEquals.includes("States.TaskFailed"),
          false,
          `${name} must not retry States.TaskFailed`,
        );
        assert.equal(
          rule.ErrorEquals.includes("States.ALL"),
          false,
          `${name} must not retry States.ALL`,
        );
      }
    }
  });

  it("every retry has JitterStrategy FULL", () => {
    for (const [name, state] of taskStates(def.States)) {
      for (const rule of state.Retry ?? []) {
        assert.equal(rule.JitterStrategy, "FULL", `${name} retry missing JitterStrategy FULL`);
      }
    }
  });

  it("MarkFailed and MarkReady both have Retry, and MarkFailed has a Catch to a terminal Fail state", () => {
    const markReady = def.States.MarkReady;
    const markFailed = def.States.MarkFailed;
    assert.ok(markReady && markReady.Type === "Task", "MarkReady must be a Task state");
    assert.ok(markFailed && markFailed.Type === "Task", "MarkFailed must be a Task state");
    assert.ok(Array.isArray(markReady.Retry) && markReady.Retry.length > 0, "MarkReady must have Retry");
    assert.ok(Array.isArray(markFailed.Retry) && markFailed.Retry.length > 0, "MarkFailed must have Retry");

    assert.ok(Array.isArray(markFailed.Catch) && markFailed.Catch.length > 0, "MarkFailed must have Catch");
    const targetName = markFailed.Catch[0]!.Next;
    const targetState = def.States[targetName];
    assert.ok(targetState, `MarkFailed Catch target "${targetName}" must exist`);
    assert.equal(targetState.Type, "Fail", "MarkFailed Catch target must be a terminal Fail state");
  });

  it("workflow definition ResumeRouter routes resumeFrom=assets to the assets state", () => {
    assert.equal(def.StartAt, "ResumeRouter");
    const router = def.States.ResumeRouter as {
      Type: string;
      Choices: Array<{
        Variable?: string;
        StringEquals?: string;
        And?: Array<{ Variable: string; IsPresent?: boolean; StringEquals?: string }>;
        Next: string;
      }>;
      Default: string;
    };
    assert.ok(router, "ResumeRouter state must exist");
    assert.equal(router.Type, "Choice");
    assert.equal(router.Default, "LoadContext");

    const findTarget = (value: string) => {
      const rule = router.Choices.find(
        (c) =>
          (c.Variable === "$.resumeFrom" && c.StringEquals === value) ||
          c.And?.some((cond) => cond.Variable === "$.resumeFrom" && cond.StringEquals === value),
      );
      return rule?.Next;
    };

    assert.equal(findTarget("research"), "Research");
    assert.equal(findTarget("script"), "Script");
    assert.equal(findTarget("planScenes"), "PlanScenes");
    assert.equal(findTarget("assets"), "Assets");
    assert.equal(findTarget("finalize"), "Finalize");
    assert.equal(findTarget("manifest"), "BuildManifest");
    assert.equal(findTarget("render"), "PrepareRender");
  });

  it("Render state uses waitForTaskToken with TimeoutSeconds and HeartbeatSeconds and Catch to MarkFailed", () => {
    assert.equal(def.States.RenderStub, undefined, "RenderStub must be replaced");

    const buildManifest = def.States.BuildManifest as TaskStateDefinition;
    assert.equal(buildManifest.Next, "PrepareRender");

    const prepare = def.States.PrepareRender as TaskStateDefinition;
    assert.ok(prepare && prepare.Type === "Task", "PrepareRender must be a Task state");
    assert.equal(prepare.Parameters.op, "production.step.enqueueRender");
    assert.deepEqual(prepare.ResultSelector, {
      "jobId.$": "$.data.jobId",
      "manifestKey.$": "$.data.manifestKey",
    });
    assert.equal(prepare.ResultPath, "$.render");
    assert.equal(prepare.Next, "Render");

    const render = def.States.Render as TaskStateDefinition & { HeartbeatSeconds?: number };
    assert.ok(render && render.Type === "Task", "Render must be a Task state");
    assert.equal(render.Resource, "arn:aws:states:::sqs:sendMessage.waitForTaskToken");
    assert.equal(render.TimeoutSeconds, 7200);
    assert.equal(render.HeartbeatSeconds, 300);
    assert.equal(render.Next, "MarkReady");
    assert.equal(
      render.Parameters.QueueUrl,
      "https://sqs.eu-west-1.amazonaws.com/123456789012/vf-dev-render",
    );
    const body = render.Parameters.MessageBody as Record<string, unknown>;
    assert.ok(body, "Render MessageBody must be defined");
    assert.equal(body["taskToken.$"], "$$.Task.Token");
    assert.equal(body["jobId.$"], "$.render.jobId");
    assert.equal(body["videoId.$"], "$.videoId");
    assert.equal(body["manifestKey.$"], "$.render.manifestKey");
    assert.ok(
      render.Catch?.some((c) => c.ErrorEquals.includes("States.ALL") && c.Next === "MarkFailed"),
      "Render must catch States.ALL to MarkFailed",
    );
  });
});

describe("stepMarkFailed", () => {
  it("stepMarkFailed truncates error cause to 1000 chars and never includes a stack trace", async () => {
    const recorded: Array<{ op: string; payload: Record<string, unknown> }> = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        recorded.push({ op, payload: payload as Record<string, unknown> });
        return ok({ ok: true }) as never;
      },
    };

    const longMessage = "x".repeat(1500);
    const causeJson = JSON.stringify({
      errorType: "Error",
      errorMessage: longMessage,
      trace: [
        "Error: something failed",
        "    at handler (/var/task/index.js:42:13)",
        "    at processTicksAndRejections (node:internal/process/task_queues:95:5)",
      ],
    });

    const res = await stepMarkFailed(
      invoker,
      {
        channelId: "ch-1",
        videoId: "vid-1",
        pitchId: "pit-1",
        step: "script",
        message: causeJson,
      },
      ctx,
    );

    assert.equal(res.ok, true);
    const markCall = recorded.find((c) => c.op === "videoRepo.markFailed");
    assert.ok(markCall, "expected videoRepo.markFailed call");
    const msg = String(markCall.payload.message);
    assert.equal(msg.length, 1000);
    assert.equal(msg, "x".repeat(1000));
    assert.equal(msg.includes("trace"), false);
    assert.equal(msg.includes("/var/task/index.js"), false);

    const eventCall = recorded.find((c) => c.op === "events.publish");
    assert.ok(eventCall, "expected events.publish call");
    const detail = eventCall.payload.detail as Record<string, unknown>;
    assert.equal(String(detail.message).length, 1000);
    assert.equal(String(detail.message).includes("/var/task/index.js"), false);

    // Also verify non-JSON raw stack trace string is stripped
    recorded.length = 0;
    await stepMarkFailed(
      invoker,
      {
        channelId: "ch-1",
        videoId: "vid-1",
        pitchId: "pit-1",
        step: "assets",
        message: "Error: boom\n    at generate (/var/task/assets.js:10:5)\n    at main (/var/task/main.js:3:1)",
      },
      ctx,
    );
    const rawMark = recorded.find((c) => c.op === "videoRepo.markFailed");
    assert.ok(rawMark);
    assert.equal(rawMark.payload.message, "Error: boom");
  });

  it("stepMarkFailed propagates a failed LayerResponse from videoRepo.markFailed", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "videoRepo.markFailed") {
          return err("Upstream", "DynamoDB write failed");
        }
        return ok({ ok: true }) as never;
      },
    };

    const res = await stepMarkFailed(
      invoker,
      {
        channelId: "ch-1",
        videoId: "vid-1",
        pitchId: "pit-1",
        step: "build",
        message: "Original failure",
      },
      ctx,
    );

    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Upstream");
      assert.equal(res.error.message, "DynamoDB write failed");
    }
    assert.deepEqual(calls, ["videoRepo.markFailed"]);
  });
});

describe("buildEnqueueRender", () => {
  it("writes a queued RenderJob row without sending to SQS and returns jobId and manifestKey", async () => {
    const items: Array<Record<string, unknown>> = [];
    const fakeDoc = {
      send: async (cmd: { input?: { Item?: Record<string, unknown> } }) => {
        if (cmd.input?.Item) items.push(cmd.input.Item);
        return {};
      },
    };
    const res = await buildEnqueueRender(
      { doc: fakeDoc as never, renderJobTable: "VF-Dev-RenderJob" },
      { channelId: "ch-1", videoId: "vid-1" },
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.ok(res.data.jobId.length > 0);
    assert.equal(res.data.manifestKey, "videos/ch-1/vid-1/manifest.json");
    assert.equal(items.length, 1);
    assert.equal(items[0]?.id, res.data.jobId);
    assert.equal(items[0]?.status, "queued");
    assert.equal(items[0]?.channelId, "ch-1");
    assert.equal(items[0]?.videoId, "vid-1");
    assert.equal(items[0]?.manifestKey, "videos/ch-1/vid-1/manifest.json");
    assert.equal(items[0]?.outputKey, "videos/ch-1/vid-1/render/final.mp4");
  });
});
