// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Pipeline, bootstrap, and CLI helpers under test
import { isDevTableName, isDevBucketName, assertDevStage } from "@vf/testing/pipeline/cleanDev.script";
import { validateAllowedEmailsCount } from "@vf/testing/pipeline/smokeLive.script";
import { isTokenExpired, parseCliArgs } from "@vf/testing/cli/vf.cli";
import { buildBootstrapTemplate } from "@vf/scripts/bootstrapCi/index";
import { decideOidcOwnership } from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";

describe("clean-dev guards", () => {
  it("allows only VF-Dev-* tables and vf-dev-assets-* buckets", () => {
    assert.equal(isDevTableName("VF-Dev-Channel"), true);
    assert.equal(isDevTableName("VF-Channel"), false);
    assert.equal(isDevTableName("Other-Table"), false);

    assert.equal(isDevBucketName("vf-dev-assets-123456789012"), true);
    assert.equal(isDevBucketName("vf-live-assets-123456789012"), false);
  });

  it("refuses non-dev stages", () => {
    assert.doesNotThrow(() => assertDevStage("dev"));
    assert.throws(() => assertDevStage("live"), /dev/i);
    assert.throws(() => assertDevStage("prod"), /dev/i);
  });
});

describe("smoke-live helpers", () => {
  it("requires exactly one allowed email on live", () => {
    assert.equal(validateAllowedEmailsCount("owner@example.com"), true);
    assert.equal(validateAllowedEmailsCount(""), false);
    assert.equal(validateAllowedEmailsCount("a@example.com,b@example.com"), false);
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
