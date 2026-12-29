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

const adminEmail = `e2e-admin-${randomBytes(4).toString("hex")}@example.com`;
const nonAdminEmail = `e2e-user-${randomBytes(4).toString("hex")}@example.com`;
const ephemeralPassword = `Vf!${randomBytes(12).toString("hex")}9A`;

let apiUrl = "";
let userPoolId = "";
let clientId = "";
let tableName = "";
let styleId = "";
let adminToken = "";
let nonAdminToken = "";
let adminSub = "";
let originalAllowedEmails = "unconfigured@example.com";

// Read an SSM parameter value
async function getParam(name: string): Promise<string> {
  const res = await ssm.send(new GetParameterCommand({ Name: name }));
  if (!res.Parameter?.Value) throw new Error(`Missing SSM parameter ${name}`);
  return res.Parameter.Value;
}

// Create an ephemeral Cognito user and optionally add it to ADMIN
async function createTempUser(email: string, isAdmin: boolean): Promise<string> {
  const created = await cognito.send(
    new AdminCreateUserCommand({
      UserPoolId: userPoolId,
      Username: email,
      UserAttributes: [
        { Name: "email", Value: email },
        { Name: "email_verified", Value: "true" },
      ],
      MessageAction: "SUPPRESS",
    }),
  );
  await cognito.send(
    new AdminSetUserPasswordCommand({
      UserPoolId: userPoolId,
      Username: email,
      Password: ephemeralPassword,
      Permanent: true,
    }),
  );
  if (isAdmin) {
    await cognito.send(
      new AdminAddUserToGroupCommand({
        UserPoolId: userPoolId,
        Username: email,
        GroupName: "ADMIN",
      }),
    );
  }
  const subAttr = created.User?.Attributes?.find((a) => a.Name === "sub");
  return subAttr?.Value ?? "";
}

// Obtain an access token for a temporary user
async function loginTempUser(email: string): Promise<string> {
  const res = await cognito.send(
    new InitiateAuthCommand({
      ClientId: clientId,
      AuthFlow: "USER_PASSWORD_AUTH",
      AuthParameters: { USERNAME: email, PASSWORD: ephemeralPassword },
    }),
  );
  const token = res.AuthenticationResult?.AccessToken;
  if (!token) throw new Error(`No access token issued for ${email}`);
  return token;
}

// Compute nearest-rank p95 latency in milliseconds
function p95(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.ceil(sorted.length * 0.95) - 1);
  return Math.round(sorted[idx]!);
}

describe("lifecycle 01: channels walking skeleton (dev)", () => {
  before(async () => {
    if (STAGE !== "dev") throw new Error("Lifecycle tests may only run against dev.");
    userPoolId = await getParam("/vf/dev/cognito/user-pool-id");
    clientId = await getParam("/vf/dev/cognito/client-id");
    apiUrl = (await getParam("/vf/dev/api/url")).replace(/\/$/, "");
    tableName = "VF-Dev-Channels-Channel";
    originalAllowedEmails = await getParam("/vf/dev/auth/allowed-emails");

    // Allow both ephemeral users for the duration of the test
    await ssm.send(
      new PutParameterCommand({
        Name: "/vf/dev/auth/allowed-emails",
        Value: `${originalAllowedEmails},${adminEmail},${nonAdminEmail}`,
        Type: "String",
        Overwrite: true,
      }),
    );

    adminSub = await createTempUser(adminEmail, true);
    await createTempUser(nonAdminEmail, false);
    adminToken = await loginTempUser(adminEmail);
    nonAdminToken = await loginTempUser(nonAdminEmail);

    // Create a reusable art style (required when creating channels)
    const styleRes = await fetch(`${apiUrl}/art-styles`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
      body: JSON.stringify({ name: `E2E Style ${randomBytes(4).toString("hex")}`, basePrompt: "clean documentary illustration" }),
    });
    assert.equal(styleRes.status, 201);
    styleId = ((await styleRes.json()) as { data: { id: string } }).data.id;
  });

  after(async () => {
    // Delete all channel rows and guard items created by the ephemeral admin
    if (adminSub && tableName) {
      const q = await doc.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: "#owner = :owner",
          ExpressionAttributeNames: { "#owner": "owner" },
          ExpressionAttributeValues: { ":owner": adminSub },
        }),
      );
      for (const item of q.Items ?? []) {
        await doc.send(
          new DeleteCommand({
            TableName: tableName,
            Key: { owner: adminSub, id: item.id as string },
          }),
        );
      }
    }

    // Delete ephemeral Cognito users
    for (const email of [adminEmail, nonAdminEmail]) {
      try {
        await cognito.send(new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: email }));
      } catch {
        // Ignore missing user during cleanup
      }
    }

    // Restore original SSM allowed-emails value
    await ssm.send(
      new PutParameterCommand({
        Name: "/vf/dev/auth/allowed-emails",
        Value: originalAllowedEmails,
        Type: "String",
        Overwrite: true,
      }),
    );
  });

  it("allows public GET /channels/health without a token", async () => {
    const res = await fetch(`${apiUrl}/channels/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { message: string; data: { status: string; stage: string } };
    assert.equal(body.data.status, "ok");
    assert.equal(body.data.stage, "dev");
  });

  it("rejects unauthenticated requests with 401 and non-ADMIN with 403", async () => {
    const r401Get = await fetch(`${apiUrl}/channels`);
    assert.equal(r401Get.status, 401);

    const r401Post = await fetch(`${apiUrl}/channels`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "NoAuth", nicheSeed: "space", artStyleId: styleId }),
    });
    assert.equal(r401Post.status, 401);

    const r403 = await fetch(`${apiUrl}/channels`, {
      headers: { Authorization: `Bearer ${nonAdminToken}` },
    });
    assert.equal(r403.status, 403);
  });

  it("creates, rejects duplicates, and lists channels through all 4 Lambdas", async () => {
    const createRes = await fetch(`${apiUrl}/channels`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "Lost Probes", nicheSeed: "deep space history", artStyleId: styleId }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { message: string; data: JsonObject };
    assert.equal(created.data.name, "Lost Probes");
    assert.equal("owner" in created.data, false);
    assert.equal("lastEditor" in created.data, false);

    // Duplicate name (case-insensitive) must return 409
    const dupRes = await fetch(`${apiUrl}/channels`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "lost probes", nicheSeed: "deep space history", artStyleId: styleId }),
    });
    assert.equal(dupRes.status, 409);

    // Warm up then measure p95 warm latency of GET /channels
    await fetch(`${apiUrl}/channels`, { headers: { Authorization: `Bearer ${adminToken}` } });
    const samples: number[] = [];
    let lastList: JsonObject[] = [];
    for (let i = 0; i < 10; i += 1) {
      const t0 = performance.now();
      const listRes = await fetch(`${apiUrl}/channels`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      samples.push(performance.now() - t0);
      assert.equal(listRes.status, 200);
      const body = (await listRes.json()) as { message: string; data: JsonObject[] };
      lastList = body.data;
    }

    assert.equal(lastList.length, 1);
    assert.equal(lastList[0]!.name, "Lost Probes");
    assert.equal("owner" in lastList[0]!, false);
    process.stdout.write(`MEASURED GET /channels warm p95 latency: ${p95(samples)} ms (samples=${samples.length})\n`);
  });
});
