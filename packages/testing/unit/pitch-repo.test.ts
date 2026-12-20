// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS EventBridge client type
import type { EventBridgeClient } from "@aws-sdk/client-eventbridge";

// Shared request context
import type { RequestContext } from "@vf/shared";

// Runtime CQRS client types
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

// Pitch write repo and AI ops under test
import {
  approvePitch,
  saveGeneratedPitch,
  savePitchRevision,
  transitionPitch,
} from "@vf/pitches/infrastructure/pitch/write.repository";
import { publishPitchEvent } from "@vf/pitches/infrastructure/ai/ai.ops";

const VALID_CHANNEL_ID = "01J00000000000000000000002";
const VALID_PITCH_ID = "01J00000000000000000000001";

const ctx: RequestContext = {
  requestId: "req-1",
  ownerId: "owner-1",
  stage: "dev",
};

function samplePitchRecord(status: string) {
  return {
    owner: "owner-1",
    channelId: VALID_CHANNEL_ID,
    id: VALID_PITCH_ID,
    status,
    statusCreatedAt: `${status}#1000`,
    title: "The Last Signal From Mars Polar Lander",
    brief: { hook: "h", story: "s", angle: "a", ending: "e" },
    topicKey: "mars polar lander",
    revision: 1,
    revisions: [],
    createdAt: 1000,
    timestamp: 1000,
    lastEditor: "api" as const,
  };
}

describe("pitch write repository conditional transitions", () => {
  it("approvePitch sends ConditionExpression with #st IN and :f0 and ReturnValues ALL_NEW", async () => {
    const sent: Array<{ input?: Record<string, object | string | number | boolean> }> = [];
    const readClient: DynamoReadClient = {
      async send() {
        return { Items: [samplePitchRecord("pending_review")] };
      },
    };
    const writeClient: DynamoWriteClient = {
      async send(cmd) {
        sent.push(cmd as object as { input?: Record<string, object | string | number | boolean> });
        return { Attributes: samplePitchRecord("approved") };
      },
    };

    const res = await approvePitch(writeClient, readClient, "VF-Pitch", { id: VALID_PITCH_ID, timestamp: 1000 }, ctx);
    assert.equal(res.ok, true);
    assert.equal(sent.length, 1);
    const input = sent[0]!.input as {
      ConditionExpression?: string;
      ExpressionAttributeValues?: Record<string, string | number>;
      ReturnValues?: string;
    };
    assert.match(input.ConditionExpression ?? "", /#st IN/);
    assert.match(input.ConditionExpression ?? "", /:f0/);
    assert.match(input.ConditionExpression ?? "", /attribute_exists\(id\)/);
    assert.equal(input.ExpressionAttributeValues?.[":f0"], "pending_review");
    assert.equal(input.ExpressionAttributeValues?.[":ets"], 1000);
    assert.equal(input.ReturnValues, "ALL_NEW");
  });

  it("transitionPitch maps ConditionalCheckFailedException to Conflict", async () => {
    const writeClient: DynamoWriteClient = {
      async send() {
        throw { name: "ConditionalCheckFailedException" };
      },
    };
    const res = await transitionPitch(
      writeClient,
      "VF-Pitch",
      { channelId: VALID_CHANNEL_ID, id: VALID_PITCH_ID },
      { from: ["pending_review"], to: "approved", set: {} },
    );
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Conflict");
  });

  it("savePitchRevision returns Conflict when conditional check fails", async () => {
    const readClient: DynamoReadClient = {
      async send() {
        return { Item: samplePitchRecord("revising") };
      },
    };
    const writeClient: DynamoWriteClient = {
      async send() {
        const e = new Error("conditional failed");
        e.name = "ConditionalCheckFailedException";
        throw e;
      },
    };

    const res = await savePitchRevision(writeClient, readClient, "VF-Pitch", {
      channelId: VALID_CHANNEL_ID,
      id: VALID_PITCH_ID,
      revision: 2,
      title: "The Last Signal From Mars Polar Lander (Revised)",
      brief: { hook: "h", story: "s", angle: "a", ending: "e" },
      conceptThumbKey: "pitches/c/p/concept-r2.png",
      comment: "sharper",
    });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Conflict");
  });

  it("saveGeneratedPitch requires attribute_exists(id) and status generating", async () => {
    const sent: Array<{ input?: { ConditionExpression?: string; ExpressionAttributeValues?: Record<string, string> } }> = [];
    const writeClient: DynamoWriteClient = {
      async send(cmd) {
        sent.push(cmd as object as { input?: { ConditionExpression?: string; ExpressionAttributeValues?: Record<string, string> } });
        return { Attributes: samplePitchRecord("pending_review") };
      },
    };

    const res = await saveGeneratedPitch(writeClient, "VF-Pitch", {
      channelId: VALID_CHANNEL_ID,
      id: VALID_PITCH_ID,
      title: "The Last Signal From Mars Polar Lander",
      brief: { hook: "h", story: "s", angle: "a", ending: "e" },
      topicKey: "mars polar lander",
      conceptThumbKey: "pitches/c/p/concept-r1.png",
    });
    assert.equal(res.ok, true);
    assert.match(sent[0]!.input?.ConditionExpression ?? "", /attribute_exists\(id\)/);
    assert.equal(sent[0]!.input?.ExpressionAttributeValues?.[":f0"], "generating");
  });

  it("publishPitchEvent returns Upstream when FailedEntryCount > 0", async () => {
    const fakeEvents = {
      async send() {
        return { FailedEntryCount: 1, Entries: [{ ErrorCode: "InternalFailure" }] };
      },
    } as object as EventBridgeClient;

    const res = await publishPitchEvent(fakeEvents, "vf-dev-bus", "pitch.approved", { pitchId: VALID_PITCH_ID });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Upstream");
  });
});
