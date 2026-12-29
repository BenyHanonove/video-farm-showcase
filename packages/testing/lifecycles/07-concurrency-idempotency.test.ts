// Node built-ins for test runner, assertions, and ephemeral passwords
import { describe, it, before, after } from "node:test";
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
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { GetParameterCommand, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

import { EnvKey } from "@vf/shared";

const REGION = process.env[EnvKey.AwsRegion] || "eu-west-1";
const STAGE = process.env[EnvKey.Stage] || "dev";

const ssm = new SSMClient({ region: REGION });
const cognito = new CognitoIdentityProviderClient({ region: REGION });
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
const eb = new EventBridgeClient({ region: REGION });
const s3 = new S3Client({ region: REGION });

const adminEmail = `e2e-idem-${randomBytes(4).toString("hex")}@example.com`;
const ephemeralPassword = `Vf!${randomBytes(12).toString("hex")}9A`;

let channelsUrl = "";
let pitchesUrl = "";
let prodUrl = "";
let userPoolId = "";
let clientId = "";
let busName = "";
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

async function pollUntil<T>(fn: () => Promise<T>, check: (v: T) => boolean, timeoutMs = 45_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (check(val)) return val;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

describe("lifecycle 07: concurrency and idempotency (dev)", () => {
  before(async () => {
    if (STAGE !== "dev") throw new Error("Lifecycle tests may only run against dev.");
    userPoolId = await getParam("/vf/dev/cognito/user-pool-id");
    clientId = await getParam("/vf/dev/cognito/client-id");
    busName = await getParam("/vf/dev/events/bus-name");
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

  it("enforces stale timestamp 409, idempotent double-approve, and duplicate event idempotency", async () => {
    const headers = { Authorization: `Bearer ${adminToken}`, "content-type": "application/json" };

    // 0. Create an art style (required by CreateChannelRequest)
    const styleRes = await fetch(`${channelsUrl}/art-styles`, {
      method: "POST",
      headers,
      body: JSON.stringify({ name: `Idem Style ${randomBytes(4).toString("hex")}`, basePrompt: "clean documentary illustration" }),
    });
    assert.equal(styleRes.status, 201);
    const styleId = ((await styleRes.json()) as { data: { id: string } }).data.id;

    // 1. Setup active channel
    const chRes = await fetch(`${channelsUrl}/channels`, {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Idem Lab", nicheSeed: "aviation history", artStyleId: styleId }),
    });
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

    // 2. Generate pitch, stale approve -> 409, real approve -> 200, double approve -> 409
    const genRes = await fetch(`${pitchesUrl}/channels/${channelId}/pitches/generate`, {
      method: "POST",
      headers,
      body: JSON.stringify({ count: 1 }),
    });
    const [pitchId] = ((await genRes.json()) as { data: { ids: string[] } }).data.ids;
    const readyPitch = await pollUntil(
      async () => (await (await fetch(`${pitchesUrl}/pitches/${pitchId}`, { headers })).json()) as { data: { status: string; timestamp: number } },
      (b) => b.data.status === "pending_review",
    );

    const stale = await fetch(`${pitchesUrl}/pitches/${pitchId}/approve`, {
      method: "POST",
      headers,
      body: JSON.stringify({ timestamp: readyPitch.data.timestamp - 1 }),
    });
    assert.equal(stale.status, 409);

    const okApprove = await fetch(`${pitchesUrl}/pitches/${pitchId}/approve`, {
      method: "POST",
      headers,
      body: JSON.stringify({ timestamp: readyPitch.data.timestamp }),
    });
    assert.equal(okApprove.status, 200);

    const doubleApprove = await fetch(`${pitchesUrl}/pitches/${pitchId}/approve`, {
      method: "POST",
      headers,
      body: JSON.stringify({ timestamp: readyPitch.data.timestamp }),
    });
    // Approving an already approved pitch is an idempotent retry that re-publishes pitch.approved
    assert.equal(doubleApprove.status, 200);

    // 3. Emit duplicate pitch.approved event and confirm only 1 Video record exists
    await eb.send(
      new PutEventsCommand({
        Entries: [
          {
            EventBusName: busName,
            Source: "vf.pitches",
            DetailType: "pitch.approved",
            Detail: JSON.stringify({ channelId, pitchId, revision: 1, ownerId: adminSub }),
          },
        ],
      }),
    );

    await pollUntil(
      async () => {
        const r = await fetch(`${prodUrl}/videos/${pitchId}`, { headers });
        return r.status === 200;
      },
      (found) => found,
    );

    const listBody = (await (await fetch(`${prodUrl}/videos?channelId=${channelId}`, { headers })).json()) as {
      data: { items: Array<{ id: string }> };
    };
    assert.equal(listBody.data.items.length, 1);
    assert.equal(listBody.data.items[0]!.id, pitchId);
  });
});
