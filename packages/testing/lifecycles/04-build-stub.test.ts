// Node built-ins for test runner, assertions, and ephemeral passwords
import { describe, it, before, after } from "node:test";
import type { JsonValue } from "@vf/shared/json/index";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

// External AWS SDK clients for ephemeral dev test setup and cleanup
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  InitiateAuthCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { DeleteCommand, DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { GetParameterCommand, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

import { EnvKey } from "@vf/shared";
import { readRenderSkipReason } from "@vf/testing/lifecycles/renderAmi.helper";

const REGION = process.env[EnvKey.AwsRegion] || "eu-west-1";
const STAGE = process.env[EnvKey.Stage] || "dev";

const ssm = new SSMClient({ region: REGION });
const cognito = new CognitoIdentityProviderClient({ region: REGION });
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
const s3 = new S3Client({ region: REGION });

const adminEmail = `e2e-prod-${randomBytes(4).toString("hex")}@example.com`;
const ephemeralPassword = `Vf!${randomBytes(12).toString("hex")}9A`;

let channelsUrl = "";
let pitchesUrl = "";
let prodUrl = "";
let userPoolId = "";
let clientId = "";
let channelTable = "";
let pitchTable = "";
let videoTable = "";
let pitchesAssetsBucket = "";
let videosAssetsBucket = "";
let adminToken = "";
let adminSub = "";
let channelId = "";
let originalAllowedEmails = "unconfigured@example.com";

async function getParam(name: string): Promise<string> {
  const res = await ssm.send(new GetParameterCommand({ Name: name }));
  if (!res.Parameter?.Value) throw new Error(`Missing SSM parameter ${name}`);
  return res.Parameter.Value;
}

async function pollUntil<T>(fn: () => Promise<T>, check: (v: T) => boolean, timeoutMs = 60_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (check(val)) return val;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

// Skipped until a render worker AMI exists
const skip = await readRenderSkipReason(REGION);

describe("lifecycle 04: production build workflow up to render stub (dev)", { skip }, () => {
  before(async () => {
    if (STAGE !== "dev") throw new Error("Lifecycle tests may only run against dev.");
    userPoolId = await getParam("/vf/dev/cognito/user-pool-id");
    clientId = await getParam("/vf/dev/cognito/client-id");
    channelsUrl = (await getParam("/vf/dev/api/url")).replace(/\/$/, "");
    pitchesUrl = channelsUrl;
    prodUrl = channelsUrl;
    channelTable = "VF-Dev-Channels-Channel";
    pitchTable = "VF-Dev-Pitches-Pitch";
    videoTable = await getParam("/vf/dev/videos/tables/video/name");
    pitchesAssetsBucket = await getParam("/vf/dev/pitches/assets/bucket");
    videosAssetsBucket = await getParam("/vf/dev/videos/assets/bucket");
    originalAllowedEmails = await getParam("/vf/dev/auth/allowed-emails");

    await ssm.send(
      new PutParameterCommand({
        Name: "/vf/dev/auth/allowed-emails",
        Value: `${originalAllowedEmails},${adminEmail}`,
        Type: "String",
        Overwrite: true,
      }),
    );

    const created = await cognito.send(
      new AdminCreateUserCommand({
        UserPoolId: userPoolId,
        Username: adminEmail,
        UserAttributes: [
          { Name: "email", Value: adminEmail },
          { Name: "email_verified", Value: "true" },
        ],
        MessageAction: "SUPPRESS",
      }),
    );
    await cognito.send(
      new AdminSetUserPasswordCommand({
        UserPoolId: userPoolId,
        Username: adminEmail,
        Password: ephemeralPassword,
        Permanent: true,
      }),
    );
    await cognito.send(
      new AdminAddUserToGroupCommand({
        UserPoolId: userPoolId,
        Username: adminEmail,
        GroupName: "ADMIN",
      }),
    );
    adminSub = created.User?.Attributes?.find((a) => a.Name === "sub")?.Value ?? "";

    const auth = await cognito.send(
      new InitiateAuthCommand({
        ClientId: clientId,
        AuthFlow: "USER_PASSWORD_AUTH",
        AuthParameters: { USERNAME: adminEmail, PASSWORD: ephemeralPassword },
      }),
    );
    adminToken = auth.AuthenticationResult?.AccessToken ?? "";
    if (!adminToken) throw new Error("Failed to obtain admin access token");
  });

  after(async () => {
    if (channelId) {
      const targets: Array<[string, string]> = [
        [pitchesAssetsBucket, `pitches/${channelId}/`],
        [videosAssetsBucket, `videos/${channelId}/`],
      ];
      for (const [bucket, prefix] of targets) {
        if (!bucket) continue;
        const list = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix }));
        const keys = (list.Contents ?? []).map((o) => o.Key).filter((k): k is string => Boolean(k));
        if (keys.length > 0) {
          await s3.send(
            new DeleteObjectsCommand({
              Bucket: bucket,
              Delete: { Objects: keys.map((Key) => ({ Key })) },
            }),
          );
        }
      }
    }

    for (const table of [videoTable, pitchTable]) {
      if (!channelId || !table) continue;
      const q = await doc.send(
        new QueryCommand({
          TableName: table,
          KeyConditionExpression: "channelId = :cid",
          ExpressionAttributeValues: { ":cid": channelId },
        }),
      );
      for (const item of q.Items ?? []) {
        await doc.send(new DeleteCommand({ TableName: table, Key: { channelId, id: item.id as string } }));
      }
    }

    if (adminSub && channelTable) {
      const q = await doc.send(
        new QueryCommand({
          TableName: channelTable,
          KeyConditionExpression: "#owner = :owner",
          ExpressionAttributeNames: { "#owner": "owner" },
          ExpressionAttributeValues: { ":owner": adminSub },
        }),
      );
      for (const item of q.Items ?? []) {
        await doc.send(new DeleteCommand({ TableName: channelTable, Key: { owner: adminSub, id: item.id as string } }));
      }
    }

    try {
      await cognito.send(new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: adminEmail }));
    } catch {
      // Ignore cleanup failure
    }
    await ssm.send(
      new PutParameterCommand({
        Name: "/vf/dev/auth/allowed-emails",
        Value: originalAllowedEmails,
        Type: "String",
        Overwrite: true,
      }),
    );
  });

  it("builds an approved pitch through Step Functions to awaiting_approval with cost entries", async () => {
    const headers = {
      Authorization: `Bearer ${adminToken}`,
      "content-type": "application/json",
    };

    // 0. Create an art style (required by CreateChannelRequest)
    const styleRes = await fetch(`${channelsUrl}/art-styles`, {
      method: "POST",
      headers,
      body: JSON.stringify({ name: `Build Style ${randomBytes(4).toString("hex")}`, basePrompt: "clean documentary illustration" }),
    });
    assert.equal(styleRes.status, 201);
    const styleId = ((await styleRes.json()) as { data: { id: string } }).data.id;

    // 1. Create and activate channel
    const chRes = await fetch(`${channelsUrl}/channels`, {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Build Lab", nicheSeed: "lost spacecraft", artStyleId: styleId }),
    });
    assert.equal(chRes.status, 201);
    channelId = ((await chRes.json()) as { data: { id: string } }).data.id;

    await fetch(`${channelsUrl}/channels/${channelId}/bible/generate`, { method: "POST", headers, body: "{}" });
    const readyCh = await pollUntil(
      async () => (await (await fetch(`${channelsUrl}/channels/${channelId}`, { headers })).json()) as { data: { bibleStatus: string; timestamp: number } },
      (b) => b.data.bibleStatus === "ready",
    );
    await fetch(`${channelsUrl}/channels/${channelId}/bible/approve`, {
      method: "POST",
      headers,
      body: JSON.stringify({ timestamp: readyCh.data.timestamp }),
    });

    // 2. Generate and approve 1 pitch -> emits pitch.approved -> triggers production build
    const genRes = await fetch(`${pitchesUrl}/channels/${channelId}/pitches/generate`, {
      method: "POST",
      headers,
      body: JSON.stringify({ count: 1 }),
    });
    assert.equal(genRes.status, 202);
    const [pitchId] = ((await genRes.json()) as { data: { ids: string[] } }).data.ids;

    const readyPitch = await pollUntil(
      async () => (await (await fetch(`${pitchesUrl}/pitches/${pitchId}`, { headers })).json()) as { data: { status: string; timestamp: number } },
      (b) => b.data.status === "pending_review",
    );
    const approveRes = await fetch(`${pitchesUrl}/pitches/${pitchId}/approve`, {
      method: "POST",
      headers,
      body: JSON.stringify({ timestamp: readyPitch.data.timestamp }),
    });
    assert.equal(approveRes.status, 200);

    // 3. Poll production GET /videos/{pitchId} until Step Functions reaches awaiting_approval
    const video = await pollUntil(
      async () => {
        const r = await fetch(`${prodUrl}/videos/${pitchId}`, { headers });
        if (r.status === 404) return null;
        return (await r.json()) as {
          data: {
            status: string;
            durationSec?: number;
            costEntries: JsonValue[];
            package?: { videoUrl?: string; thumbUrl?: string };
          };
        };
      },
      (b) => b !== null && (b.data.status === "awaiting_approval" || b.data.status === "failed"),
      60_000,
    );
    assert.equal(video!.data.status, "awaiting_approval");
    assert.ok(video!.data.costEntries.length >= 5);
    assert.ok((video!.data.durationSec ?? 0) > 0);
    assert.ok(video!.data.package?.videoUrl);
    assert.ok(video!.data.package?.thumbUrl);

    // 4. Verify GET /costs returns aggregated summary
    const costsRes = await fetch(`${prodUrl}/costs?channelId=${channelId}`, { headers });
    assert.equal(costsRes.status, 200);
  });
});
