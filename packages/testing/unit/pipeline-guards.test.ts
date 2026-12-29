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
  emptyDevBucket,
  resolveDevBuckets,
} from "@vf/testing/pipeline/cleanDev.script";
import { isTokenExpired, parseCliArgs } from "@vf/testing/cli/vf.cli";
import { buildBootstrapTemplate } from "@vf/scripts/bootstrapCi/index";
import { decideOidcOwnership } from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";
import { createAdminUser, validateAdminPassword } from "@vf/scripts/createAdmin/index";
import type { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import type { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import type { S3Client } from "@aws-sdk/client-s3";
import type { SSMClient } from "@aws-sdk/client-ssm";

describe("clean-dev guards", () => {
  it("allows only VF-Dev-* tables and the exact dev buckets of the account", () => {
    assert.equal(isDevTableName("VF-Dev-Channel"), true);
    assert.equal(isDevTableName("VF-Channel"), false);
    assert.equal(isDevTableName("Other-Table"), false);

    assert.equal(isDevBucketName("vf-dev-assets-123456789012", "123456789012"), true);
    assert.equal(isDevBucketName("vf-dev-assets-999999999999", "123456789012"), false);
    assert.equal(isDevBucketName("vf-dev-assets-123456789012-evil", "123456789012"), false);
    assert.equal(isDevBucketName("vf-live-assets-123456789012", "123456789012"), false);
    for (const service of ["pitches", "videos", "render"]) {
      assert.equal(isDevBucketName(`vf-dev-${service}-assets-123456789012`, "123456789012"), true);
      assert.equal(isDevBucketName(`vf-live-${service}-assets-123456789012`, "123456789012"), false);
    }
    assert.equal(isDevBucketName("vf-dev-other-assets-123456789012", "123456789012"), false);
  });

  it("keeps the published render worker and the music when emptying a dev bucket", async () => {
    const deleted: string[] = [];
    const s3 = {
      send: async (cmd: { input: { Delete?: { Objects: { Key: string }[] } } }) => {
        if (cmd.input.Delete) deleted.push(...cmd.input.Delete.Objects.map((o) => o.Key));
        return { Contents: [{ Key: "work/a" }, { Key: "worker/main.mjs" }, { Key: "music/a.mp3" }] };
      },
    } as object as S3Client;
    await emptyDevBucket(s3, "vf-dev-render-assets-123456789012", "123456789012");
    assert.deepEqual(deleted, ["work/a"]);
  });

  it("finds the bucket of core and of every service that owns one, skipping those not deployed", async () => {
    const ssm = {
      send: async ({ input: { Name } }: { input: { Name: string } }) => {
        if (Name.includes("/videos/")) throw Object.assign(new Error("missing"), { name: "ParameterNotFound" });
        return { Parameter: { Value: `bucket of ${Name}`, ARN: `arn:aws:ssm:eu-west-1:123456789012:parameter${Name}` } };
      },
    } as object as SSMClient;
    assert.deepEqual(await resolveDevBuckets(ssm), [
      { bucket: "bucket of /vf/dev/assets/bucket", accountId: "123456789012" },
      { bucket: "bucket of /vf/dev/pitches/assets/bucket", accountId: "123456789012" },
      { bucket: "bucket of /vf/dev/render/assets/bucket", accountId: "123456789012" },
    ]);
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

describe("admin script hygiene", () => {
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
    assert.equal("CiPermissionsBoundary" in template.Resources, false);
    assert.equal("BoundaryPolicyArn" in template.Outputs, false);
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
