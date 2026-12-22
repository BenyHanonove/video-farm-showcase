// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Pipeline, bootstrap, scripts, and CLI helpers under test
import {
  EPHEMERAL_E2E_EMAIL,
  isDevTableName,
  isDevBucketName,
  isStaleEphemeralE2eUser,
  assertDevStage,
  emptyDevTable,
} from "@vf/testing/pipeline/cleanDev.script";
import {
  assertSmokeResults,
  runLiveSmoke,
  validateAllowedEmailsCount,
} from "@vf/testing/pipeline/smokeLive.script";
import { isTokenExpired, parseCliArgs } from "@vf/testing/cli/vf.cli";
import { buildBootstrapTemplate } from "@vf/scripts/bootstrapCi/index";
import { decideOidcOwnership } from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";
import { createAdminUser, validateAdminPassword } from "@vf/scripts/createAdmin/index";
import { storeDriveRefreshToken } from "@vf/scripts/linkDrive/index";
import type { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import type { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import type { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";

describe("clean-dev guards", () => {
  it("allows only VF-Dev-* tables and exact vf-dev-assets-<accountId> bucket", () => {
    assert.equal(isDevTableName("VF-Dev-Channel"), true);
    assert.equal(isDevTableName("VF-Channel"), false);
    assert.equal(isDevTableName("Other-Table"), false);

    assert.equal(isDevBucketName("vf-dev-assets-123456789012", "123456789012"), true);
    assert.equal(isDevBucketName("vf-dev-assets-999999999999", "123456789012"), false);
    assert.equal(isDevBucketName("vf-dev-assets-123456789012-evil", "123456789012"), false);
    assert.equal(isDevBucketName("vf-live-assets-123456789012", "123456789012"), false);
  });

  it("refuses non-dev stages", () => {
    assert.doesNotThrow(() => assertDevStage("dev"));
    assert.throws(() => assertDevStage("live"), /dev/i);
    assert.throws(() => assertDevStage("prod"), /dev/i);
  });

  it("caps unprocessed-items retries at 10 attempts in emptyDevTable", async () => {
    let batchCalls = 0;
    const send: DynamoDBClient["send"] = (async (cmd: object) => {
      if (cmd.constructor.name === "DescribeTableCommand") {
        return { Table: { KeySchema: [{ AttributeName: "id", KeyType: "HASH" }] } };
      }
      if (cmd.constructor.name === "ScanCommand") {
        return { Items: [{ id: { S: "1" } }] };
      }
      if (cmd.constructor.name === "BatchWriteItemCommand") {
        batchCalls += 1;
        return {
          UnprocessedItems: {
            "VF-Dev-Test": [{ DeleteRequest: { Key: { id: { S: "1" } } } }],
          },
        };
      }
      throw new Error(`Unexpected command ${cmd.constructor.name}`);
    }) as DynamoDBClient["send"];
    const fakeDynamo = { send } as DynamoDBClient;

    await assert.rejects(
      () => emptyDevTable(fakeDynamo, "VF-Dev-Test", { retryDelayMs: 0 }),
      /10 attempts/i,
    );
    assert.equal(batchCalls, 10);
  });
  it("identifies stale ephemeral E2E users older than 1 hour", () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    const oldDate = new Date(now - 61 * 60 * 1000);
    const freshDate = new Date(now - 10 * 60 * 1000);

    assert.equal(EPHEMERAL_E2E_EMAIL.test("e2e-pitch-a1b2c3d4@example.com"), true);
    assert.equal(EPHEMERAL_E2E_EMAIL.test("owner@example.com"), false);
    assert.equal(isStaleEphemeralE2eUser("e2e-admin-deadbeef@example.com", oldDate, now), true);
    assert.equal(isStaleEphemeralE2eUser("e2e-admin-deadbeef@example.com", freshDate, now), false);
    assert.equal(isStaleEphemeralE2eUser("owner@example.com", oldDate, now), false);
  });
});

describe("admin and drive script hygiene", () => {
  it("validateAdminPassword rejects padded or short passwords without echoing the value", () => {
    const padded = " padded-password1A";
    const trailing = "GoodPassword1 ";
    const short = "Short1Aaaaa";
    const valid = "StrongPass123!";

    assert.equal(validateAdminPassword(valid), valid);

    for (const bad of [padded, trailing, short, "alllowercase123", "ALLUPPERCASE123", "NoDigitsHereAA"]) {
      assert.throws(
        () => validateAdminPassword(bad),
        (err: Error) => {
          assert.equal(err.message.includes(bad), false, "error message must never echo the password");
          return true;
        },
      );
    }
  });

  it("createAdminUser deletes the created user if group assignment fails", async () => {
    const called: string[] = [];
    const send: CognitoIdentityProviderClient["send"] = (async (cmd: object) => {
      const name = cmd.constructor.name;
      called.push(name);
      if (name === "AdminAddUserToGroupCommand") {
        throw new Error("group assignment failed");
      }
      return {};
    }) as CognitoIdentityProviderClient["send"];
    const fakeCognito = { send } as CognitoIdentityProviderClient;

    await assert.rejects(
      () =>
        createAdminUser(fakeCognito, {
          userPoolId: "eu-west-1_test",
          email: "owner@example.com",
          password: "StrongPassword1",
        }),
      /group assignment failed/,
    );
    assert.deepEqual(called, [
      "AdminCreateUserCommand",
      "AdminSetUserPasswordCommand",
      "AdminAddUserToGroupCommand",
      "AdminDeleteUserCommand",
    ]);
  });

  it("storeDriveRefreshToken creates the secret when PutSecretValue reports ResourceNotFoundException", async () => {
    const called: string[] = [];
    const send: SecretsManagerClient["send"] = (async (cmd: object) => {
      const name = cmd.constructor.name;
      called.push(name);
      if (name === "PutSecretValueCommand") {
        const err = new Error("not found");
        err.name = "ResourceNotFoundException";
        throw err;
      }
      return {};
    }) as SecretsManagerClient["send"];
    const fakeSm = { send } as SecretsManagerClient;

    await storeDriveRefreshToken(fakeSm, "dev", "refresh-token-value-123");
    assert.deepEqual(called, ["PutSecretValueCommand", "CreateSecretCommand"]);
  });
});

describe("smoke-live helpers", () => {
  it("requires exactly one non-placeholder allowed email on live", () => {
    assert.equal(validateAllowedEmailsCount("owner@example.com"), true);
    assert.equal(validateAllowedEmailsCount(""), false);
    assert.equal(validateAllowedEmailsCount("a@example.com,b@example.com"), false);
    assert.equal(validateAllowedEmailsCount("unconfigured@example.com"), false);
    assert.equal(validateAllowedEmailsCount("UNCONFIGURED@EXAMPLE.COM"), false);
  });

  it("assertSmokeResults lists every failed check and passes when all succeed", () => {
    assert.doesNotThrow(() =>
      assertSmokeResults([
        { name: "a", ok: true },
        { name: "b", ok: true },
      ]),
    );
    assert.throws(
      () =>
        assertSmokeResults([
          { name: "a", ok: true },
          { name: "b", ok: false, detail: "x" },
          { name: "c", ok: false, detail: "y" },
        ]),
      /b[\s\S]*c/,
    );
  });

  it("runLiveSmoke fails closed on missing SSM parameter or placeholder email", async () => {
    await assert.rejects(
      () =>
        runLiveSmoke("live", {
          getParam: async (name) =>
            name === "/vf/live/auth/allowed-emails" ? "unconfigured@example.com" : null,
          countRunningWorkers: async () => 0,
          fetchFn: async () => ({ status: 200 }),
        }),
      /allowed-emails[\s\S]*channels\/api-url[\s\S]*pitches\/api-url[\s\S]*production\/api-url[\s\S]*insights\/api-url/,
    );
  });

  it("runLiveSmoke passes when all 4 APIs return 200/401 and 0 render workers are running, and fails when workers are active", async () => {
    const params: Record<string, string> = {
      "/vf/live/auth/allowed-emails": "owner@example.com",
      "/vf/live/channels/api-url": "https://channels.example.test",
      "/vf/live/pitches/api-url": "https://pitches.example.test",
      "/vf/live/production/api-url": "https://production.example.test",
      "/vf/live/insights/api-url": "https://insights.example.test",
    };
    const fetchFn = async (url: string) => ({
      status: url.endsWith("/health") ? 200 : 401,
    });

    await assert.doesNotReject(() =>
      runLiveSmoke("live", {
        getParam: async (name) => params[name] ?? null,
        countRunningWorkers: async () => 0,
        fetchFn,
      }),
    );

    await assert.rejects(
      () =>
        runLiveSmoke("live", {
          getParam: async (name) => params[name] ?? null,
          countRunningWorkers: async () => 1,
          fetchFn,
        }),
      /ec2:render-workers/,
    );
  });
});

describe("bootstrap-ci template", () => {
  it("builds OIDC roles scoped to dev and production environments", () => {
    const template = buildBootstrapTemplate({
      repo: "BenyHanonove/video-farm",
      accountId: "123456789012",
      createOidcProvider: true,
    });
    const text = JSON.stringify(template);
    assert.match(text, /repo:BenyHanonove\/video-farm:environment:dev/);
    assert.match(text, /repo:BenyHanonove\/video-farm:environment:production/);
    assert.match(text, /gha-vf-dev/);
    assert.match(text, /gha-vf-live/);
    assert.match(text, /GitHubOidcProvider/);
    assert.equal("CiPermissionsBoundary" in template.Resources, true);
    assert.equal("BoundaryPolicyArn" in template.Outputs, true);
  });

  it("omits OIDC provider when reusing an existing one", () => {
    const template = buildBootstrapTemplate({
      repo: "BenyHanonove/video-farm",
      accountId: "123456789012",
      createOidcProvider: false,
    });
    assert.equal("GitHubOidcProvider" in template.Resources, false);
  });

  it("retains the OIDC provider resource on deletion", () => {
    const template = buildBootstrapTemplate({
      repo: "BenyHanonove/video-farm",
      accountId: "123456789012",
      createOidcProvider: true,
    });
    assert.equal(template.Resources.GitHubOidcProvider?.DeletionPolicy, "Retain");
  });

  it("decides OIDC provider ownership without removing stack-owned providers", () => {
    assert.deepEqual(
      decideOidcOwnership({
        stackTemplate: '{"Resources":{"GitHubOidcProvider":{}}}',
        providerExists: true,
      }),
      { createOidcProvider: true },
    );
    assert.deepEqual(
      decideOidcOwnership({ stackTemplate: undefined, providerExists: true }),
      { createOidcProvider: false },
    );
    assert.deepEqual(
      decideOidcOwnership({ stackTemplate: undefined, providerExists: false }),
      { createOidcProvider: true },
    );
    assert.deepEqual(
      decideOidcOwnership({
        stackTemplate: '{"Resources":{"DevDeployRole":{}}}',
        providerExists: true,
      }),
      { createOidcProvider: false },
    );
  });

  it("embeds immutable GitHub OIDC owner and repo IDs into role trust policies", () => {
    const template = buildBootstrapTemplate({
      repo: "BenyHanonove/video-farm",
      accountId: "123456789012",
      createOidcProvider: true,
      ownerId: "103994462",
      repoId: "1507222668",
    });
    const text = JSON.stringify(template);
    assert.match(text, /repo:BenyHanonove@103994462\/video-farm@1507222668:environment:dev/);
    assert.match(text, /repo:BenyHanonove@103994462\/video-farm@1507222668:environment:production/);
    assert.match(text, /BenyHanonove\/video-farm\/\.github\/workflows\/deploy\.yml@refs\/heads\/main/);
  });
});

describe("vf CLI helpers", () => {
  it("detects expired or near-expiry cached tokens", () => {
    const now = 1_000_000;
    assert.equal(isTokenExpired(now + 120_000, now), false);
    assert.equal(isTokenExpired(now + 30_000, now), true);
    assert.equal(isTokenExpired(now - 1_000, now), true);
  });

  it("parses login and call flags cleanly", () => {
    const parsed = parseCliArgs(["call", "POST", "/channels", "{\"name\":\"Space\"}", "--stage", "dev", "--service", "channels"]);
    assert.equal(parsed.command, "call");
    assert.equal(parsed.stage, "dev");
    assert.equal(parsed.service, "channels");
    assert.deepEqual(parsed.positionals, ["POST", "/channels", "{\"name\":\"Space\"}"]);
  });
});
