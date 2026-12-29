// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts and error helpers
import { err, ok, type Invoker, type LayerResponse, type LayerTarget, type JsonObject, type RequestContext } from "@vf/shared";

// Application CQRS handlers under test
import { approveBibleCommand } from "@vf/channels/application/commands/bible/bible.approve";
import { createChannelCommand } from "@vf/channels/application/commands/channel/channel.create";
import { editBibleCommand } from "@vf/channels/application/commands/bible/bible.edit";
import { generateBibleCommand } from "@vf/channels/application/commands/bible/bible.generate";
import { reviseBibleCommand } from "@vf/channels/application/commands/bible/bible.revise";
import { runGenerateBibleJob } from "@vf/channels/application/jobs/bible/bible.generate.job";
import { runReviseBibleJob } from "@vf/channels/application/jobs/bible/bible.revise.job";
import { updateChannelCommand } from "@vf/channels/application/commands/channel/channel.update";
import { listChannelsQuery } from "@vf/channels/application/queries/channel/channel.list";

const ctx: RequestContext = {
  requestId: "req-1",
  ownerId: "owner-1",
  stage: "dev",
};

const STYLE_ID = "01J00000000000000000000009";

const sampleChannel = {
  id: "01J00000000000000000000001",
  name: "Lost Probes",
  language: "en",
  nicheSeed: "space",
  status: "draft",
  bibleStatus: "ready",
  artStyleId: STYLE_ID,
  createdAt: 100,
  timestamp: 200,
};

describe("channels application CQRS commands & queries", () => {
  it("validates, checks the art style, then puts on create", async () => {
    const calls: Array<{ target: LayerTarget; op: string }> = [];
    const fakeInvoker: Invoker = {
      async call(target, op) {
        calls.push({ target, op });
        if (op === "channel.validateCreate") {
          return ok({ name: "Lost Probes", nicheSeed: "space", language: "en", artStyleId: STYLE_ID, nameKey: "name#lost probes" }) as never;
        }
        return ok(sampleChannel) as never;
      },
    };

    const res = await createChannelCommand(fakeInvoker, { name: "Lost Probes", nicheSeed: "space" }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, [
      { target: "domain", op: "channel.validateCreate" },
      { target: "infrastructure", op: "styleRead.get" },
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

  it("refuses an unknown art style on create and update, and writes nothing", async () => {
    // The styles service answers NotFound for a missing style and Upstream when it is down
    const world = (reply: LayerResponse<never>) => {
      const calls: string[] = [];
      const invoker: Invoker = {
        async call(_target, op) {
          calls.push(op);
          if (op === "channel.validateCreate") return ok({ artStyleId: STYLE_ID }) as never;
          if (op === "styleRead.get") return reply as never;
          return ok(sampleChannel) as never;
        },
      };
      return { calls, invoker };
    };
    const input = { name: "Lost Probes", nicheSeed: "space", artStyleId: STYLE_ID };
    const update = { id: sampleChannel.id, artStyleId: STYLE_ID, timestamp: 200 };
    const missing = err("NotFound", "Art style not found");
    const down = err("Upstream", "down");

    const create = world(missing);
    assert.deepEqual(await createChannelCommand(create.invoker, input, ctx), err("Validation", "Art style not found"));
    assert.deepEqual(create.calls, ["channel.validateCreate", "styleRead.get"]);

    const change = world(missing);
    assert.deepEqual(await updateChannelCommand(change.invoker, update, ctx), err("Validation", "Art style not found"));
    assert.deepEqual(change.calls, ["styleRead.get"]);

    const outage = world(down);
    assert.deepEqual(await createChannelCommand(outage.invoker, input, ctx), down);
    assert.equal(outage.calls.includes("channelRepo.put"), false);
  });

  it("does not ask for the style when an update leaves it alone", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        return ok(sampleChannel) as never;
      },
    };
    await updateChannelCommand(invoker, { id: sampleChannel.id, voiceId: "nova", timestamp: 200 }, ctx);
    assert.deepEqual(calls, ["channelRepo.update"]);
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
        if (op === "aiRead.resolveStep") return ok({ setting: { provider: "mock", model: "mock", params: {} } }) as never;
        if (op === "ai.generateBible") return ok({ bible: { tone: "calm" } }) as never;
        if (op === "channelRepo.saveBible") return ok({ ...sampleChannel, bibleStatus: "ready" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };

    const res = await runGenerateBibleJob(fakeInvoker, { id: sampleChannel.id }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, [
      "channelRepo.get",
      "aiRead.resolveStep",
      "ai.generateBible",
      "channelRepo.saveBible",
    ]);
  });

  it("sends the resolved model and the owner's instructions, never those of the job payload", async () => {
    const setting = { provider: "mock", model: "mock", params: {} };
    const run = async (job: typeof runGenerateBibleJob | typeof runReviseBibleJob) => {
      const seen: Record<string, JsonObject> = {};
      const invoker: Invoker = {
        async call(_target, op, payload) {
          seen[op] = payload as JsonObject;
          if (op === "channelRepo.get") return ok({ ...sampleChannel, bibleStatus: "generating", bible: { niche: "x" } }) as never;
          if (op === "aiRead.resolveStep") return ok({ setting, instructions: "MINE" }) as never;
          return ok({ bible: { niche: "y" } }) as never;
        },
      };
      const forged = { id: sampleChannel.id, text: "sharper", hint: "h", instructions: "FORGED" };
      assert.equal((await job(invoker, forged, ctx)).ok, true);
      return seen;
    };
    const generated = await run(runGenerateBibleJob);
    assert.deepEqual(generated["aiRead.resolveStep"], { channelId: sampleChannel.id, promptKey: "bible" });
    assert.deepEqual([generated["ai.generateBible"]?.setting, generated["ai.generateBible"]?.instructions], [setting, "MINE"]);
    const revised = await run(runReviseBibleJob);
    assert.deepEqual(revised["aiRead.resolveStep"], { channelId: sampleChannel.id, promptKey: "bibleRevision" });
    assert.deepEqual([revised["ai.reviseBible"]?.setting, revised["ai.reviseBible"]?.instructions], [setting, "MINE"]);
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
        if (op === "aiRead.resolveStep") return ok({ setting: { provider: "mock", model: "mock", params: {} } }) as never;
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
        if (op === "aiRead.resolveStep") return ok({ setting: { provider: "mock", model: "mock", params: {} } }) as never;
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
