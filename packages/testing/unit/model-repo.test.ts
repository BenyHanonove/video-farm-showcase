// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS SDK client types
import type { SSMClient } from "@aws-sdk/client-ssm";

// Shared request context
import type { RequestContext } from "@vf/shared";

// Runtime CQRS client types
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

// Model repositories under test
import { listEffectiveModels, resolveModelStep } from "@vf/ai/infrastructure/model/read.repository";
import { putModelSetting } from "@vf/ai/infrastructure/model/write.repository";

const VALID_CHANNEL_ID = "01J00000000000000000000001";

const ownerA: RequestContext = {
  requestId: "req-1",
  ownerId: "owner-a",
  stage: "dev",
};

describe("model settings owner scoping", () => {
  it("putModelSetting writes owner with conditional check and strips owner from returned DTO", async () => {
    const sent: Array<{ input?: { ConditionExpression?: string; ExpressionAttributeValues?: Record<string, string>; Item?: Record<string, string | number | object> } }> = [];
    const writeClient: DynamoWriteClient = {
      async send(cmd) {
        sent.push(cmd as object as { input?: { ConditionExpression?: string; ExpressionAttributeValues?: Record<string, string>; Item?: Record<string, string | number | object> } });
        return {};
      },
    };

    const res = await putModelSetting(
      writeClient,
      "VF-Ai-ChannelModel",
      { channelId: VALID_CHANNEL_ID, step: "bible", provider: "mock", model: "mock", params: {} },
      ownerA,
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal("owner" in res.data, false);
    }
    assert.match(sent[0]!.input?.ConditionExpression ?? "", /#owner\s*=\s*:owner/);
    assert.equal(sent[0]!.input?.ExpressionAttributeValues?.[":owner"], "owner-a");
    assert.equal(sent[0]!.input?.Item?.owner, "owner-a");

    // Failed condition (owned by another user) maps to Forbidden
    const conflictClient: DynamoWriteClient = {
      async send() {
        const e = new Error("Conditional check failed");
        e.name = "ConditionalCheckFailedException";
        throw e;
      },
    };
    const denied = await putModelSetting(
      conflictClient,
      "VF-Ai-ChannelModel",
      { channelId: VALID_CHANNEL_ID, step: "bible", provider: "mock", model: "mock", params: {} },
      ownerA,
    );
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.error.type, "Forbidden");
  });

  it("resolveModelStep and listEffectiveModels ignore rows owned by another user and fall back to SSM default", async () => {
    const readClient: DynamoReadClient = {
      async send() {
        return {
          Item: {
            channelId: VALID_CHANNEL_ID,
            step: "bible",
            owner: "owner-other",
            provider: "openrouter",
            model: "other/model",
            params: {},
            timestamp: 1000,
          },
          Items: [
            {
              channelId: VALID_CHANNEL_ID,
              step: "bible",
              owner: "owner-other",
              provider: "openrouter",
              model: "other/model",
              params: {},
              timestamp: 1000,
            },
          ],
        };
      },
    };
    const fakeSsm = {
      async send() {
        return { Parameter: { Value: JSON.stringify({ provider: "mock", model: "mock-default", params: {} }) } };
      },
    } as object as SSMClient;

    const resolved = await resolveModelStep(readClient, fakeSsm, "VF-Ai-ChannelModel", "dev", VALID_CHANNEL_ID, "bible", ownerA);
    assert.equal(resolved.ok, true);
    if (resolved.ok) {
      assert.equal(resolved.data.source, "default");
      assert.equal(resolved.data.model, "mock-default");
    }

    const listed = await listEffectiveModels(readClient, fakeSsm, "VF-Ai-ChannelModel", "dev", VALID_CHANNEL_ID, ownerA);
    assert.equal(listed.ok, true);
    if (listed.ok) {
      const bibleEntry = listed.data.find((e) => e.step === "bible");
      assert.equal(bibleEntry?.source, "default");
      assert.equal(bibleEntry?.model, "mock-default");
    }
  });
});
