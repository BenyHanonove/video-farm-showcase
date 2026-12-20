// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// CI IAM policy and input validation helpers under test
import {
  assertValidAccountId,
  assertValidRepo,
  buildTrustPolicy,
} from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";

describe("CI bootstrap input validation", () => {
  it("assertValidRepo accepts valid owner/repo and rejects wildcards, paths, blanks, and newlines", () => {
    assert.equal(assertValidRepo("BenyHanonove/video-farm"), "BenyHanonove/video-farm");

    for (const bad of ["owner/*", "owner", "a/b/c", "", undefined, "owner/repo\n"]) {
      assert.throws(() => assertValidRepo(bad), /GITHUB_REPO/);
    }
  });

  it("assertValidAccountId accepts 12 digits and rejects malformed values", () => {
    assert.equal(assertValidAccountId("123456789012"), "123456789012");

    for (const bad of ["12345678901", "1234567890123", "12345678901a", "", undefined]) {
      assert.throws(() => assertValidAccountId(bad), /AWS_ACCOUNT_ID/);
    }
  });
});

describe("CI trust policy builder", () => {
  it("pins production trust policy with StringEquals on aud, sub, and job_workflow_ref without StringLike", () => {
    const policy = buildTrustPolicy({
      providerArn: "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com",
      repo: "BenyHanonove/video-farm",
      environment: "production",
      workflowFile: "deploy.yml",
    });

    assert.equal(policy.Version, "2012-10-17");
    assert.equal(policy.Statement.length, 1);
    assert.equal(JSON.stringify(policy).includes("StringLike"), false);

    const stmt = policy.Statement[0]!;
    assert.equal(stmt.Effect, "Allow");
    assert.equal(stmt.Action, "sts:AssumeRoleWithWebIdentity");
    assert.deepEqual(stmt.Condition?.StringEquals, {
      "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
      "token.actions.githubusercontent.com:sub": "repo:BenyHanonove/video-farm:environment:production",
      "token.actions.githubusercontent.com:job_workflow_ref":
        "BenyHanonove/video-farm/.github/workflows/deploy.yml@refs/heads/main",
    });
  });

  it("scopes dev trust policy sub to environment:dev", () => {
    const policy = buildTrustPolicy({
      providerArn: { Ref: "GitHubOidcProvider" },
      repo: "BenyHanonove/video-farm",
      environment: "dev",
      workflowFile: "deploy.yml",
    });

    const stmt = policy.Statement[0]!;
    const sub = stmt.Condition?.StringEquals?.["token.actions.githubusercontent.com:sub"];
    assert.equal(sub, "repo:BenyHanonove/video-farm:environment:dev");
    assert.equal(JSON.stringify(policy).includes("StringLike"), false);
  });
});
