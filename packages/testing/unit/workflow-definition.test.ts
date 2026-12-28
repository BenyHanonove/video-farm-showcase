// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts and helpers
import { ConfigError, err, ok, type Invoker, type RequestContext } from "@vf/shared";
import type { JsonObject } from "@vf/shared/json/index";

// Workflow builder and application step under test
import {
  WORKFLOW_TIMEOUT_SECONDS,
  CLIP_POLL_SECONDS,
  LAMBDA_RETRY,
  buildStateMachineDefinition,
  type MapStateDefinition,
  type StateDefinition,
  type TaskStateDefinition,
} from "@vf/production/infra/workflow.infrastructure";
import { sanitizeFailureMessage, stepMarkFailed } from "@vf/production/application/steps/markFailed.step";
import { retryVideoCommand } from "@vf/production/application/commands/video/video.retry";
import { buildEnqueueRender } from "@vf/production/infrastructure/build/build.ops";

const MACHINE_ARN = "arn:aws:lambda:eu-west-1:123456789012:function:vf-dev-production-rendermachine";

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

import { DEFAULT_ACTIVE_MS } from "@vf/production/infrastructure/jobs/reconciler.job";

describe("buildStateMachineDefinition", () => {
  const def = buildStateMachineDefinition({
    apiArn: "arn:aws:lambda:eu-west-1:123456789012:function:vf-dev-production-api",
    renderMachineArn: MACHINE_ARN,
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
    assert.equal(def.TimeoutSeconds, 10 * 60 * 60);
  });

  it("no state retries States.TaskFailed or States.ALL", () => {
    for (const [name, state] of taskStates(def.States)) {
      // StartMachine alone retries everything: a still-stopping machine needs another try
      if (name === "StartMachine") continue;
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
    assert.equal(findTarget("assets"), "ListScenes");
    assert.equal(findTarget("finalize"), "Finalize");
    assert.equal(findTarget("manifest"), "BuildManifest");
    assert.equal(findTarget("render"), "PrepareRender");
  });

  it("StartMachine calls the render machine lambda between PrepareRender and Render", () => {
    const start = def.States.StartMachine as TaskStateDefinition;
    assert.ok(start && start.Type === "Task", "StartMachine must be a Task state");
    assert.equal(start.Resource, MACHINE_ARN);
    assert.deepEqual(start.Parameters, { source: "workflow" });
    assert.equal(start.TimeoutSeconds, 90);
    assert.equal(start.ResultPath, null);
    assert.equal(start.Next, "Render");
    assert.equal(start.Catch?.[0]?.Next, "FailedStartMachine");
  });

  it("StartMachine fails at once on ConfigError and retries anything else", () => {
    const retry = (def.States.StartMachine as TaskStateDefinition).Retry;
    assert.deepEqual(retry[0]?.ErrorEquals, ["ConfigError"]);
    assert.equal(retry[0]?.MaxAttempts, 0);
    assert.deepEqual(retry[1], LAMBDA_RETRY);
    assert.deepEqual(retry.at(-1), {
      ErrorEquals: ["States.ALL"],
      IntervalSeconds: 60,
      MaxAttempts: 5,
      BackoffRate: 2,
      JitterStrategy: "FULL",
    });
    // The name Step Functions matches is the thrown error's name
    assert.equal(new ConfigError("x").name, "ConfigError");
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
    assert.equal(prepare.Next, "StartMachine");

    const render = def.States.Render as TaskStateDefinition & { HeartbeatSeconds?: number };
    assert.ok(render && render.Type === "Task", "Render must be a Task state");
    assert.equal(render.Resource, "arn:aws:states:::sqs:sendMessage.waitForTaskToken");
    assert.equal(render.TimeoutSeconds, 14400);
    assert.equal(render.HeartbeatSeconds, undefined);
    assert.equal(render.Next, "MarkReady");
    assert.equal(
      render.Parameters.QueueUrl,
      "https://sqs.eu-west-1.amazonaws.com/123456789012/vf-dev-render",
    );
    const body = render.Parameters.MessageBody as JsonObject;
    assert.ok(body, "Render MessageBody must be defined");
    assert.equal(body["taskToken.$"], "$$.Task.Token");
    assert.equal(body["jobId.$"], "$.render.jobId");
    assert.equal(body["videoId.$"], "$.videoId");
    assert.equal(body["manifestKey.$"], "$.render.manifestKey");
    assert.ok(
      render.Catch?.some((c) => c.ErrorEquals.includes("States.ALL") && c.Next === "FailedRender"),
      "Render must catch States.ALL to FailedRender",
    );
  });
});

describe("per-step failure handling (H5 T8)", () => {
  const def = buildStateMachineDefinition({
    apiArn: "arn:aws:lambda:eu-west-1:123456789012:function:vf-dev-production-api",
    renderMachineArn: MACHINE_ARN,
    renderQueueUrl: "https://sqs.eu-west-1.amazonaws.com/123456789012/vf-dev-render",
    stage: "dev",
  });
  const expected: Record<string, string> = {
    LoadContext: "loadContext",
    Research: "research",
    Script: "script",
    PlanScenes: "planScenes",
    ListScenes: "assets",
    AssetsMap: "assets",
    Finalize: "finalize",
    BuildManifest: "manifest",
    PrepareRender: "render",
    StartMachine: "render",
    Render: "render",
    MarkReady: "markReady",
  };

  it("every task Catch goes to a Failed<Step> Pass state carrying the step name", () => {
    for (const [name, step] of Object.entries(expected)) {
      const task = def.States[name] as TaskStateDefinition;
      const next = task.Catch?.[0]?.Next ?? "";
      assert.match(next, /^Failed/, name);
      const pass = def.States[next];
      assert.equal(pass?.Type, "Pass", next);
      if (pass?.Type === "Pass") {
        assert.equal(pass.Result, step);
        assert.equal(pass.ResultPath, "$.failedStep");
        assert.equal(pass.Next, "MarkFailed");
      }
    }
  });

  it("MarkFailed reads the step from failedStep and the whole error, then ends in a Fail state", () => {
    const markFailed = def.States.MarkFailed as TaskStateDefinition;
    const payload = markFailed.Parameters.payload as JsonObject;
    assert.equal(payload["step.$"], "$.failedStep");
    assert.equal(payload["message.$"], "States.JsonToString($.error)");
    assert.equal(payload["attempt.$"], "$.attempt");
    assert.equal(markFailed.Next, "BuildFailed");
    assert.equal(def.States.BuildFailed?.Type, "Fail");
  });

  it("the definition never reads $.error.Cause directly", () => {
    assert.equal(JSON.stringify(def).includes("$.error.Cause"), false);
  });
});

describe("asset Map state (H5 T9)", () => {
  const def = buildStateMachineDefinition({
    apiArn: "arn:aws:lambda:eu-west-1:123456789012:function:vf-dev-production-api",
    renderMachineArn: MACHINE_ARN,
    renderQueueUrl: "https://sqs.eu-west-1.amazonaws.com/123456789012/vf-dev-render",
    stage: "dev",
  });
  const map = def.States.AssetsMap as MapStateDefinition;

  it("fans out per scene with bounded concurrency and no result payload", () => {
    assert.equal(map.Type, "Map");
    assert.equal(map.MaxConcurrencyPath, "$.assets.concurrency");
    assert.equal(map.ItemsPath, "$.assets.scenes");
    assert.equal(map.ItemProcessor.StartAt, "SceneAssets");
    assert.equal(map.ItemSelector["no.$"], "$$.Map.Item.Value.no");
    assert.equal(map.ResultPath, null);
    assert.equal(map.Catch[0]?.Next, "FailedAssets");
    assert.equal(map.Next, "Finalize");
  });

  it("the old single Assets task is gone and the definition stays small", () => {
    assert.equal(def.States.Assets, undefined);
    assert.ok(JSON.stringify(def).length < 20_000);
    const list = def.States.ListScenes as TaskStateDefinition;
    assert.equal(list.ResultPath, "$.assets");
    assert.deepEqual(list.ResultSelector, { "scenes.$": "$.data.scenes", "concurrency.$": "$.data.concurrency" });
  });

  it("waits outside Lambda and runs the scene again while its clip is pending", () => {
    const { SceneAssets, ClipPending, WaitForClip, SceneDone } = map.ItemProcessor.States;
    assert.equal(SceneAssets?.Type === "Task" && SceneAssets.Next, "ClipPending");
    assert.equal(SceneAssets?.Type === "Task" && SceneAssets.ResultPath, "$.clip");
    assert.deepEqual(ClipPending, {
      Type: "Choice",
      Choices: [{ Variable: "$.clip.pending", BooleanEquals: true, Next: "WaitForClip" }],
      Default: "SceneDone",
    });
    assert.deepEqual(WaitForClip, { Type: "Wait", Seconds: 30, Next: "SceneAssets" });
    assert.equal(SceneDone?.Type, "Succeed");
  });
});

describe("Drive archive after MarkReady", () => {
  const def = buildStateMachineDefinition({
    apiArn: "arn:aws:lambda:eu-west-1:123456789012:function:vf-dev-production-api",
    renderMachineArn: MACHINE_ARN,
    renderQueueUrl: "https://sqs.eu-west-1.amazonaws.com/123456789012/vf-dev-render",
    stage: "dev",
  });

  it("runs after MarkReady with the build input and repeats while pending", () => {
    const markReady = def.States.MarkReady as TaskStateDefinition;
    assert.equal(markReady.Next, "Archive");
    assert.equal(markReady.End, undefined);
    assert.equal(markReady.ResultPath, null);

    const archive = def.States.Archive as TaskStateDefinition;
    assert.equal(archive.Parameters.op, "production.step.archive");
    assert.deepEqual(archive.ResultSelector, { "pending.$": "$.data.pending", "round.$": "$.data.round" });
    assert.equal(archive.ResultPath, "$.archive");
    assert.equal(archive.Next, "ArchiveMore");
    assert.deepEqual(def.States.ArchiveMore, {
      Type: "Choice",
      Choices: [{ Variable: "$.archive.pending", BooleanEquals: true, Next: "Archive" }],
      Default: "ArchiveDone",
    });
  });

  it("a thrown Archive ends the execution successfully and never reaches MarkFailed", () => {
    const archive = def.States.Archive as TaskStateDefinition;
    assert.equal(archive.Catch?.length, 1);
    assert.deepEqual(archive.Catch?.[0]?.ErrorEquals, ["States.ALL"]);
    assert.equal(archive.Catch?.[0]?.Next, "ArchiveDone");
    assert.deepEqual(def.States.ArchiveDone, { Type: "Succeed" });
    assert.equal(def.States.FailedArchive, undefined);
  });
});

describe("stop for script approval", () => {
  const TOPIC = "arn:aws:sns:eu-west-1:123456789012:vf-dev-alerts";
  const def = buildStateMachineDefinition({
    apiArn: "arn:aws:lambda:eu-west-1:123456789012:function:vf-dev-production-api",
    renderMachineArn: MACHINE_ARN,
    renderQueueUrl: "https://sqs.eu-west-1.amazonaws.com/123456789012/vf-dev-render",
    alertsTopicArn: TOPIC,
    stage: "dev",
  });

  it("AwaitScript sets the status, sends the email and ends the execution successfully", () => {
    const wait = def.States.AwaitScript as TaskStateDefinition;
    assert.equal(wait.Parameters.op, "production.step.awaitScript");
    assert.equal(wait.ResultPath, null);
    assert.equal(wait.Next, "NotifyScript");
    const notify = def.States.NotifyScript as TaskStateDefinition;
    assert.equal(notify.Resource, "arn:aws:states:::sns:publish");
    assert.equal(notify.Parameters.TopicArn, TOPIC);
    assert.equal(notify.Next, "ScriptWaiting");
    assert.deepEqual(def.States.ScriptWaiting, { Type: "Succeed" });
  });

  it("a failed email never fails the build, and a failed stop is retried from the scene plan", () => {
    const notify = def.States.NotifyScript as TaskStateDefinition;
    assert.deepEqual(notify.Catch, [{ ErrorEquals: ["States.ALL"], ResultPath: null, Next: "ScriptWaiting" }]);
    const failed = def.States[(def.States.AwaitScript as TaskStateDefinition).Catch![0]!.Next];
    assert.equal(failed?.Type === "Pass" && failed.Result, "planScenes");
  });
});

describe("sanitizeFailureMessage (H5 T8)", () => {
  it("handles Error-only, Cause JSON, Cause text and plain text", () => {
    assert.equal(sanitizeFailureMessage(JSON.stringify({ Error: "States.Timeout" })), "States.Timeout");
    assert.equal(sanitizeFailureMessage(JSON.stringify({ Error: "E", Cause: JSON.stringify({ errorMessage: "boom" }) })), "boom");
    assert.equal(sanitizeFailureMessage(JSON.stringify({ Error: "E", Cause: "plain cause" })), "plain cause");
    assert.equal(sanitizeFailureMessage("not json at all"), "not json at all");
    assert.equal(sanitizeFailureMessage(undefined), "Build workflow failed");
  });
});

describe("resume from the nearest present artifacts (H5 T8)", () => {
  function invokerFor(present: Record<string, boolean>, failureStep?: string) {
    const started: JsonObject[] = [];
    const invoker: Invoker = {
      async call(_t, op, payload) {
        if (op === "build.loadContext") return ok({ status: "active", bibleStatus: "approved" }) as never;
        if (op === "videoRepo.getById") return ok({ id: "V", channelId: "C", pitchId: "V", status: "failed", attempt: 1, ...(failureStep ? { failure: { step: failureStep, message: "m" } } : {}) }) as never;
        if (op === "build.checkArtifacts") return ok({ present: present[(payload as { step: string }).step] ?? false }) as never;
        if (op === "workflow.start") {
          started.push(payload as JsonObject);
          return ok({ executionArn: "arn" }) as never;
        }
        return ok({ ok: true }) as never;
      },
    };
    return { invoker, started };
  }

  it("resumes at the failed step when its artifacts are present", async () => {
    const { invoker, started } = invokerFor({ assets: true }, "assets");
    await retryVideoCommand(invoker, { id: "V" }, ctx);
    assert.equal(started[0]?.resumeFrom, "assets");
  });

  it("falls back to the nearest earlier step with artifacts", async () => {
    const { invoker, started } = invokerFor({ assets: false, planScenes: false, script: true }, "assets");
    await retryVideoCommand(invoker, { id: "V" }, ctx);
    assert.equal(started[0]?.resumeFrom, "script");
  });

  it("a finished render that failed its check is rendered again, not written again", async () => {
    const { invoker, started } = invokerFor({ render: true }, "markReady");
    await retryVideoCommand(invoker, { id: "V" }, ctx);
    assert.equal(started[0]?.resumeFrom, "render");
  });

  it("a failure before any artifact restarts from LoadContext", async () => {
    const { invoker, started } = invokerFor({}, "loadContext");
    await retryVideoCommand(invoker, { id: "V" }, ctx);
    assert.equal("resumeFrom" in (started[0] ?? {}), false);
  });
});

describe("stepMarkFailed", () => {
  it("stepMarkFailed truncates error cause to 1000 chars and never includes a stack trace", async () => {
    const recorded: Array<{ op: string; payload: JsonObject }> = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        recorded.push({ op, payload: payload as JsonObject });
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
    const detail = eventCall.payload.detail as JsonObject;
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
    const items: JsonObject[] = [];
    const fakeDoc = {
      send: async (cmd: { input?: { Item?: JsonObject } }) => {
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
    assert.equal(res.data.manifestKey, "work/ch-1/vid-1/manifest.json");
    assert.equal(items.length, 1);
    assert.equal(items[0]?.id, res.data.jobId);
    assert.equal(items[0]?.status, "queued");
    assert.equal(items[0]?.channelId, "ch-1");
    assert.equal(items[0]?.videoId, "vid-1");
    assert.equal(items[0]?.manifestKey, "work/ch-1/vid-1/manifest.json");
    assert.equal(items[0]?.outputKey, "videos/ch-1/vid-1/render/final.mp4");
  });
});

describe("workflow time budget", () => {
  it("leaves room for long clip videos, under the reconciler and the history limit", () => {
    assert.equal(WORKFLOW_TIMEOUT_SECONDS, 10 * 60 * 60);
    assert.ok(DEFAULT_ACTIVE_MS > WORKFLOW_TIMEOUT_SECONDS * 1000);
    // Two clip lanes, about 9 history events per poll
    assert.ok((WORKFLOW_TIMEOUT_SECONDS / CLIP_POLL_SECONDS) * 2 * 9 < 25_000);
  });
});
