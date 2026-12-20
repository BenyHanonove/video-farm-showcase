// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Pipeline, bootstrap, and CLI helpers under test
import {
  isDevTableName,
  isDevBucketName,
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
import type { DynamoDBClient } from "@aws-sdk/client-dynamodb";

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
