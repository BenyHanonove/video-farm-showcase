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
import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { GetParameterCommand, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

import { EnvKey } from "@vf/shared";

const REGION = process.env[EnvKey.AwsRegion] || "eu-west-1";
const STAGE = process.env[EnvKey.Stage] || "dev";

const ssm = new SSMClient({ region: REGION });
const cognito = new CognitoIdentityProviderClient({ region: REGION });
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
const s3 = new S3Client({ region: REGION });

const adminEmail = `e2e-pitch-${randomBytes(4).toString("hex")}@example.com`;
const ephemeralPassword = `Vf!${randomBytes(12).toString("hex")}9A`;

let channelsUrl = "";
let pitchesUrl = "";
let userPoolId = "";
let clientId = "";
let channelTableName = "";
let pitchTableName = "";
let assetsBucket = "";
let adminToken = "";
let adminSub = "";
let channelId = "";
let styleId = "";
let originalAllowedEmails = "unconfigured@example.com";
const createdThumbKeys: string[] = [];

// Read an SSM parameter value
async function getParam(name: string): Promise<string> {
  const res = await ssm.send(new GetParameterCommand({ Name: name }));
  if (!res.Parameter?.Value) throw new Error(`Missing SSM parameter ${name}`);
  return res.Parameter.Value;
}

// Poll until predicate returns true or timeout expires
async function pollUntil<T>(fn: () => Promise<T>, check: (v: T) => boolean, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (check(val)) return val;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

describe("lifecycle 03: pitch loop (dev)", () => {
  before(async () => {
    if (STAGE !== "dev") throw new Error("Lifecycle tests may only run against dev.");
    userPoolId = await getParam("/vf/dev/cognito/user-pool-id");
    clientId = await getParam("/vf/dev/cognito/client-id");
    channelsUrl = (await getParam("/vf/dev/api/url")).replace(/\/$/, "");
    pitchesUrl = channelsUrl;
    channelTableName = "VF-Dev-Channels-Channel";
    pitchTableName = "VF-Dev-Pitches-Pitch";
    assetsBucket = await getParam("/vf/dev/pitches/assets/bucket");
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
    for (const key of createdThumbKeys) {
      try {
        await s3.send(new DeleteObjectCommand({ Bucket: assetsBucket, Key: key }));
      } catch {
        // Ignore cleanup failure
      }
    }

    if (channelId && pitchTableName) {
      const q = await doc.send(
        new QueryCommand({
          TableName: pitchTableName,
          KeyConditionExpression: "channelId = :cid",
          ExpressionAttributeValues: { ":cid": channelId },
        }),
      );
      for (const item of q.Items ?? []) {
        await doc.send(new DeleteCommand({ TableName: pitchTableName, Key: { channelId, id: item.id as string } }));
      }
    }

    if (adminSub && channelTableName) {
      const q = await doc.send(
        new QueryCommand({
          TableName: channelTableName,
          KeyConditionExpression: "#owner = :owner",
          ExpressionAttributeNames: { "#owner": "owner" },
          ExpressionAttributeValues: { ":owner": adminSub },
        }),
      );
      for (const item of q.Items ?? []) {
        await doc.send(new DeleteCommand({ TableName: channelTableName, Key: { owner: adminSub, id: item.id as string } }));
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

  it("generates 3 pitches with dedupe, revises, approves, rejects, and batch-approves", async () => {
    const authHeaders = {
      Authorization: `Bearer ${adminToken}`,
      "content-type": "application/json",
    };

    // 0. Create an art style (required by CreateChannelRequest)
    const styleRes = await fetch(`${channelsUrl}/art-styles`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: `Pitch Style ${randomBytes(4).toString("hex")}`, basePrompt: "clean documentary illustration" }),
    });
    assert.equal(styleRes.status, 201);
    styleId = ((await styleRes.json()) as { data: { id: string } }).data.id;

    // 1. Create and activate channel via bible approve
    const chRes = await fetch(`${channelsUrl}/channels`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: "Pitch Lab", nicheSeed: "space mysteries", artStyleId: styleId }),
    });
    assert.equal(chRes.status, 201);
    channelId = ((await chRes.json()) as { data: { id: string } }).data.id;

    assert.equal(
      (await fetch(`${channelsUrl}/channels/${channelId}/bible/generate`, { method: "POST", headers: authHeaders, body: "{}" })).status,
      202,
    );
    const readyCh = await pollUntil(
      async () => (await (await fetch(`${channelsUrl}/channels/${channelId}`, { headers: authHeaders })).json()) as { data: { bibleStatus: string; timestamp: number } },
      (b) => b.data.bibleStatus === "ready",
    );
    assert.equal(
      (await fetch(`${channelsUrl}/channels/${channelId}/bible/approve`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ timestamp: readyCh.data.timestamp }),
      })).status,
      200,
    );

    // 2. Generate 3 pitches (async 202) and poll until all 3 are pending_review
    const genRes = await fetch(`${pitchesUrl}/channels/${channelId}/pitches/generate`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ count: 3, hint: "missions" }),
    });
    assert.equal(genRes.status, 202);
    const ids = ((await genRes.json()) as { data: { ids: string[] } }).data.ids;
    assert.equal(ids.length, 3);

    const pending = await pollUntil(
      async () => {
        const r = await fetch(`${pitchesUrl}/pitches?status=pending_review&channelId=${channelId}`, { headers: authHeaders });
        return (await r.json()) as {
          data: {
            items: Array<{ id: string; timestamp: number; topicKey: string; conceptThumbKey?: string; conceptThumbUrl?: string }>;
            nextCursor?: string;
          };
        };
      },
      (b) => b.data.items.length === 3,
    );

    for (const p of pending.data.items) {
      if (p.conceptThumbKey) createdThumbKeys.push(p.conceptThumbKey);
      assert.ok(p.conceptThumbUrl);
    }

    const [p1, p2, p3] = pending.data.items as [
      typeof pending.data.items[0],
      typeof pending.data.items[0],
      typeof pending.data.items[0],
    ];

    // 3. Comment on p1 -> poll until revision 2
    assert.equal(
      (await fetch(`${pitchesUrl}/pitches/${p1.id}/comment`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ text: "sharper hook", timestamp: p1.timestamp }),
      })).status,
      202,
    );
    const revised = await pollUntil(
      async () => (await (await fetch(`${pitchesUrl}/pitches/${p1.id}`, { headers: authHeaders })).json()) as { data: { status: string; revision: number; conceptThumbKey?: string } },
      (b) => b.data.status === "pending_review" && b.data.revision === 2,
    );
    if (revised.data.conceptThumbKey) createdThumbKeys.push(revised.data.conceptThumbKey);

    // 4. Reject p2
    assert.equal(
      (await fetch(`${pitchesUrl}/pitches/${p2.id}/reject`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ timestamp: p2.timestamp, reason: "skip" }),
      })).status,
      200,
    );

    // 5. Batch-approve p3
    const batchRes = await fetch(`${pitchesUrl}/pitches/batch`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ approve: [p3.id] }),
    });
    assert.equal(batchRes.status, 200);
    const batchBody = (await batchRes.json()) as {
      data: Array<{ id: string; action: string; ok: boolean; status?: string }>;
    };
    const p3Outcome = batchBody.data.find((entry) => entry.id === p3.id);
    assert.equal(p3Outcome?.ok, true);
    assert.equal(p3Outcome?.status, "approved");

    // 6. Verify regenerating produces only non-duplicate topicKeys
    const gen2 = await fetch(`${pitchesUrl}/channels/${channelId}/pitches/generate`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ count: 1, hint: "missions" }),
    });
    assert.equal(gen2.status, 202);
    const [newId] = ((await gen2.json()) as { data: { ids: string[] } }).data.ids;
    const newPitch = await pollUntil(
      async () => (await (await fetch(`${pitchesUrl}/pitches/${newId}`, { headers: authHeaders })).json()) as { data: { status: string; topicKey?: string; conceptThumbKey?: string } },
      (b) => b.data.status === "pending_review" || b.data.status === "failed",
    );
    if (newPitch.data.conceptThumbKey) createdThumbKeys.push(newPitch.data.conceptThumbKey);
    if (newPitch.data.status === "pending_review") {
      const existingKeys = new Set(pending.data.items.map((p) => p.topicKey));
      assert.equal(existingKeys.has(newPitch.data.topicKey!), false);
    }
  });
});
