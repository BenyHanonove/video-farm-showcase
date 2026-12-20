// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS SDK client types
import type { EventBridgeClient } from "@aws-sdk/client-eventbridge";
import type { S3Client } from "@aws-sdk/client-s3";

// Shared request context
import type { RequestContext } from "@vf/shared";

// Runtime CQRS client types
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

// Pitch read/write repos and AI ops under test
import {
  findPitchById,
  listPitches,
  listTopicKeys,
} from "@vf/pitches/infrastructure/pitch/read.repository";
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

  it("saveGeneratedPitch requires attribute_exists(id), status generating, and sets statusCreatedAt using createdAt", async () => {
    const sent: Array<{ input?: { ConditionExpression?: string; ExpressionAttributeValues?: Record<string, string> } }> = [];
    const readClient: DynamoReadClient = {
      async send() {
        return { Item: { ...samplePitchRecord("generating"), createdAt: 1000 } };
      },
    };
    const writeClient: DynamoWriteClient = {
      async send(cmd) {
        sent.push(cmd as object as { input?: { ConditionExpression?: string; ExpressionAttributeValues?: Record<string, string> } });
        return { Attributes: samplePitchRecord("pending_review") };
      },
    };

    const res = await saveGeneratedPitch(
      writeClient,
      "VF-Pitch",
      {
        channelId: VALID_CHANNEL_ID,
        id: VALID_PITCH_ID,
        title: "The Last Signal From Mars Polar Lander",
        brief: { hook: "h", story: "s", angle: "a", ending: "e" },
        topicKey: "mars polar lander",
        conceptThumbKey: "pitches/c/p/concept-r1.png",
      },
      readClient,
    );
    assert.equal(res.ok, true);
    assert.match(sent[0]!.input?.ConditionExpression ?? "", /attribute_exists\(id\)/);
    assert.equal(sent[0]!.input?.ExpressionAttributeValues?.[":f0"], "generating");
    const values = Object.values(sent[0]!.input?.ExpressionAttributeValues ?? {});
    assert.equal(values.includes("pending_review#1000"), true, `Expected pending_review#1000 in ${JSON.stringify(values)}`);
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

describe("pitch read repository indexing and pagination", () => {
  it("findPitchById queries byId GSI once and hides other owners' pitches", async () => {
    const sent: Array<{ input?: { IndexName?: string; KeyConditionExpression?: string } }> = [];
    const readClient: DynamoReadClient = {
      async send(cmd) {
        sent.push(cmd as object as { input?: { IndexName?: string; KeyConditionExpression?: string } });
        return { Items: [{ ...samplePitchRecord("pending_review"), owner: "other-owner" }] };
      },
    };
    const hidden = await findPitchById(readClient, "VF-Pitch", VALID_PITCH_ID, ctx);
    assert.equal(hidden.ok, true);
    if (hidden.ok) assert.equal(hidden.data, null);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.input?.IndexName, "byId");
  });

  it("listTopicKeys queries newest-first with ProjectionExpression and pages until exhausted or 200 keys", async () => {
    const sent: Array<{ input?: { ScanIndexForward?: boolean; ProjectionExpression?: string; FilterExpression?: string } }> = [];
    let page = 0;
    const readClient: DynamoReadClient = {
      async send(cmd) {
        sent.push(cmd as object as { input?: { ScanIndexForward?: boolean; ProjectionExpression?: string; FilterExpression?: string } });
        page += 1;
        if (page === 1) {
          return {
            Items: [{ topicKey: "topic one" }],
            LastEvaluatedKey: { channelId: VALID_CHANNEL_ID, id: "k1" },
          };
        }
        return { Items: [{ topicKey: "topic two" }] };
      },
    };
    const res = await listTopicKeys(readClient, "VF-Pitch", VALID_CHANNEL_ID);
    assert.equal(res.ok, true);
    if (res.ok) assert.deepEqual(res.data, ["topic one", "topic two"]);
    assert.equal(sent.length, 2);
    assert.equal(sent[0]!.input?.ScanIndexForward, false);
    assert.equal(sent[0]!.input?.ProjectionExpression, "topicKey");
    assert.match(sent[0]!.input?.FilterExpression ?? "", /attribute_exists\(topicKey\)/);
  });

  it("listPitches continues paging when filtered page is empty and rejects invalid cursors with Validation", async () => {
    const fakeS3 = {} as S3Client;
    let calls = 0;
    const pagedClient: DynamoReadClient = {
      async send() {
        calls += 1;
        if (calls === 1) {
          return {
            Items: [],
            LastEvaluatedKey: { owner: "owner-1", statusCreatedAt: "pending_review#900" },
          };
        }
        return {
          Items: [samplePitchRecord("pending_review")],
          LastEvaluatedKey: { owner: "owner-1", statusCreatedAt: "pending_review#800" },
        };
      },
    };
    const res = await listPitches(
      pagedClient,
      fakeS3,
      "VF-Pitch",
      "",
      { status: "pending_review", channelId: VALID_CHANNEL_ID, limit: 1 },
      ctx,
    );
    assert.equal(res.ok, true);
    assert.equal(calls, 2);
    if (res.ok) {
      assert.equal(res.data.items.length, 1);
      assert.equal(typeof res.data.nextCursor, "string");
    }

    const badCursor = await listPitches(
      pagedClient,
      fakeS3,
      "VF-Pitch",
      "",
      { status: "pending_review", cursor: "!!!not-valid-base64url!!!" },
      ctx,
    );
    assert.equal(badCursor.ok, false);
    if (!badCursor.ok) assert.equal(badCursor.error.type, "Validation");
  });
});
