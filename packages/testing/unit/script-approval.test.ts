// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared contracts and code under test
import { err, ok, type Invoker, type JsonObject, type RequestContext } from "@vf/shared";
import { stepAwaitScript } from "@vf/production/application/steps/awaitScript.step";
import { readScriptApproval } from "@vf/production/infrastructure/build/build.ops";
import { makeBuildWorld } from "@vf/testing/unit/support/buildWorld.helper";

const ctx: RequestContext = { requestId: "r", ownerId: "owner-1", stage: "dev" };

describe("script approval setting", () => {
  const read = (send: () => Promise<object>) => readScriptApproval({ ...makeBuildWorld().deps, ssm: { send } as never });

  it("only `on` asks for approval; a missing parameter means off", async () => {
    for (const [value, required] of [["on", true], [" on\n", true], ["off", false], ["yes", false]] as const) {
      assert.deepEqual(await read(async () => ({ Parameter: { Value: value } })), ok({ required }));
    }
    const missing = Object.assign(new Error("none"), { name: "ParameterNotFound" });
    assert.deepEqual(await read(async () => { throw missing; }), ok({ required: false }));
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
