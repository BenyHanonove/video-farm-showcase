// Node built-in test runner, assertions, and crypto
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// External AWS SDK commands
import { DeleteCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { EventBridgeClient } from "@aws-sdk/client-eventbridge";

// Shared layer types
import type { JsonObject } from "@vf/shared/json/index";
import type { RequestContext } from "@vf/shared";

// Runtime CQRS client interfaces
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

// Units under test
import { buildYoutubeConsentUrl } from "@vf/youtube/domain/metrics.domain";
import {
  listOwnerYoutubeLinks,
  type InsightsReadDeps,
} from "@vf/youtube/infrastructure/insights/read.repository";
import {
  consumeOAuthState,
  createOAuthState,
  unlinkYoutube,
  type InsightsWriteDeps,
} from "@vf/youtube/infrastructure/insights/write.repository";

const CHANNEL_ULID = "01J123456789ABCDEFGHJKMNPQ";

function makeCtx(stage: "dev" | "live" = "dev", ownerId = "owner-1"): RequestContext {
  return { requestId: "req-1", ownerId, stage };
}

function makeWriteDeps(opts: {
  fixtureMode: boolean;
  send: (cmd: object) => Promise<object>;
  readParam?: (name: string) => Promise<string | undefined>;
}): InsightsWriteDeps {
  return {
    readDoc: { send: opts.send } as object as DynamoReadClient,
    writeDoc: { send: opts.send } as object as DynamoWriteClient,
    events: { send: async () => ({ FailedEntryCount: 0 }) } as object as EventBridgeClient,
    youtubeLinkTable: "yt-links",
    oauthStateTable: "oauth-states",
    channelMetricTable: "ch-metrics",
    videoMetricTable: "vid-metrics",
    busName: "vf-bus",
    fixtureMode: opts.fixtureMode,
    readParam: opts.readParam ?? (async () => "google-client-id-123"),
  };
}

describe("insights OAuth state (F43, F44)", () => {
  it("createOAuthState stores ownerId + PKCE codeVerifier, reads clientId from SSM, and produces S256 challenge", async () => {
    let putItem: JsonObject | undefined;
    const requestedParams: string[] = [];
    const deps = makeWriteDeps({
      fixtureMode: true,
      readParam: async (name) => {
        requestedParams.push(name);
        return "client-id-from-ssm";
      },
      send: async (cmd) => {
        if (cmd instanceof PutCommand) {
          putItem = cmd.input.Item as JsonObject;
        }
        return {};
      },
    });

    const res = await createOAuthState(
      deps,
      {
        channelId: CHANNEL_ULID,
        redirectUri: "https://api.example.com/youtube/oauth/callback",
      },
      makeCtx("dev", "owner-abc"),
    );

    assert.equal(res.ok, true);
    assert.deepEqual(requestedParams, ["/vf/dev/google/oauth-client-id"]);
    assert.ok(putItem);
    assert.equal(putItem.ownerId, "owner-abc");
    assert.equal(putItem.channelId, CHANNEL_ULID);
    assert.equal(typeof putItem.state, "string");
    assert.equal(typeof putItem.codeVerifier, "string");
    assert.ok((putItem.state as string).length >= 32, "state must be 24 random bytes base64url");
    assert.ok((putItem.codeVerifier as string).length >= 43, "verifier must be 32 random bytes base64url");

    if (res.ok) {
      assert.equal(res.data.clientId, "client-id-from-ssm");
      assert.equal(res.data.redirectUri, "https://api.example.com/youtube/oauth/callback");
      const expectedChallenge = createHash("sha256")
        .update(putItem.codeVerifier as string)
        .digest("base64url");
      assert.equal(res.data.codeChallenge, expectedChallenge);

      const url = buildYoutubeConsentUrl(res.data);
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get("code_challenge_method"), "S256");
      assert.equal(parsed.searchParams.get("code_challenge"), expectedChallenge);
    }
  });

  it("createOAuthState returns NotImplemented outside fixture mode and Upstream on ConfigError inside fixture mode when client id is missing", async () => {
    const liveDeps = makeWriteDeps({
      fixtureMode: false,
      readParam: async () => undefined,
      send: async () => ({}),
    });
    const liveRes = await createOAuthState(
      liveDeps,
      { channelId: CHANNEL_ULID, redirectUri: "https://api.example.com/youtube/oauth/callback" },
      makeCtx("live", "owner-1"),
    );
    assert.equal(liveRes.ok, false);
    if (!liveRes.ok) {
      assert.equal(liveRes.error.type, "NotImplemented");
      assert.deepEqual(liveRes.error.details, { code: "NOT_IMPLEMENTED" });
    }

    const devDeps = makeWriteDeps({
      fixtureMode: true,
      readParam: async () => undefined,
      send: async () => ({}),
    });
    const devRes = await createOAuthState(
      devDeps,
      { channelId: CHANNEL_ULID, redirectUri: "https://api.example.com/youtube/oauth/callback" },
      makeCtx("dev", "owner-1"),
    );
    assert.equal(devRes.ok, false);
    if (!devRes.ok) {
      assert.equal(devRes.error.type, "Upstream");
      assert.match(devRes.error.message, /\/vf\/dev\/google\/oauth-client-id/);
    }
  });

  it("consumeOAuthState uses one conditional DeleteCommand with ReturnValues ALL_OLD and allows only one concurrent caller", async () => {
    const now = 1_700_000_000;
    const stateStore = new Map<string, JsonObject>([
      [
        "state-token-1",
        {
          state: "state-token-1",
          ownerId: "owner-bound",
          channelId: CHANNEL_ULID,
          codeVerifier: "verifier-secret-1234567890",
          kind: "youtube",
          expiresAt: now + 600,
        },
      ],
    ]);

    const deleteCommands: DeleteCommand[] = [];
    const deps = makeWriteDeps({
      fixtureMode: true,
      send: async (cmd) => {
        if (cmd instanceof DeleteCommand) {
          deleteCommands.push(cmd);
          const key = (cmd.input.Key as { state: string }).state;
          const existing = stateStore.get(key);
          const checkNow = cmd.input.ExpressionAttributeValues?.[":now"] as number;
          if (!existing || (existing.expiresAt as number) <= checkNow) {
            const err = new Error("ConditionalCheckFailedException");
            err.name = "ConditionalCheckFailedException";
            throw err;
          }
          stateStore.delete(key);
          return { Attributes: existing };
        }
        return {};
      },
    });

    const [first, second] = await Promise.all([
      consumeOAuthState(deps, "state-token-1", now),
      consumeOAuthState(deps, "state-token-1", now),
    ]);

    const successes = [first, second].filter((r) => r.ok);
    const failures = [first, second].filter((r) => !r.ok);
    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);

    const okRes = successes[0]!;
    if (okRes.ok) {
      assert.equal(okRes.data.ownerId, "owner-bound");
      assert.equal(okRes.data.channelId, CHANNEL_ULID);
      assert.equal(okRes.data.codeVerifier, "verifier-secret-1234567890");
    }

    const errRes = failures[0]!;
    if (!errRes.ok) {
      assert.equal(errRes.error.type, "Validation");
      assert.equal(errRes.error.message, "Invalid or expired state");
    }

    assert.equal(deleteCommands.length, 2);
    for (const cmd of deleteCommands) {
      assert.equal(cmd.input.ReturnValues, "ALL_OLD");
      assert.equal(cmd.input.ConditionExpression, "attribute_exists(#s) AND expiresAt > :now");
      assert.deepEqual(cmd.input.ExpressionAttributeNames, { "#s": "state" });
      assert.equal(cmd.input.ExpressionAttributeValues?.[":now"], now);
    }
  });

  it("consumeOAuthState rejects expired state via conditional DeleteCommand", async () => {
    const now = 1_700_001_000;
    const deps = makeWriteDeps({
      fixtureMode: true,
      send: async (cmd) => {
        if (cmd instanceof DeleteCommand) {
          const err = new Error("The conditional request failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        return {};
      },
    });

    const res = await consumeOAuthState(deps, "expired-state", now);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Validation");
      assert.equal(res.error.message, "Invalid or expired state");
    }
  });

  it("listOwnerYoutubeLinks pages byOwner GSI and returns only linked items", async () => {
    const pages = [
      {
        Items: [
          {
            channelId: "01J00000000000000000000001",
            owner: "owner-1",
            ytChannelId: "yt-1",
            status: "linked",
            linkedAt: 1700000000000,
          },
          {
            channelId: "01J00000000000000000000002",
            owner: "owner-1",
            ytChannelId: "yt-2",
            status: "revoked",
            linkedAt: 1700000001000,
          },
        ],
        LastEvaluatedKey: { channelId: "01J00000000000000000000002" },
      },
      {
        Items: [
          {
            channelId: "01J00000000000000000000003",
            owner: "owner-1",
            ytChannelId: "yt-3",
            status: "linked",
            linkedAt: 1700000002000,
          },
        ],
        LastEvaluatedKey: undefined,
      },
    ];
    let idx = 0;
    const readDeps: InsightsReadDeps = {
      doc: {
        send: async (cmd: object) => {
          assert.ok(cmd instanceof QueryCommand);
          assert.equal(cmd.input.IndexName, "byOwner");
          assert.equal(cmd.input.KeyConditionExpression, "#owner = :owner");
          return pages[idx++] ?? { Items: [] };
        },
      } as object as DynamoReadClient,
      youtubeLinkTable: "yt-links",
      oauthStateTable: "oauth-states",
      channelMetricTable: "ch-metrics",
      videoMetricTable: "vid-metrics",
    };

    const res = await listOwnerYoutubeLinks(readDeps, "owner-1");
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.deepEqual(res.data, [
        { channelId: "01J00000000000000000000001", linkedAt: 1700000000000 },
        { channelId: "01J00000000000000000000003", linkedAt: 1700000002000 },
      ]);
    }
  });

  it("unlinkYoutube requires attribute_exists(channelId) and returns NotFound for unknown channel", async () => {
    const seen: UpdateCommand[] = [];
    const deps = makeWriteDeps({
      fixtureMode: true,
      send: async (cmd) => {
        if (cmd instanceof UpdateCommand) {
          seen.push(cmd);
          const err = new Error("The conditional request failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        return {};
      },
    });

    const res = await unlinkYoutube(deps, CHANNEL_ULID);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "NotFound");
    }
    assert.equal(seen.length, 1);
    assert.match(seen[0]!.input.ConditionExpression ?? "", /attribute_exists\(channelId\)/);
  });
});
