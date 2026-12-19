// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts and error helpers
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";

// Application use cases under test
import {
  approvePitchUseCase,
  batchPitchesUseCase,
  generatePitchesUseCase,
  rejectPitchUseCase,
  runGeneratePitchesJob,
} from "@vf/pitches/application/use-cases";

const ctx: RequestContext = {
  requestId: "req-1",
  ownerId: "owner-1",
  stage: "dev",
};

describe("pitches application use cases", () => {
  it("requires active channel before creating generating pitches and dispatching job", async () => {
    const calls: string[] = [];
    const inactiveInvoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "channelRead.get") return ok({ id: "c1", status: "draft" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const denied = await generatePitchesUseCase(inactiveInvoker, { channelId: "c1", count: 2 }, ctx);
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.error.type, "Policy");

    const okCalls: string[] = [];
    const activeInvoker: Invoker = {
      async call(_target, op) {
        okCalls.push(op);
        if (op === "channelRead.get") return ok({ id: "c1", status: "active" }) as never;
        if (op === "pitchRepo.createPlaceholders") return ok(["p1", "p2"]) as never;
        if (op === "jobs.dispatch") return ok({ dispatched: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const allowed = await generatePitchesUseCase(activeInvoker, { channelId: "c1", count: 2 }, ctx);
    assert.equal(allowed.ok, true);
    assert.deepEqual(okCalls, ["channelRead.get", "pitchRepo.createPlaceholders", "jobs.dispatch"]);
  });

  it("dedupes candidates, renders concept thumbs, and saves pending_review items in async job", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "channelRead.get") return ok({ id: "c1", status: "active", bible: { bannedTopics: [], artStyle: { basePrompt: "oil" } } }) as never;
        if (op === "pitchRepo.listTopics") return ok([]) as never;
        if (op === "modelRead.resolveStep") return ok({ provider: "mock", model: "mock", params: {} }) as never;
        if (op === "ai.generatePitches") return ok({ candidates: [{ title: "Why The Galileo Antenna Never Opened Fully", topic: "galileo antenna", brief: { hook: "h", story: "s", angle: "a", ending: "e" } }] }) as never;
        if (op === "pitch.dedupe") return ok([{ title: "Why The Galileo Antenna Never Opened Fully", topicKey: "galileo antenna", brief: { hook: "h", story: "s", angle: "a", ending: "e" } }]) as never;
        if (op === "ai.generateConceptThumb") return ok({ key: "pitches/c1/p1/concept-r1.png" }) as never;
        if (op === "pitchRepo.saveGenerated") return ok({ id: "p1", status: "pending_review" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };

    const res = await runGeneratePitchesJob(invoker, { channelId: "c1", pitchIds: ["p1"], count: 1 }, ctx);
    assert.equal(res.ok, true);
    assert.ok(calls.includes("pitch.dedupe"));
    assert.ok(calls.includes("ai.generateConceptThumb"));
    assert.ok(calls.includes("pitchRepo.saveGenerated"));
  });

  it("approves pitch and publishes pitch.approved event", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "pitchRepo.approve") return ok({ id: "p1", channelId: "c1", revision: 2, status: "approved" }) as never;
        if (op === "events.publish") return ok({ published: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };

    const res = await approvePitchUseCase(invoker, { id: "p1", timestamp: 100 }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, ["pitchRepo.approve", "events.publish"]);
  });

  it("handles reject and batch decisions independently", async () => {
    const invoker: Invoker = {
      async call(_target, op, payload) {
        const p = payload as { id: string };
        if (op === "pitchRepo.reject") return ok({ id: p.id, status: "rejected" }) as never;
        if (op === "pitchRepo.approve") return ok({ id: p.id, channelId: "c1", revision: 1, status: "approved" }) as never;
        if (op === "events.publish") return ok({ published: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };

    const rej = await rejectPitchUseCase(invoker, { id: "p2", timestamp: 100, reason: "dup" }, ctx);
    assert.equal(rej.ok, true);

    const batch = await batchPitchesUseCase(invoker, { approve: ["p1"], reject: ["p2"] }, ctx);
    assert.equal(batch.ok, true);
  });
});
