// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared contracts and code under test
import { err, ok, type Invoker, type JsonObject, type RequestContext } from "@vf/shared";
import { stepAwaitScript } from "@vf/production/application/steps/awaitScript.step";
import { stepPlanScenes } from "@vf/production/application/steps/planScenes.step";
import { stepScript } from "@vf/production/application/steps/script.step";
import { retryVideoCommand } from "@vf/production/application/commands/video/video.retry";
import { approveScriptRevision } from "@vf/production/infrastructure/video/write.repository";
import { readScriptApproval } from "@vf/production/infrastructure/build/build.ops";
import { CHANNEL, makeBuildWorld, VIDEO } from "@vf/testing/unit/support/buildWorld.helper";

const ctx: RequestContext = { requestId: "r", ownerId: "owner-1", stage: "dev" };

describe("script approval setting", () => {
  const read = (send: () => Promise<object>, video: { approvedRevision?: number } = {}) => {
    const reviewComments = [{ at: 1, text: "a", scope: "rebuild" }, { at: 2, text: "b", scope: "metadata" }];
    const { deps } = makeBuildWorld({ reviewComments, video });
    return readScriptApproval({ ...deps, ssm: { send } as never }, { channelId: CHANNEL, videoId: VIDEO });
  };

  it("only `on` asks for approval; a missing parameter means off", async () => {
    for (const [value, required] of [["on", true], [" on\n", true], ["off", false], ["yes", false]] as const) {
      assert.deepEqual(await read(async () => ({ Parameter: { Value: value } })), ok({ required, approved: false, revision: 1 }));
    }
    const missing = Object.assign(new Error("none"), { name: "ParameterNotFound" });
    assert.deepEqual(await read(async () => { throw missing; }), ok({ required: false, approved: false, revision: 1 }));
  });

  it("an approval counts for its own script revision only", async () => {
    for (const [approvedRevision, approved] of [[1, true], [0, false]] as const) {
      const res = await read(async () => ({ Parameter: { Value: "on" } }), { approvedRevision });
      assert.equal(res.ok && res.data.approved, approved);
    }
  });

  it("any other read error is not taken as off", async () => {
    await assert.rejects(read(async () => { throw new Error("throttled"); }));
  });
});

describe("await script step", () => {
  const input = { channelId: "C", videoId: "V", pitchId: "V", attempt: 2 };

  it("moves its own attempt to awaiting_script_approval, also when Lambda runs it twice", async () => {
    const sent: JsonObject[] = [];
    const invoker: Invoker = {
      async call(_t, op, payload) {
        assert.equal(op, "videoRepo.updateStatus");
        sent.push(payload as JsonObject);
        return ok({ ok: true }) as never;
      },
    };
    assert.equal((await stepAwaitScript(invoker, input, ctx)).ok, true);
    assert.deepEqual(sent, [
      { channelId: "C", id: "V", status: "awaiting_script_approval", from: ["preparing", "awaiting_script_approval"], expectedAttempt: 2 },
    ]);
  });

  it("passes a conflict on", async () => {
    const invoker: Invoker = { async call() { return err("Conflict", "moved on"); } };
    assert.equal((await stepAwaitScript(invoker, input, ctx)).ok, false);
  });
});

