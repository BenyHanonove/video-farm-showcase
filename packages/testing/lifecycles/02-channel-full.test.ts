// Node built-ins for test runner, assertions, and ephemeral passwords
import { describe, it, before, after } from "node:test";
import type { JsonObject } from "@vf/shared/json/index";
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

const adminEmail = `e2e-ch-${randomBytes(4).toString("hex")}@example.com`;
const ephemeralPassword = `Vf!${randomBytes(12).toString("hex")}9A`;

let apiUrl = "";
let userPoolId = "";
let clientId = "";
let channelTableName = "";
let modelTableName = "";
let adminToken = "";
let adminSub = "";
let channelId = "";
let styleId = "";
let originalAllowedEmails = "unconfigured@example.com";

// Read an SSM parameter value
async function getParam(name: string): Promise<string> {
  const res = await ssm.send(new GetParameterCommand({ Name: name }));
  if (!res.Parameter?.Value) throw new Error(`Missing SSM parameter ${name}`);
  return res.Parameter.Value;
}

// Poll until predicate returns true or timeout expires
async function pollUntil<T>(fn: () => Promise<T>, check: (v: T) => boolean, timeoutMs = 25_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (check(val)) return val;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

describe("lifecycle 02: channel bible and model settings (dev)", () => {
  before(async () => {
    if (STAGE !== "dev") throw new Error("Lifecycle tests may only run against dev.");
    userPoolId = await getParam("/vf/dev/cognito/user-pool-id");
    clientId = await getParam("/vf/dev/cognito/client-id");
    apiUrl = (await getParam("/vf/dev/api/url")).replace(/\/$/, "");
    channelTableName = "VF-Dev-Channels-Channel";
    modelTableName = "VF-Dev-Ai-ChannelModel";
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
        await doc.send(
          new DeleteCommand({
            TableName: channelTableName,
            Key: { owner: adminSub, id: item.id as string },
          }),
        );
      }
    }

    if (channelId && modelTableName) {
      const q = await doc.send(
        new QueryCommand({
          TableName: modelTableName,
          KeyConditionExpression: "channelId = :cid",
          ExpressionAttributeValues: { ":cid": channelId },
        }),
      );
      for (const item of q.Items ?? []) {
        await doc.send(
          new DeleteCommand({
            TableName: modelTableName,
            Key: { channelId, step: item.step as string },
          }),
        );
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

  it("creates channel, generates bible async, edits, approves, and manages models", async () => {
    const authHeaders = {
      Authorization: `Bearer ${adminToken}`,
      "content-type": "application/json",
    };

    // 0. Create an art style (required by CreateChannelRequest)
    const styleRes = await fetch(`${apiUrl}/art-styles`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: `Orbit Style ${randomBytes(4).toString("hex")}`, basePrompt: "clean documentary illustration" }),
    });
    assert.equal(styleRes.status, 201);
    styleId = ((await styleRes.json()) as { data: { id: string } }).data.id;

    // 1. Create channel
    const createRes = await fetch(`${apiUrl}/channels`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: "Orbit Tales", nicheSeed: "space exploration", artStyleId: styleId }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { data: { id: string; timestamp: number } };
    channelId = created.data.id;

    // 2. Set bible model explicitly to mock
    const setModelRes = await fetch(`${apiUrl}/channels/${channelId}/models/bible`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({ provider: "mock", model: "mock" }),
    });
    assert.equal(setModelRes.status, 200);

    // 3. List effective models and confirm channel override is visible
    const modelsRes = await fetch(`${apiUrl}/channels/${channelId}/models`, { headers: authHeaders });
    assert.equal(modelsRes.status, 200);
    const modelsBody = (await modelsRes.json()) as { data: Array<{ step: string; source: string }> };
    const bibleSetting = modelsBody.data.find((m) => m.step === "bible");
    assert.equal(bibleSetting?.source, "channel");

    // 4. Trigger async bible generation (202) and poll until ready
    const genRes = await fetch(`${apiUrl}/channels/${channelId}/bible/generate`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ hint: "calm documentary" }),
    });
    assert.equal(genRes.status, 202);

    const ready = await pollUntil(
      async () => {
        const r = await fetch(`${apiUrl}/channels/${channelId}`, { headers: authHeaders });
        assert.equal(r.status, 200);
        return (await r.json()) as {
          data: { bibleStatus: string; timestamp: number; bible: JsonObject };
        };
      },
      (body) => body.data.bibleStatus === "ready",
    );
    assert.ok(ready.data.bible);

    // 5. Edit bible directly (OCC timestamp)
    const editRes = await fetch(`${apiUrl}/channels/${channelId}/bible`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({
        bible: { ...ready.data.bible, tone: "Crisp and investigative" },
        timestamp: ready.data.timestamp,
      }),
    });
    assert.equal(editRes.status, 200);
    const edited = (await editRes.json()) as { data: { timestamp: number; bible: { tone: string } } };
    assert.equal(edited.data.bible.tone, "Crisp and investigative");

    // 6. Stale timestamp must return 409
    const staleRes = await fetch(`${apiUrl}/channels/${channelId}/bible/approve`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ timestamp: ready.data.timestamp }),
    });
    assert.equal(staleRes.status, 409);

    // 7. Approve bible with current timestamp -> active
    const approveRes = await fetch(`${apiUrl}/channels/${channelId}/bible/approve`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ timestamp: edited.data.timestamp }),
    });
    assert.equal(approveRes.status, 200);
    const approved = (await approveRes.json()) as { data: { status: string; bibleStatus: string } };
    assert.equal(approved.data.status, "active");
    assert.equal(approved.data.bibleStatus, "approved");
  });
});
