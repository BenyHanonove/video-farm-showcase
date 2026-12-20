// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS SDK client types
import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { S3Client } from "@aws-sdk/client-s3";
import type { SSMClient } from "@aws-sdk/client-ssm";

// Shared layer contracts and error helpers
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";

// Runtime read client interface
import type { DynamoReadClient } from "@vf/runtime";

// Application commands, jobs, and queries under test
import { approvePitchCommand } from "@vf/pitches/application/commands/pitch/pitch.approve";
import { batchPitchesCommand } from "@vf/pitches/application/commands/pitches/pitches.batch";
import { generatePitchesCommand } from "@vf/pitches/application/commands/pitches/pitches.generate";
import { rejectPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.reject";
import { runGeneratePitchesJob } from "@vf/pitches/application/jobs/generatePitches.job";
import { getPitchQuery } from "@vf/pitches/application/queries/pitch/pitch.get";
import { listPitchesQuery } from "@vf/pitches/application/queries/pitches/pitches.list";

// Infrastructure CQRS read repo and AI ops under test
import { listPitches } from "@vf/pitches/infrastructure/pitch/read.repository";
import { resolveModelUpstream } from "@vf/pitches/infrastructure/ai/ai.ops";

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
        if (op === "channelRead.get") return ok({ id: "c1", status: "active" }) as never;
        if (op === "pitchRepo.createPlaceholders") return ok(["p1", "p2"]) as never;
        if (op === "jobs.dispatch") return ok({ dispatched: true }) as never;
        return err("Validation", `unexpected ${op}`);
      },
    };
    const allowed = await generatePitchesCommand(activeInvoker, { channelId: "c1", count: 2 }, ctx);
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

    const batch = await batchPitchesCommand(invoker, { approve: ["p1"], reject: ["p2"] }, ctx);
    assert.equal(batch.ok, true);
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
      assert.equal(okRes.data.length, 1);
      assert.equal("owner" in okRes.data[0]!, false);
      assert.equal("statusCreatedAt" in okRes.data[0]!, false);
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

  it("resolveModelUpstream rejects a stored mock setting on live with Policy", async () => {
    const fakeDoc = {
      async send() {
        return { Item: { channelId: VALID_CHANNEL_ID, step: "pitch", provider: "mock", model: "mock", params: {} } };
      },
    } as object as DynamoDBDocumentClient;
    const fakeSsm = {} as SSMClient;
    const res = await resolveModelUpstream(fakeDoc, fakeSsm, "ModelSetting", "live", VALID_CHANNEL_ID, "pitch");
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Policy");
  });
});
