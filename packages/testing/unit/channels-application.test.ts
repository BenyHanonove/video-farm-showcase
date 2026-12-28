// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts and error helpers
import { err, ok, type Invoker, type LayerTarget, type RequestContext } from "@vf/shared";

// Application CQRS handlers under test
import { approveBibleCommand } from "@vf/channels/application/commands/bible/bible.approve";
import { createChannelCommand } from "@vf/channels/application/commands/channel/channel.create";
import { editBibleCommand } from "@vf/channels/application/commands/bible/bible.edit";
import { generateBibleCommand } from "@vf/channels/application/commands/bible/bible.generate";
import { reviseBibleCommand } from "@vf/channels/application/commands/bible/bible.revise";
import { setModelCommand } from "@vf/channels/application/commands/model/model.set";
import { runGenerateBibleJob } from "@vf/channels/application/jobs/bible/bible.generate.job";
import { runReviseBibleJob } from "@vf/channels/application/jobs/bible/bible.revise.job";
import { listChannelsQuery } from "@vf/channels/application/queries/channel/channel.list";
import { getChannelModelsQuery } from "@vf/channels/application/queries/model/model.get";

const ctx: RequestContext = {
  requestId: "req-1",
  ownerId: "owner-1",
  stage: "dev",
};

const sampleChannel = {
  id: "01J00000000000000000000001",
  name: "Lost Probes",
  language: "en",
  nicheSeed: "space",
  status: "draft",
  bibleStatus: "ready",
  youtubeLinked: false,
  createdAt: 100,
  timestamp: 200,
};