describe("a retry never passes an unapproved script", () => {
  const retried = async (approval: { required: boolean; approved: boolean }, resumeFrom?: string) => {
    let started: JsonObject = {};
    const invoker: Invoker = {
      async call(_t, op, payload) {
        if (op === "videoRepo.getById") return ok({ id: "V", channelId: "C", pitchId: "V", status: "failed", attempt: 1, failure: { step: "reconciler", message: "m" } }) as never;
        if (op === "build.loadContext") return ok({ status: "active", bibleStatus: "approved" }) as never;
        if (op === "build.scriptApproval") return ok({ ...approval, revision: 0 }) as never;
        if (op === "build.checkArtifacts") return ok({ present: true }) as never;
        if (op === "workflow.start") started = payload as JsonObject;
        return ok({ ok: true }) as never;
      },
    };
    assert.equal((await retryVideoCommand(invoker, { id: "V", ...(resumeFrom ? { resumeFrom } : {}) }, ctx)).ok, true);
    return started.resumeFrom;
  };

  it("goes back to the scene plan, which stops again", async () => {
    for (const step of [undefined, "assets", "finalize", "render"]) assert.equal(await retried({ required: true, approved: false }, step), "planScenes");
    assert.equal(await retried({ required: true, approved: false }, "script"), "script");
  });

  it("resumes at the assets once approved, or when no approval is needed", async () => {
    assert.equal(await retried({ required: true, approved: true }), "assets");
    assert.equal(await retried({ required: false, approved: false }), "assets");
  });

  it("starts nothing when the approval cannot be read", async () => {
    const ops: string[] = [];
    const invoker: Invoker = {
      async call(_t, op) {
        ops.push(op);
        if (op === "videoRepo.getById") return ok({ id: "V", channelId: "C", status: "failed", failure: { step: "assets", message: "m" } }) as never;
        if (op === "build.loadContext") return ok({ status: "active", bibleStatus: "approved" }) as never;
        return err("Upstream", "down");
      },
    };
    assert.equal((await retryVideoCommand(invoker, { id: "V" }, ctx)).ok, false);
    assert.equal(ops.includes("workflow.start"), false);
  });
});

describe("workflow steps with owner scripts", () => {
  const input = { channelId: "C", videoId: "V", pitchId: "V", attempt: 2 };
  const plan = async (required: boolean, kept?: true) => {
    const calls: Array<{ op: string; payload: JsonObject }> = [];
    const invoker: Invoker = {
      async call(_t, op, payload) {
        calls.push({ op, payload: payload as JsonObject });
        if (op === "build.planScenesDraft") return ok({ pending: false, rawScenes: [], basePrompt: "", negativePrompt: "", kept }) as never;
        if (op === "build.scriptApproval") return ok({ required, approved: false, revision: 3 }) as never;
        return ok([]) as never;
      },
    };
    const res = await stepPlanScenes(invoker, input, ctx);
    assert.deepEqual(res, ok({ pending: false, stop: required }));
    return calls;
  };

  it("kept scenes are neither planned nor saved again", async () => {
    assert.deepEqual((await plan(true, true)).map((c) => c.op), ["build.planScenesDraft", "build.scriptApproval"]);
  });

  it("a build without approval records its revision as approved; a stopped one does not", async () => {
    const recorded = (await plan(false)).find((c) => c.op === "videoRepo.approveScriptRevision");
    assert.deepEqual(recorded?.payload, { channelId: "C", id: "V", revision: 3, expectedAttempt: 2 });
    assert.equal((await plan(true)).some((c) => c.op === "videoRepo.approveScriptRevision"), false);
  });

  it("the record is fenced by the attempt", async () => {
    let sent: { ConditionExpression?: string; ExpressionAttributeValues?: JsonObject } = {};
    const client = { async send(cmd: { input: typeof sent }) { sent = cmd.input; return {}; } };
    await approveScriptRevision(client as never, "T", { channelId: "C", id: "V", revision: 3, expectedAttempt: 2 });
    assert.match(sent.ConditionExpression ?? "", /attempt = :att/);
    assert.deepEqual(sent.ExpressionAttributeValues, { ":rev": 3, ":att": 2 });
  });

  it("an edited script is not judged again", async () => {
    const invoker: Invoker = {
      async call(_t, op) {
        if (op === "build.script") return ok({ pending: false, hook: "h", body: "b", bannedTopics: [], minWords: 0, maxWords: 0, edited: true }) as never;
        return ok({ valid: false, errors: ["too long"] }) as never;
      },
    };
    assert.deepEqual(await stepScript(invoker, input, ctx), ok({ pending: false }));
  });
});
