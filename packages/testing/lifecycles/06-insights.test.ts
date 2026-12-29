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
import { GetParameterCommand, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

import { EnvKey } from "@vf/shared";

const REGION = process.env[EnvKey.AwsRegion] || "eu-west-1";
const STAGE = process.env[EnvKey.Stage] || "dev";

const ssm = new SSMClient({ region: REGION });
const cognito = new CognitoIdentityProviderClient({ region: REGION });
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

const adminEmail = `e2e-ins-${randomBytes(4).toString("hex")}@example.com`;
const ephemeralPassword = `Vf!${randomBytes(12).toString("hex")}9A`;
// Created in before(): youtube rejects channels the caller does not own
let testChannelId = "";

let apiUrl = "";
let userPoolId = "";
let clientId = "";
let adminToken = "";
let originalAllowedEmails = "unconfigured@example.com";

async function getParam(name: string): Promise<string> {
  const res = await ssm.send(new GetParameterCommand({ Name: name }));
  if (!res.Parameter?.Value) throw new Error(`Missing SSM parameter ${name}`);
  return res.Parameter.Value;
}

describe("lifecycle 06: youtube OAuth link, fixture sync, and summary (dev)", () => {
  before(async () => {
    if (STAGE !== "dev") throw new Error("Lifecycle tests may only run against dev.");
    userPoolId = await getParam("/vf/dev/cognito/user-pool-id");
    clientId = await getParam("/vf/dev/cognito/client-id");
    apiUrl = (await getParam("/vf/dev/api/url")).replace(/\/$/, "");
    originalAllowedEmails = await getParam("/vf/dev/auth/allowed-emails");

    await ssm.send(
      new PutParameterCommand({
        Name: "/vf/dev/auth/allowed-emails",
        Value: `${originalAllowedEmails},${adminEmail}`,
        Type: "String",
        Overwrite: true,
      }),
    );

    await cognito.send(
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

    const auth = await cognito.send(
      new InitiateAuthCommand({
        ClientId: clientId,
        AuthFlow: "USER_PASSWORD_AUTH",
        AuthParameters: { USERNAME: adminEmail, PASSWORD: ephemeralPassword },
      }),
    );
    adminToken = auth.AuthenticationResult?.AccessToken ?? "";
    if (!adminToken) throw new Error("Failed to obtain admin access token");

    const styleRes = await fetch(`${apiUrl}/art-styles`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
      body: JSON.stringify({ name: `Youtube Style ${randomBytes(4).toString("hex")}`, basePrompt: "clean documentary illustration" }),
    });
    assert.equal(styleRes.status, 201);
    const styleId = ((await styleRes.json()) as { data: { id: string } }).data.id;

    const chRes = await fetch(`${apiUrl}/channels`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
      body: JSON.stringify({ name: `Insights Lab ${randomBytes(4).toString("hex")}`, nicheSeed: "deep sea", artStyleId: styleId }),
    });
    assert.equal(chRes.status, 201);
    testChannelId = ((await chRes.json()) as { data: { id: string } }).data.id;
  });

  after(async () => {
    // Clean up test rows in youtube tables
    const chRows = await doc.send(
      new QueryCommand({
        TableName: "VF-Dev-Youtube-ChannelMetric",
        KeyConditionExpression: "channelId = :cid",
        ExpressionAttributeValues: { ":cid": testChannelId },
      }),
    );
    for (const item of chRows.Items ?? []) {
      await doc.send(new DeleteCommand({ TableName: "VF-Dev-Youtube-ChannelMetric", Key: { channelId: testChannelId, date: item.date as string } }));
    }
    const vidRows = await doc.send(
      new QueryCommand({
        TableName: "VF-Dev-Youtube-VideoMetric",
        KeyConditionExpression: "channelVideo = :cv",
        ExpressionAttributeValues: { ":cv": `${testChannelId}#fixture-video-1` },
      }),
    );
    for (const item of vidRows.Items ?? []) {
      await doc.send(new DeleteCommand({ TableName: "VF-Dev-Youtube-VideoMetric", Key: { channelVideo: item.channelVideo as string, date: item.date as string } }));
    }
    try {
      await doc.send(new DeleteCommand({ TableName: "VF-Dev-Youtube-Link", Key: { channelId: testChannelId } }));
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

  it("validates public OAuth callback single-use state, fixture sync, and summary", async () => {
    const headers = { Authorization: `Bearer ${adminToken}` };

    // 1. Unauthenticated summary returns 401
    assert.equal((await fetch(`${apiUrl}/insights/summary`)).status, 401);

    // 2. Start OAuth link -> returns consent URL with random state
    const linkRes = await fetch(`${apiUrl}/channels/${testChannelId}/youtube/link`, { method: "POST", headers });
    assert.equal(linkRes.status, 200);
    const linkBody = (await linkRes.json()) as { data: { url: string } };
    const state = new URL(linkBody.data.url).searchParams.get("state");
    assert.ok(state);

    // 3. Public callback consumes single-use state (200 first time, 400 on replay)
    const cb1 = await fetch(`${apiUrl}/youtube/oauth/callback?code=fake&state=${state}`);
    assert.equal(cb1.status, 200);
    const cb2 = await fetch(`${apiUrl}/youtube/oauth/callback?code=fake&state=${state}`);
    assert.equal(cb2.status, 400);

    // 4. Fixture sync writes daily channel & video metrics
    const syncRes = await fetch(`${apiUrl}/channels/${testChannelId}/youtube/sync`, { method: "POST", headers });
    assert.equal(syncRes.status, 202);

    // 5. Query channel metrics, video metrics, and summary
    const chMetrics = (await (await fetch(`${apiUrl}/channels/${testChannelId}/metrics`, { headers })).json()) as { data: Array<{ views: number }> };
    assert.equal(chMetrics.data.length, 1);
    assert.equal(chMetrics.data[0]!.views, 420);

    const summary = (await (await fetch(`${apiUrl}/insights/summary?days=28`, { headers })).json()) as {
      data: { channels: Record<string, { views: number }>; leaderboard: Array<{ videoId: string }> };
    };
    assert.equal(summary.data.channels[testChannelId]!.views, 420);
    assert.ok(summary.data.leaderboard.some((v) => v.videoId === "fixture-video-1"));

    // 6. Unlink returns 200
    assert.equal((await fetch(`${apiUrl}/channels/${testChannelId}/youtube/link`, { method: "DELETE", headers })).status, 200);
  });
});
