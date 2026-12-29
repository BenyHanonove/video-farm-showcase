// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS SDK client types
import type { S3Client } from "@aws-sdk/client-s3";

// Shared layer contracts and error helpers
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";

// Runtime read client interface
import type { DynamoReadClient } from "@vf/runtime";

// Application commands, jobs, and queries under test
import { approvePitchCommand } from "@vf/pitches/application/commands/pitch/pitch.approve";
import { createPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.create";
import { regenerateThumbnailPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.regenerateThumbnail";
import { commentPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.comment";
import { batchPitchesCommand } from "@vf/pitches/application/commands/pitches/pitches.batch";
import { generatePitchesCommand } from "@vf/pitches/application/commands/pitches/pitches.generate";
import { rejectPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.reject";
import { runGeneratePitchesJob } from "@vf/pitches/application/jobs/generatePitches.job";
import { runThumbnailPitchJob } from "@vf/pitches/application/jobs/pitch/pitch.thumbnail.job";
import { runRevisePitchJob } from "@vf/pitches/application/jobs/revisePitch.job";
import { getPitchQuery } from "@vf/pitches/application/queries/pitch/pitch.get";
import { listPitchesQuery } from "@vf/pitches/application/queries/pitches/pitches.list";

// Infrastructure CQRS read repo and AI ops under test
import { listPitches } from "@vf/pitches/infrastructure/pitch/read.repository";
import { aiGenerateConceptThumb } from "@vf/pitches/infrastructure/ai/ai.ops";

const VALID_PITCH_ID = "01J00000000000000000000001";
const VALID_CHANNEL_ID = "01J00000000000000000000002";

const ctx: RequestContext = {
  requestId: "req-1",
  ownerId: "owner-1",
  stage: "dev",
};

describe("pitches application commands and queries", () => {
  it("requires active channel before creating generating pitches and dispatching job", async () => {
    const calls: string[] = [];
    const inactiveInvoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "channelRead.get") return ok({ id: "c1", status: "draft" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const denied = await generatePitchesCommand(inactiveInvoker, { channelId: "c1", count: 2 }, ctx);
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.error.type, "Policy");

    const okCalls: string[] = [];
    const activeInvoker: Invoker = {
      async call(_target, op) {
        okCalls.push(op);
        if (op === "channelRead.get") return ok({ id: "c1", status: "active", bibleStatus: "approved" }) as never;
        if (op === "pitchRepo.list") return ok([]) as never;
        if (op === "pitchRepo.createPlaceholders") return ok(["p1", "p2"]) as never;
        if (op === "jobs.dispatch") return ok({ dispatched: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const allowed = await generatePitchesCommand(activeInvoker, { channelId: "c1", count: 2 }, ctx);
    assert.equal(allowed.ok, true);
    assert.deepEqual(okCalls, ["channelRead.get", "pitchRepo.list", "pitchRepo.createPlaceholders", "jobs.dispatch"]);
  });

  it("dedupes candidates, renders concept thumbs, and saves pending_review items in async job", async () => {
    const calls: string[] = [];
    const texts = { summary: "sum", productionPrompt: "prompt", thumbText: "LOST" };
    let saved: Partial<typeof texts> = {};
    const invoker: Invoker = {
      async call(_target, op, payload) {
        calls.push(op);
        if (op === "pitchRepo.saveGenerated") saved = payload as typeof texts;
        if (op === "channelRead.get") return ok({ id: "c1", status: "active", artStyleId: "s1", bible: { bannedTopics: [] } }) as never;
        if (op === "pitchRepo.listTopics") return ok([]) as never;
        if (op === "styleRead.get") return ok({ id: "s1", basePrompt: "oil" }) as never;
        if (op === "aiRead.resolveStep") return ok({ setting: { provider: "mock", model: "mock", params: {} } }) as never;
        if (op === "ai.generatePitches") return ok({ candidates: [{ title: "Why The Galileo Antenna Never Opened Fully", topic: "galileo antenna", brief: { hook: "h", story: "s", angle: "a", ending: "e" } }] }) as never;
        if (op === "pitch.dedupe") return ok([{ title: "Why The Galileo Antenna Never Opened Fully", topicKey: "galileo antenna", brief: { hook: "h", story: "s", angle: "a", ending: "e" }, ...texts }]) as never;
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
    assert.deepEqual([saved.summary, saved.productionPrompt, saved.thumbText], ["sum", "prompt", "LOST"]);
  });

  it("a retried generate job does not pay again for finished or failed pitches", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        return ok({ id: "p1", status: "failed" }) as never;
      },
    };
    const res = await runGeneratePitchesJob(invoker, { channelId: "c1", pitchIds: ["p1"], count: 1 }, ctx);
    assert.deepEqual(res, ok({ saved: 0 }));
    assert.deepEqual(calls, ["pitchRepo.getById"]);
  });

  it("routes list and get through read queries", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        return ok(op === "pitchRepo.list" ? [] : { id: "p1" }) as never;
      },
    };
    assert.equal((await listPitchesQuery(invoker, {}, ctx)).ok, true);
    assert.equal((await getPitchQuery(invoker, { id: "p1" }, ctx)).ok, true);
    assert.deepEqual(calls, ["pitchRepo.list", "pitchRepo.getById"]);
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

    const res = await approvePitchCommand(invoker, { id: "p1", timestamp: 100 }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, ["pitchRepo.approve", "events.publish"]);
  });

  it("handles concurrent or retried approve idempotently and surfaces publish failures", async () => {
    // Two sequential approves: second repo call returns Conflict, getById returns approved -> re-publishes and returns ok
    let approveCalls = 0;
    let publishCalls = 0;
    const retryInvoker: Invoker = {
      async call(_target, op) {
        if (op === "pitchRepo.approve") {
          approveCalls += 1;
          if (approveCalls === 1) return ok({ id: "p1", channelId: "c1", revision: 2, status: "approved" }) as never;
          return err("Conflict", "Pitch is no longer in the expected state");
        }
        if (op === "pitchRepo.getById") {
          return ok({ id: "p1", channelId: "c1", revision: 2, status: "approved" }) as never;
        }
        if (op === "events.publish") {
          publishCalls += 1;
          return ok({ published: true }) as never;
        }
        return err("Validation", `unexpected ${op}`);
      },
    };
    const first = await approvePitchCommand(retryInvoker, { id: "p1", timestamp: 100 }, ctx);
    const second = await approvePitchCommand(retryInvoker, { id: "p1", timestamp: 100 }, ctx);
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(publishCalls, 2);

    // Publish failure surfaces Upstream error so caller can retry
    const failPublishInvoker: Invoker = {
      async call(_target, op) {
        if (op === "pitchRepo.approve") return ok({ id: "p1", channelId: "c1", revision: 2, status: "approved" }) as never;
        if (op === "events.publish") return err("Upstream", "EventBridge failed");
        return err("Validation", `unexpected ${op}`);
      },
    };
    const failedPub = await approvePitchCommand(failPublishInvoker, { id: "p1", timestamp: 100 }, ctx);
    assert.equal(failedPub.ok, false);
    if (!failedPub.ok) assert.equal(failedPub.error.type, "Upstream");

    // Conflict where pitch is rejected stays Conflict and never publishes
    let publishedOnRejected = false;
    const rejectedInvoker: Invoker = {
      async call(_target, op) {
        if (op === "pitchRepo.approve") return err("Conflict", "Pitch is no longer in the expected state");
        if (op === "pitchRepo.getById") return ok({ id: "p1", channelId: "c1", revision: 2, status: "rejected" }) as never;
        if (op === "events.publish") {
          publishedOnRejected = true;
          return ok({ published: true }) as never;
        }
        return err("Validation", `unexpected ${op}`);
      },
    };
    const conflictRes = await approvePitchCommand(rejectedInvoker, { id: "p1", timestamp: 100 }, ctx);
    assert.equal(conflictRes.ok, false);
    if (!conflictRes.ok) assert.equal(conflictRes.error.type, "Conflict");
    assert.equal(publishedOnRejected, false);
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

    const rej = await rejectPitchCommand(invoker, { id: "p2", timestamp: 100, reason: "dup" }, ctx);
    assert.equal(rej.ok, true);

    const id1 = "01J00000000000000000000011";
    const id2 = "01J00000000000000000000012";
    const batch = await batchPitchesCommand(invoker, { approve: [id1], reject: [id2] }, ctx);
    assert.equal(batch.ok, true);
    if (batch.ok) {
      assert.deepEqual(batch.data, [
        { id: id1, action: "approve", ok: true, status: "approved" },
        { id: id2, action: "reject", ok: true, status: "rejected" },
      ]);
    }
  });

  it("batchPitchesCommand enforces max 20 items, ULID keys, no duplicates, order preservation, and 20 s deadline", async () => {
    let called = false;
    const guardInvoker: Invoker = {
      async call() {
        called = true;
        return ok({}) as never;
      },
    };

    const makeUlid = (n: number) => `01J0000000000000000000${String(n).padStart(4, "0")}`;

    // 21 ids rejected with no repo call
    const tooMany = await batchPitchesCommand(
      guardInvoker,
      { approve: Array.from({ length: 21 }, (_, i) => makeUlid(i + 1)) },
      ctx,
    );
    assert.equal(tooMany.ok, false);
    if (!tooMany.ok) assert.equal(tooMany.error.type, "Validation");

    // Non-array approve rejected
    const nonArray = await batchPitchesCommand(guardInvoker, { approve: "not-array" as never }, ctx);
    assert.equal(nonArray.ok, false);

    // Same id in both approve and reject rejected naming the id
    const dupId = makeUlid(1);
    const dup = await batchPitchesCommand(guardInvoker, { approve: [dupId], reject: [dupId] }, ctx);
    assert.equal(dup.ok, false);
    if (!dup.ok) {
      assert.equal(dup.error.type, "Validation");
      assert.ok(dup.error.message.includes(dupId));
    }

    // Prototype pollution key in comments rejected (not a ULID)
    const protoComments = JSON.parse('{"__proto__":"x"}') as Record<string, string>;
    const badProto = await batchPitchesCommand(guardInvoker, { comments: protoComments }, ctx);
    assert.equal(badProto.ok, false);
    if (!badProto.ok) assert.equal(badProto.error.type, "Validation");

    assert.equal(called, false);

    // Deadline test with injected clock: first item runs, second exceeds 20 s budget and is skipped
    let now = 1_000;
    const timedInvoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "pitchRepo.approve") {
          now += 21_000;
          return ok({ id: (payload as { id: string }).id, channelId: "c1", revision: 1, status: "approved" }) as never;
        }
        if (op === "events.publish") return ok({ published: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const a1 = makeUlid(10);
    const a2 = makeUlid(11);
    const timed = await batchPitchesCommand(timedInvoker, { approve: [a1, a2] }, ctx, () => now);
    assert.equal(timed.ok, true);
    if (timed.ok) {
      assert.deepEqual(timed.data, [
        { id: a1, action: "approve", ok: true, status: "approved" },
        { id: a2, action: "approve", ok: false, error: "skipped: time budget exceeded" },
      ]);
    }
  });

  it("validates byStatus GSI query items through DynamoReadModel in pitch-read-repo", async () => {
    const fakeS3 = {} as S3Client;
    const validClient: DynamoReadClient = {
      async send() {
        return {
          Items: [
            {
              owner: "owner-1",
              channelId: VALID_CHANNEL_ID,
              id: VALID_PITCH_ID,
              status: "pending_review",
              statusCreatedAt: "pending_review#1000",
              revision: 1,
              revisions: [],
              createdAt: 1000,
              timestamp: 1000,
              lastEditor: "workflow",
            },
          ],
        };
      },
    };
    const okRes = await listPitches(validClient, fakeS3, "pitches-table", "", { status: "pending_review" }, ctx);
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.data.items.length, 1);
      assert.equal("owner" in okRes.data.items[0]!, false);
      assert.equal("statusCreatedAt" in okRes.data.items[0]!, false);
    }

    const corruptClient: DynamoReadClient = {
      async send() {
        return {
          Items: [
            {
              owner: "owner-1",
              channelId: VALID_CHANNEL_ID,
              id: VALID_PITCH_ID,
              status: "invalid_status",
            },
          ],
        };
      },
    };
    const badRes = await listPitches(corruptClient, fakeS3, "pitches-table", "", { status: "pending_review" }, ctx);
    assert.equal(badRes.ok, false);
    if (!badRes.ok) {
      assert.equal(badRes.error.type, "Upstream");
    }
  });

  it("compensates placeholders and revising state when dispatch fails", async () => {
    const failedIds: string[] = [];
    const genInvoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "channelRead.get") return ok({ id: "c1", status: "active", bibleStatus: "approved" }) as never;
        if (op === "pitchRepo.list") return ok([]) as never;
        if (op === "pitchRepo.createPlaceholders") return ok(["p1", "p2"]) as never;
        if (op === "jobs.dispatch") return err("Upstream", "bus down");
        if (op === "pitchRepo.markFailed") {
          failedIds.push((payload as { id: string }).id);
          return ok({ failed: true }) as never;
        }
        return err("Validation", `unexpected ${op}`);
      },
    };
    const genRes = await generatePitchesCommand(genInvoker, { channelId: "c1", count: 2 }, ctx);
    assert.equal(genRes.ok, false);
    assert.deepEqual(failedIds, ["p1", "p2"]);

    const commentCalls: string[] = [];
    const commentInvoker: Invoker = {
      async call(_target, op) {
        commentCalls.push(op);
        if (op === "pitchRepo.getById") return ok({ id: "p1", channelId: "c1" }) as never;
        if (op === "channelRead.get") return ok({ id: "c1", status: "active", bibleStatus: "approved" }) as never;
        if (op === "pitchRepo.setRevising") return ok({ id: "p1", channelId: "c1", status: "revising" }) as never;
        if (op === "jobs.dispatch") return err("Upstream", "bus down");
        if (op === "pitchRepo.revertRevising") return ok({ id: "p1", channelId: "c1", status: "pending_review" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const commentRes = await commentPitchCommand(commentInvoker, { id: "p1", text: "tighter", timestamp: 100 }, ctx);
    assert.equal(commentRes.ok, false);
    assert.deepEqual(commentCalls, ["pitchRepo.getById", "channelRead.get", "pitchRepo.setRevising", "jobs.dispatch", "pitchRepo.revertRevising"]);
  });

  it("refuses a pitch revision on a paused or archived channel before anything is changed", async () => {
    for (const status of ["paused", "archived"]) {
      const ops: string[] = [];
      const invoker: Invoker = {
        async call(_target, op) {
          ops.push(op);
          if (op === "pitchRepo.getById") return ok({ id: "p1", channelId: "c1" }) as never;
          if (op === "channelRead.get") return ok({ id: "c1", status, bibleStatus: "approved" }) as never;
          return err("Validation", `unexpected ${op}`);
        },
      };
      const res = await commentPitchCommand(invoker, { id: "p1", text: "tighter", timestamp: 100 }, ctx);
      assert.equal(!res.ok && res.error.type, "Policy");
      assert.deepEqual(ops, ["pitchRepo.getById", "channelRead.get"]);
    }
  });

  it("runGeneratePitchesJob marks all remaining placeholders failed on ai failure and handles dedupe shortfall", async () => {
    const failedOnAi: string[] = [];
    const failInvoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "channelRead.get") return ok({ id: "c1", status: "active", bible: { bannedTopics: [] } }) as never;
        if (op === "pitchRepo.listTopics") return ok([]) as never;
        if (op === "styleRead.get") return ok({ id: "s1", basePrompt: "oil" }) as never;
        if (op === "aiRead.resolveStep") return ok({ setting: { provider: "mock", model: "mock", params: {} } }) as never;
        if (op === "ai.generatePitches") return err("Upstream", "LLM timeout");
        if (op === "pitchRepo.markFailed") {
          failedOnAi.push((payload as { id: string }).id);
          return ok({ failed: true }) as never;
        }
        return err("Validation", `unexpected ${op}`);
      },
    };
    const failRes = await runGeneratePitchesJob(failInvoker, { channelId: "c1", pitchIds: ["p1", "p2", "p3"], count: 3 }, ctx);
    assert.equal(failRes.ok, false);
    assert.deepEqual(failedOnAi, ["p1", "p2", "p3"]);

    const failedShortfall: string[] = [];
    const shortfallInvoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "channelRead.get") return ok({ id: "c1", status: "active", artStyleId: "s1", bible: { bannedTopics: [] } }) as never;
        if (op === "pitchRepo.listTopics") return ok([]) as never;
        if (op === "styleRead.get") return ok({ id: "s1", basePrompt: "oil" }) as never;
        if (op === "aiRead.resolveStep") return ok({ setting: { provider: "mock", model: "mock", params: {} } }) as never;
        if (op === "ai.generatePitches") return ok({ candidates: [{ title: "Only One Candidate Survived Long Enough", topic: "one", brief: { hook: "h", story: "s", angle: "a", ending: "e" } }] }) as never;
        if (op === "pitch.dedupe") return ok([{ title: "Only One Candidate Survived Long Enough", topicKey: "one", brief: { hook: "h", story: "s", angle: "a", ending: "e" } }]) as never;
        if (op === "ai.generateConceptThumb") return ok({ key: "pitches/c1/p1/concept-r1.png" }) as never;
        if (op === "pitchRepo.saveGenerated") return ok({ id: "p1", status: "pending_review" }) as never;
        if (op === "pitchRepo.markFailed") {
          failedShortfall.push((payload as { id: string }).id);
          return ok({ failed: true }) as never;
        }
        return err("Validation", `unexpected ${op}`);
      },
    };
    const okRes = await runGeneratePitchesJob(shortfallInvoker, { channelId: "c1", pitchIds: ["p1", "p2", "p3"], count: 3 }, ctx);
    assert.equal(okRes.ok, true);
    assert.deepEqual(failedShortfall, ["p2", "p3"]);

    // runRevisePitchJob reverts revising state on AI failure
    const revCalls: string[] = [];
    const revFailInvoker: Invoker = {
      async call(_target, op) {
        revCalls.push(op);
        if (op === "channelRead.get") return ok({ id: "c1", status: "active", bible: {} }) as never;
        if (op === "pitchRepo.getById") return ok({ id: "p1", channelId: "c1", status: "revising", timestamp: 5, revision: 1, title: "T", brief: { hook: "h", story: "s", angle: "a", ending: "e" } }) as never;
        if (op === "styleRead.get") return ok({ id: "s1", basePrompt: "oil" }) as never;
        if (op === "aiRead.resolveStep") return ok({ setting: { provider: "mock", model: "mock", params: {} } }) as never;
        if (op === "ai.revisePitch") return err("Upstream", "LLM failed");
        if (op === "pitchRepo.revertRevising") return ok({ id: "p1", status: "pending_review" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const revFail = await runRevisePitchJob(revFailInvoker, { id: "p1", channelId: "c1", text: "fix", timestamp: 5 }, ctx);
    assert.equal(revFail.ok, false);
    assert.ok(revCalls.includes("pitchRepo.revertRevising"));
  });

  it("runRevisePitchJob passes the channel bible to the revision", async () => {
    const bible = { titleRules: ["short"], hookPatterns: ["What happened to..."] };
    let sent: object | undefined;
    const invoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "pitchRepo.getById") return ok({ id: "p1", channelId: "c1", status: "revising", timestamp: 5, revision: 1, title: "T" }) as never;
        if (op === "styleRead.get") return ok({ id: "s1", basePrompt: "oil" }) as never;
        if (op === "aiRead.resolveStep") return ok({ setting: { provider: "mock", model: "mock", params: {} } }) as never;
        if (op === "channelRead.get") return ok({ id: "c1", status: "active", bible }) as never;
        if (op === "ai.revisePitch") {
          sent = (payload as { bible?: object }).bible;
          return err("Upstream", "stop here");
        }
        if (op === "pitchRepo.revertRevising") return ok({ id: "p1", status: "pending_review" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    await runRevisePitchJob(invoker, { id: "p1", channelId: "c1", text: "fix", timestamp: 5 }, ctx);
    assert.deepEqual(sent, bible);
  });

  it("rejects non-string or over-length text/hint/reason with Validation without throwing", async () => {
    let called = false;
    const invoker: Invoker = {
      async call() {
        called = true;
        return ok({}) as never;
      },
    };
    const badComment = await commentPitchCommand(
      invoker,
      { id: VALID_PITCH_ID, text: 5 as never, timestamp: 100 },
      ctx,
    );
    assert.equal(badComment.ok, false);
    if (!badComment.ok) assert.equal(badComment.error.type, "Validation");

    const longComment = await commentPitchCommand(
      invoker,
      { id: VALID_PITCH_ID, text: "a".repeat(2001), timestamp: 100 },
      ctx,
    );
    assert.equal(longComment.ok, false);
    if (!longComment.ok) assert.equal(longComment.error.type, "Validation");

    const badHint = await generatePitchesCommand(
      invoker,
      { channelId: VALID_CHANNEL_ID, count: 1, hint: "a".repeat(2001) },
      ctx,
    );
    assert.equal(badHint.ok, false);
    if (!badHint.ok) assert.equal(badHint.error.type, "Validation");

    const badReason = await rejectPitchCommand(
      invoker,
      { id: VALID_PITCH_ID, timestamp: 100, reason: 42 as never },
      ctx,
    );
    assert.equal(badReason.ok, false);
    if (!badReason.ok) assert.equal(badReason.error.type, "Validation");

    assert.equal(called, false);
  });

  it("enforces bible approval gate and in-flight pitch guard and skips already-saved pitches on replay", async () => {
    // Active channel with unapproved (ready) bible -> Policy
    const unapprovedInvoker: Invoker = {
      async call(_target, op) {
        if (op === "channelRead.get") return ok({ id: "c1", status: "active", bibleStatus: "ready" }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const unapproved = await generatePitchesCommand(unapprovedInvoker, { channelId: "c1", count: 1 }, ctx);
    assert.equal(unapproved.ok, false);
    if (!unapproved.ok) assert.equal(unapproved.error.type, "Policy");

    // In-flight generating placeholder exists -> Conflict
    const inFlightInvoker: Invoker = {
      async call(_target, op) {
        if (op === "channelRead.get") return ok({ id: "c1", status: "active", bibleStatus: "approved" }) as never;
        if (op === "pitchRepo.list") return ok([{ id: "p-old", status: "generating" }]) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const conflict = await generatePitchesCommand(inFlightInvoker, { channelId: "c1", count: 1 }, ctx);
    assert.equal(conflict.ok, false);
    if (!conflict.ok) assert.equal(conflict.error.type, "Conflict");

    // Replay of runGeneratePitchesJob: Conflict on saveGenerated is counted as saved and does not fail
    const replayInvoker: Invoker = {
      async call(_target, op) {
        if (op === "channelRead.get") return ok({ id: "c1", status: "active", bibleStatus: "approved", artStyleId: "s1", bible: { bannedTopics: [] } }) as never;
        if (op === "pitchRepo.listTopics") return ok([]) as never;
        if (op === "styleRead.get") return ok({ id: "s1", basePrompt: "oil" }) as never;
        if (op === "aiRead.resolveStep") return ok({ setting: { provider: "mock", model: "mock", params: {} } }) as never;
        if (op === "ai.generatePitches") return ok({ candidates: [{ title: "Why The Galileo Antenna Never Opened Fully", topic: "galileo", brief: { hook: "h", story: "s", angle: "a", ending: "e" } }] }) as never;
        if (op === "pitch.dedupe") return ok([{ title: "Why The Galileo Antenna Never Opened Fully", topicKey: "galileo", brief: { hook: "h", story: "s", angle: "a", ending: "e" } }]) as never;
        if (op === "ai.generateConceptThumb") return ok({ key: "pitches/c1/p1/concept-r1.png" }) as never;
        if (op === "pitchRepo.saveGenerated") return err("Conflict", "Pitch is no longer in the expected state");
        return err("Validation", `unexpected ${op}`);
      },
    };
    const replay = await runGeneratePitchesJob(replayInvoker, { channelId: "c1", pitchIds: ["p1"], count: 1 }, ctx);
    assert.equal(replay.ok, true);
    if (replay.ok) assert.equal(replay.data.saved, 1);

    // Replay of runRevisePitchJob when pitch is no longer revising returns ok without calling AI
    const revCalls: string[] = [];
    const revReplayInvoker: Invoker = {
      async call(_target, op) {
        revCalls.push(op);
        if (op === "pitchRepo.getById") return ok({ id: "p1", channelId: "c1", status: "pending_review", revision: 2 }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const revReplay = await runRevisePitchJob(revReplayInvoker, { id: "p1", channelId: "c1", text: "fix", timestamp: 5 }, ctx);
    assert.equal(revReplay.ok, true);
    assert.deepEqual(revCalls, ["pitchRepo.getById"]);
  });
});

describe("pitch thumbnail regeneration and owner pitches", () => {
  const model = { provider: "mock", model: "mock", params: {} };
  type Reply = ReturnType<typeof ok> | ReturnType<typeof err>;
  // Invoker answering from a map of ops, recording every call
  function world(replies: Record<string, Reply>) {
    const calls: Array<{ op: string; payload: object }> = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        calls.push({ op, payload: payload as object });
        return (replies[op] ?? err("Validation", `unexpected ${op}`)) as never;
      },
    };
    return { invoker, ops: () => calls.map((c) => c.op), payload: (op: string) => calls.find((c) => c.op === op)?.payload };
  }
  const active = ok({ id: "c1", status: "active", bibleStatus: "approved", bible: {}, artStyleId: "s1" });
  const style = ok({ id: "s1", name: "Oil", basePrompt: "oil", palette: [], aspectRatio: "16:9" });
  const pitch = ok({ id: "p1", channelId: "c1", status: "revising", timestamp: 5, revision: 1, title: "Title", thumbText: "11 DAYS" });
  const regenerate = (invoker: Invoker) => regenerateThumbnailPitchCommand(invoker, { id: "p1", note: "bluer", timestamp: 100 }, ctx);

  it("dispatches one thumbnail job and refuses a second one while it runs", async () => {
    const w = world({ "pitchRepo.getById": pitch, "channelRead.get": active, "pitchRepo.setRevising": pitch, "jobs.dispatch": ok({}) });
    assert.equal((await regenerate(w.invoker)).ok, true);
    assert.deepEqual((w.payload("jobs.dispatch") as { op: string; payload: object }).payload, { id: "p1", channelId: "c1", timestamp: 5, note: "bluer" });
    assert.deepEqual(w.payload("pitchRepo.setRevising"), { id: "p1", timestamp: 100 });

    const busy = world({ "pitchRepo.getById": pitch, "channelRead.get": active, "pitchRepo.setRevising": err("Conflict", "busy") });
    const second = await regenerate(busy.invoker);
    assert.equal(!second.ok && second.error.type, "Conflict");
    assert.ok(!busy.ops().includes("jobs.dispatch"));
  });

  it("refuses paid thumbnails on a paused or archived channel", async () => {
    for (const status of ["paused", "archived"]) {
      const w = world({ "pitchRepo.getById": pitch, "channelRead.get": ok({ id: "c1", status, bibleStatus: "approved" }) });
      const res = await regenerate(w.invoker);
      assert.equal(!res.ok && res.error.type, "Policy");
      assert.deepEqual(w.ops(), ["pitchRepo.getById", "channelRead.get"]);
    }
  });

  it("draws from a pitch without a brief, with its words, the note and no revision", async () => {
    const w = world({
      "pitchRepo.getById": pitch, "channelRead.get": active, "styleRead.get": style, "aiRead.resolveStep": ok({ setting: model }),
      "ai.generateConceptThumb": ok({ key: "new" }), "pitchRepo.saveThumbnail": pitch,
    });
    assert.equal((await runThumbnailPitchJob(w.invoker, { id: "p1", channelId: "c1", note: "bluer", timestamp: 5 }, ctx)).ok, true);
    assert.deepEqual(w.payload("ai.generateConceptThumb"), {
      channelId: "c1", pitchId: "p1", basePrompt: "oil", hook: "Title", words: "11 DAYS", note: "bluer", setting: model,
    });
    assert.deepEqual(w.payload("pitchRepo.saveThumbnail"), { channelId: "c1", id: "p1", conceptThumbKey: "new", timestamp: 5 });
  });

  it("every job draws in the style of the channel, read from styles", async () => {
    const candidate = { title: "T", topicKey: "t", brief: { hook: "h", story: "s", angle: "a", ending: "e" } };
    const replies = {
      "pitchRepo.getById": pitch, "channelRead.get": active, "styleRead.get": style, "aiRead.resolveStep": ok({ setting: model }),
      "pitchRepo.listTopics": ok([]), "ai.generatePitches": ok({ candidates: [] }), "pitch.dedupe": ok([candidate]),
      "ai.revisePitch": ok(candidate), "ai.generateConceptThumb": ok({ key: "k" }),
      "pitchRepo.saveGenerated": pitch, "pitchRepo.saveRevision": pitch, "pitchRepo.saveThumbnail": pitch,
    };
    const generating = ok({ id: "p1", status: "generating" });
    const jobs: Array<[object, (invoker: Invoker) => Promise<{ ok: boolean }>]> = [
      [{ "pitchRepo.getById": generating }, (invoker) => runGeneratePitchesJob(invoker, { channelId: "c1", pitchIds: ["p1"], count: 1 }, ctx)],
      [{}, (invoker) => runRevisePitchJob(invoker, { id: "p1", channelId: "c1", text: "fix", timestamp: 5 }, ctx)],
      [{}, (invoker) => runThumbnailPitchJob(invoker, { id: "p1", channelId: "c1", timestamp: 5 }, ctx)],
    ];
    for (const [over, run] of jobs) {
      const w = world({ ...replies, ...over });
      assert.equal((await run(w.invoker)).ok, true);
      assert.deepEqual(w.payload("styleRead.get"), { id: "s1" });
      assert.equal((w.payload("ai.generateConceptThumb") as { basePrompt?: string }).basePrompt, "oil");
    }
  });

  it("a style that cannot be read stops the job before anything is paid, and frees the pitch", async () => {
    const missing = err("NotFound", "Art style not found");
    const base = { "channelRead.get": active, "styleRead.get": missing, "aiRead.resolveStep": ok({ setting: model }), "pitchRepo.listTopics": ok([]), "pitchRepo.markFailed": ok({}), "pitchRepo.revertRevising": pitch };
    const generate = world({ ...base, "pitchRepo.getById": ok({ id: "p1", status: "generating" }) });
    assert.deepEqual(await runGeneratePitchesJob(generate.invoker, { channelId: "c1", pitchIds: ["p1"], count: 1 }, ctx), missing);
    assert.deepEqual(generate.payload("pitchRepo.markFailed"), { channelId: "c1", id: "p1", step: "styleRead.get", message: "Art style not found" });
    const revise = world({ ...base, "pitchRepo.getById": pitch });
    assert.deepEqual(await runRevisePitchJob(revise.invoker, { id: "p1", channelId: "c1", text: "fix", timestamp: 5 }, ctx), missing);
    const thumbnail = world({ ...base, "pitchRepo.getById": pitch });
    assert.deepEqual(await runThumbnailPitchJob(thumbnail.invoker, { id: "p1", channelId: "c1", timestamp: 5 }, ctx), missing);
    for (const w of [revise, thumbnail]) assert.equal(w.ops().at(-1), "pitchRepo.revertRevising");
    for (const w of [generate, revise, thumbnail]) assert.ok(!w.ops().some((op) => op.startsWith("ai.")));
  });

  it("the text jobs ask for the owner's prompt of their kind and pass it on", async () => {
    const asked = ok({ setting: model, instructions: "MINE" });
    const stop = err("Upstream", "stop here");
    const base = { "channelRead.get": active, "styleRead.get": style, "aiRead.resolveStep": asked, "pitchRepo.listTopics": ok([]), "ai.generatePitches": stop, "ai.revisePitch": stop, "pitchRepo.markFailed": ok({}), "pitchRepo.revertRevising": pitch };
    const generate = world({ ...base, "pitchRepo.getById": ok({ id: "p1", status: "generating" }) });
    await runGeneratePitchesJob(generate.invoker, { channelId: "c1", pitchIds: ["p1"], count: 1 }, ctx);
    assert.deepEqual(generate.payload("aiRead.resolveStep"), { channelId: "c1", step: "pitch", promptKey: "pitch" });
    const revise = world({ ...base, "pitchRepo.getById": pitch });
    await runRevisePitchJob(revise.invoker, { id: "p1", channelId: "c1", text: "fix", timestamp: 5 }, ctx);
    assert.deepEqual(revise.payload("aiRead.resolveStep"), { channelId: "c1", step: "revision", promptKey: "pitchRevision" });
    for (const [w, op] of [[generate, "ai.generatePitches"], [revise, "ai.revisePitch"]] as const) {
      const sent = w.payload(op) as { setting: object; instructions?: string };
      assert.deepEqual([sent.setting, sent.instructions], [model, "MINE"]);
    }
  });

  it("a failed thumbnail returns the pitch to review, and a replay pays nothing", async () => {
    const failing = world({
      "pitchRepo.getById": pitch, "channelRead.get": active, "styleRead.get": style, "aiRead.resolveStep": ok({ setting: model }),
      "ai.generateConceptThumb": err("Upstream", "down"), "pitchRepo.revertRevising": pitch,
    });
    assert.equal((await runThumbnailPitchJob(failing.invoker, { id: "p1", channelId: "c1", timestamp: 5 }, ctx)).ok, false);
    assert.equal(failing.ops().at(-1), "pitchRepo.revertRevising");
    assert.deepEqual(failing.payload("pitchRepo.revertRevising"), { id: "p1", channelId: "c1", timestamp: 5 });

    const replay = world({ "pitchRepo.getById": ok({ id: "p1", status: "pending_review" }) });
    assert.equal((await runThumbnailPitchJob(replay.invoker, { id: "p1", channelId: "c1", timestamp: 5 }, ctx)).ok, true);
    assert.deepEqual(replay.ops(), ["pitchRepo.getById"]);
  });

  it("a retried job of an older request leaves the newer one alone", async () => {
    const stale = { id: "p1", channelId: "c1", timestamp: 4 };
    for (const run of [
      (invoker: Invoker) => runThumbnailPitchJob(invoker, stale, ctx),
      (invoker: Invoker) => runRevisePitchJob(invoker, { ...stale, text: "fix" }, ctx),
    ]) {
      const w = world({ "pitchRepo.getById": pitch });
      assert.equal((await run(w.invoker)).ok, true);
      assert.deepEqual(w.ops(), ["pitchRepo.getById"]);
    }
  });

  it("a failed dispatch reverts only its own request", async () => {
    const w = world({ "pitchRepo.getById": pitch, "channelRead.get": active, "pitchRepo.setRevising": pitch, "jobs.dispatch": err("Upstream", "down"), "pitchRepo.revertRevising": pitch });
    assert.equal((await regenerate(w.invoker)).ok, false);
    assert.deepEqual(w.payload("pitchRepo.revertRevising"), { id: "p1", channelId: "c1", timestamp: 5 });
  });

  it("stores every regenerated picture under a new key", async () => {
    const keys: string[] = [];
    const s3 = { async send(cmd: { input: { Key: string } }) { keys.push(cmd.input.Key); } } as object as S3Client;
    for (let i = 0; i < 2; i += 1) {
      await aiGenerateConceptThumb(s3, "b", { channelId: "c1", pitchId: "p1", hook: "h", setting: { provider: "mock", model: "mock", params: {} } }, async () => assert.fail("asked for the key"));
    }
    assert.match(keys[0]!, /^pitches\/c1\/p1\/concept-[0-9A-Z]{26}\.png$/);
    assert.notEqual(keys[0], keys[1]);
  });

  it("a batch reports an approval refused for a missing thumbnail", async () => {
    const w = world({ "pitchRepo.approve": err("Policy", "Create a thumbnail before approving the pitch") });
    const res = await batchPitchesCommand(w.invoker, { approve: [VALID_PITCH_ID] }, ctx);
    assert.deepEqual(res, ok([{ id: VALID_PITCH_ID, action: "approve", ok: false, error: "Create a thumbnail before approving the pitch" }]));
    assert.ok(!w.ops().includes("events.publish"));
  });

  it("creates an owner pitch only on the owner's channel", async () => {
    const other = world({ "channelRead.get": err("NotFound", "no channel") });
    assert.equal((await createPitchCommand(other.invoker, { channelId: "c1", title: "Mine" }, ctx)).ok, false);
    const mine = world({ "channelRead.get": active, "pitchRepo.create": pitch });
    assert.equal((await createPitchCommand(mine.invoker, { channelId: "c1", title: "Mine" }, ctx)).ok, true);
  });

  it("the revision receives and returns the summary and production prompt", async () => {
    const text = { summary: "new summary", productionPrompt: "new prompt" };
    const w = world({
      "pitchRepo.getById": ok({ ...(pitch.ok ? pitch.data as object : {}), summary: "old summary", productionPrompt: "old prompt" }),
      "channelRead.get": active, "styleRead.get": style, "aiRead.resolveStep": ok({ setting: model }),
      "ai.revisePitch": ok({ title: "T", brief: { hook: "h", story: "s", angle: "a", ending: "e" }, ...text }),
      "ai.generateConceptThumb": ok({ key: "k" }), "pitchRepo.saveRevision": pitch,
    });
    await runRevisePitchJob(w.invoker, { id: "p1", channelId: "c1", text: "fix", timestamp: 5 }, ctx);
    const sent = w.payload("ai.revisePitch") as { summary?: string; productionPrompt?: string };
    assert.deepEqual([sent.summary, sent.productionPrompt], ["old summary", "old prompt"]);
    const saved = w.payload("pitchRepo.saveRevision") as { summary?: string; productionPrompt?: string; timestamp?: number };
    assert.equal(saved.timestamp, 5);
    assert.deepEqual([saved.summary, saved.productionPrompt], ["new summary", "new prompt"]);
  });
});