describe("channels application CQRS commands & queries", () => {
  it("calls domain validate then infrastructure put on create", async () => {
    const calls: Array<{ target: LayerTarget; op: string }> = [];
    const fakeInvoker: Invoker = {
      async call(target, op) {
        calls.push({ target, op });
        if (op === "channel.validateCreate") {
          return ok({ name: "Lost Probes", nicheSeed: "space", language: "en", nameKey: "name#lost probes" }) as never;
        }
        return ok(sampleChannel) as never;
      },
    };

    const res = await createChannelCommand(fakeInvoker, { name: "Lost Probes", nicheSeed: "space" }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, [
      { target: "domain", op: "channel.validateCreate" },
      { target: "infrastructure", op: "channelRepo.put" },
    ]);
  });

  it("stops before infrastructure if domain validation fails", async () => {
    const calls: string[] = [];
    const fakeInvoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        return err("Validation", "name is required");
      },
    };

    const res = await createChannelCommand(fakeInvoker, { name: "", nicheSeed: "space" }, ctx);
    assert.equal(res.ok, false);
    assert.deepEqual(calls, ["channel.validateCreate"]);
  });

  it("marks channel generating and dispatches async bible job", async () => {
    const calls: string[] = [];
    const fakeInvoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "channelRepo.setBibleGenerating") return ok({ ...sampleChannel, bibleStatus: "generating" }) as never;
        if (op === "jobs.dispatch") return ok({ dispatched: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };

    const res = await generateBibleCommand(fakeInvoker, { id: sampleChannel.id, hint: "dramatic" }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, ["channelRepo.setBibleGenerating", "jobs.dispatch"]);
  });

  it("generates bible via ai.generateBible in async job and saves ready state", async () => {
    const calls: string[] = [];
    const fakeInvoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "channelRepo.get") return ok({ ...sampleChannel, bibleStatus: "generating" }) as never;
        if (op === "modelRepo.resolveStep") return ok({ provider: "mock", model: "mock", params: {}, source: "default" }) as never;
        if (op === "ai.generateBible") return ok({ bible: { tone: "calm" } }) as never;
        if (op === "channelRepo.saveBible") return ok({ ...sampleChannel, bibleStatus: "ready" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };

    const res = await runGenerateBibleJob(fakeInvoker, { id: sampleChannel.id }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, [
      "channelRepo.get",
      "modelRepo.resolveStep",
      "ai.generateBible",
      "channelRepo.saveBible",
    ]);
  });

  it("validates bible in domain before saving editBible", async () => {
    const calls: string[] = [];
    const fakeInvoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "channel.validateBible") return ok({ tone: "calm" }) as never;
        if (op === "channelRepo.saveBible") return ok(sampleChannel) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };

    const res = await editBibleCommand(fakeInvoker, { id: sampleChannel.id, bible: {}, timestamp: 200 }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, ["channel.validateBible", "channelRepo.saveBible"]);
  });

  it("approves bible and publishes channel.bible.approved event", async () => {
    const calls: string[] = [];
    const fakeInvoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "channelRepo.approveBible") return ok({ ...sampleChannel, status: "active", bibleStatus: "approved" }) as never;
        if (op === "events.publish") return ok({ published: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };

    const res = await approveBibleCommand(fakeInvoker, { id: sampleChannel.id, timestamp: 200 }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, ["channelRepo.approveBible", "events.publish"]);
  });

  it("validates model step and writes ModelSetting", async () => {
    const calls: string[] = [];
    const fakeInvoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "channelRepo.get") return ok(sampleChannel) as never;
        if (op === "channel.validateSetModel") return ok({ step: "bible", provider: "mock", model: "mock", params: {} }) as never;
        if (op === "modelRepo.isModelValid") return ok({ valid: true }) as never;
        if (op === "modelRepo.put") return ok({ channelId: sampleChannel.id, step: "bible", provider: "mock", model: "mock", params: {}, timestamp: 1 }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };

    const res = await setModelCommand(fakeInvoker, { channelId: sampleChannel.id, step: "bible", provider: "mock", model: "mock" }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, ["channelRepo.get", "channel.validateSetModel", "modelRepo.isModelValid", "modelRepo.put"]);
  });

  it("refuses setModel and getChannelModels with NotFound when caller does not own the channel", async () => {
    const setCalls: string[] = [];
    const notFoundInvoker: Invoker = {
      async call(_target, op) {
        setCalls.push(op);
        if (op === "channelRepo.get") return err("NotFound", "Channel not found");
        return err("Validation", `unexpected ${op}`);
      },
    };

    const setRes = await setModelCommand(notFoundInvoker, { channelId: sampleChannel.id, step: "bible", provider: "mock", model: "mock" }, ctx);
    assert.equal(setRes.ok, false);
    if (!setRes.ok) assert.equal(setRes.error.type, "NotFound");
    assert.deepEqual(setCalls, ["channelRepo.get"]);

    const getCalls: string[] = [];
    const getInvoker: Invoker = {
      async call(_target, op) {
        getCalls.push(op);
        if (op === "channelRepo.get") return err("NotFound", "Channel not found");
        return err("Validation", `unexpected ${op}`);
      },
    };
    const getRes = await getChannelModelsQuery(getInvoker, { channelId: sampleChannel.id }, ctx);
    assert.equal(getRes.ok, false);
    if (!getRes.ok) assert.equal(getRes.error.type, "NotFound");
    assert.deepEqual(getCalls, ["channelRepo.get"]);
  });

  it("delegates listChannelsQuery to infrastructure channelRepo.list", async () => {
    const calls: Array<{ target: LayerTarget; op: string }> = [];
    const fakeInvoker: Invoker = {
      async call(target, op) {
        calls.push({ target, op });
        return ok([]) as never;
      },
    };

    const res = await listChannelsQuery(fakeInvoker, {}, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, [{ target: "infrastructure", op: "channelRepo.list" }]);
  });

  it("compensates with markBibleFailed when dispatch fails in generateBible and reviseBible", async () => {
    const genCalls: string[] = [];
    const genInvoker: Invoker = {
      async call(_target, op) {
        genCalls.push(op);
        if (op === "channelRepo.setBibleGenerating") return ok({ ...sampleChannel, bibleStatus: "generating" }) as never;
        if (op === "jobs.dispatch") return err("Upstream", "EventBridge unavailable");
        if (op === "channelRepo.markBibleFailed") return ok({ ...sampleChannel, bibleStatus: "failed" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const genRes = await generateBibleCommand(genInvoker, { id: sampleChannel.id }, ctx);
    assert.equal(genRes.ok, false);
    assert.deepEqual(genCalls, ["channelRepo.setBibleGenerating", "jobs.dispatch", "channelRepo.markBibleFailed"]);

    const revCalls: string[] = [];
    const revInvoker: Invoker = {
      async call(_target, op) {
        revCalls.push(op);
        if (op === "channelRepo.setBibleGenerating") return ok({ ...sampleChannel, bibleStatus: "generating" }) as never;
        if (op === "jobs.dispatch") return err("Upstream", "EventBridge unavailable");
        if (op === "channelRepo.markBibleFailed") return ok({ ...sampleChannel, bibleStatus: "failed" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const revRes = await reviseBibleCommand(revInvoker, { id: sampleChannel.id, text: "tighter", timestamp: 200 }, ctx);
    assert.equal(revRes.ok, false);
    assert.deepEqual(revCalls, ["channelRepo.setBibleGenerating", "jobs.dispatch", "channelRepo.markBibleFailed"]);
  });

  it("marks bible failed when ai.generateBible or ai.reviseBible fails in async job", async () => {
    const genCalls: string[] = [];
    const genInvoker: Invoker = {
      async call(_target, op) {
        genCalls.push(op);
        if (op === "channelRepo.get") return ok({ ...sampleChannel, bibleStatus: "generating" }) as never;
        if (op === "modelRepo.resolveStep") return ok({ provider: "mock", model: "mock", params: {} }) as never;
        if (op === "ai.generateBible") return err("Upstream", "Model error");
        if (op === "channelRepo.markBibleFailed") return ok({ ...sampleChannel, bibleStatus: "failed" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const genRes = await runGenerateBibleJob(genInvoker, { id: sampleChannel.id }, ctx);
    assert.equal(genRes.ok, false);
    assert.equal(genCalls.filter((c) => c === "channelRepo.markBibleFailed").length, 1);

    const revCalls: string[] = [];
    const revInvoker: Invoker = {
      async call(_target, op) {
        revCalls.push(op);
        if (op === "channelRepo.get") return ok({ ...sampleChannel, bibleStatus: "generating", bible: { niche: "x" } }) as never;
        if (op === "modelRepo.resolveStep") return ok({ provider: "mock", model: "mock", params: {} }) as never;
        if (op === "ai.reviseBible") return err("Upstream", "Model error");
        if (op === "channelRepo.markBibleFailed") return ok({ ...sampleChannel, bibleStatus: "failed" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const revRes = await runReviseBibleJob(revInvoker, { id: sampleChannel.id, text: "sharper" }, ctx);
    assert.equal(revRes.ok, false);
    assert.equal(revCalls.filter((c) => c === "channelRepo.markBibleFailed").length, 1);
  });

  it("returns ok without calling AI when bible jobs are replayed after channel left generating state", async () => {
    const genCalls: string[] = [];
    const genInvoker: Invoker = {
      async call(_target, op) {
        genCalls.push(op);
        if (op === "channelRepo.get") return ok({ ...sampleChannel, bibleStatus: "ready" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const genRes = await runGenerateBibleJob(genInvoker, { id: sampleChannel.id }, ctx);
    assert.equal(genRes.ok, true);
    assert.deepEqual(genCalls, ["channelRepo.get"]);

    const revCalls: string[] = [];
    const revInvoker: Invoker = {
      async call(_target, op) {
        revCalls.push(op);
        if (op === "channelRepo.get") return ok({ ...sampleChannel, bibleStatus: "ready", bible: { niche: "x" } }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const revRes = await runReviseBibleJob(revInvoker, { id: sampleChannel.id, text: "tighter" }, ctx);
    assert.equal(revRes.ok, true);
    assert.deepEqual(revCalls, ["channelRepo.get"]);
  });

  it("passes mode: edit when editing bible and surfaces Conflict if generating", async () => {
    let seenMode: string | undefined;
    const invoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "channel.validateBible") return ok({ tone: "calm" }) as never;
        if (op === "channelRepo.saveBible") {
          seenMode = (payload as { mode?: string }).mode;
          return err("Conflict", "Cannot edit bible while generation is in progress");
        }
        return err("Validation", `unexpected ${op}`);
      },
    };
    const res = await editBibleCommand(invoker, { id: sampleChannel.id, bible: {}, timestamp: 200 }, ctx);
    assert.equal(seenMode, "edit");
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Conflict");
  });
});
