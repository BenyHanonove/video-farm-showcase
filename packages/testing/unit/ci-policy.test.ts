// Node built-in test runner, assertions, and filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// CI IAM policy and input validation helpers under test
import {
  BOOTSTRAP_ROLE_NAME,
  BOUNDARY_POLICY_NAME,
  CI_ROLE_NAMES,
  assertValidAccountId,
  assertValidGitHubNumericId,
  assertValidRepo,
  boundaryArn,
  buildBootstrapRoleStatements,
  buildBootstrapTrustPolicy,
  buildDeployStatements,
  buildPermissionsBoundary,
  buildTrustPolicy,
  formatRepoSubjectPrefix,
  isStackNotFoundError,
  type IamPolicyStatement,
} from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";
import { buildBootstrapTemplate, buildBoundariesTemplate } from "@vf/scripts/bootstrapCi/src/template.utils";
import { SERVICE_NAMES } from "@vf/shared";
import type { JsonObject, JsonValue } from "@vf/shared/json/index";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..", "..");

const ACCOUNT_ID = "123456789012";
const REGION = "eu-west-1";

// The nine services, plus production until legacy references are retired
const DEPLOYED_SERVICES = [...SERVICE_NAMES, "production"];
const ALL_BOUNDARY_ARNS = [
  boundaryArn(ACCOUNT_ID),
  ...SERVICE_NAMES.map((svc) => `arn:aws:iam::${ACCOUNT_ID}:policy/vf-boundary-${svc}`),
];

const FORBIDDEN_WILDCARD_ACTIONS = new Set([
  "*",
  "iam:*",
  "s3:*",
  "ssm:*",
  "secretsmanager:*",
  "dynamodb:*",
  "lambda:*",
  "sqs:*",
  "events:*",
  "states:*",
  "logs:*",
  "sns:*",
  "cloudformation:*",
  "ec2:*",
]);

function toList(value: string | string[] | undefined): string[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

// Find Allow statements with wildcard Resource and any service-wildcard action
function findWildcardRisks(statements: IamPolicyStatement[]): IamPolicyStatement[] {
  return statements.filter((stmt) => {
    if (stmt.Effect !== "Allow") return false;
    const resources = toList(stmt.Resource);
    if (!resources.includes("*")) return false;
    const actions = toList(stmt.Action);
    return actions.some((action) => FORBIDDEN_WILDCARD_ACTIONS.has(action) || action.endsWith(":*"));
  });
}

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

  it("assertValidGitHubNumericId accepts digits only and rejects malformed values", () => {
    assert.equal(assertValidGitHubNumericId("GITHUB_OWNER_ID", "103994462"), "103994462");

    for (const bad of ["", "abc", "103994462\n", "123-456", undefined]) {
      assert.throws(() => assertValidGitHubNumericId("GITHUB_OWNER_ID", bad), /GITHUB_OWNER_ID/);
    }
    assert.throws(() => assertValidGitHubNumericId("GITHUB_REPO_ID", undefined), /GITHUB_REPO_ID/);
  });

  it("formatRepoSubjectPrefix formats legacy and immutable subjects and rejects partial IDs", () => {
    assert.equal(
      formatRepoSubjectPrefix("BenyHanonove/video-farm"),
      "repo:BenyHanonove/video-farm",
    );
    assert.equal(
      formatRepoSubjectPrefix("BenyHanonove/video-farm", "103994462", "1507222668"),
      "repo:BenyHanonove@103994462/video-farm@1507222668",
    );
    assert.throws(
      () => formatRepoSubjectPrefix("BenyHanonove/video-farm", "103994462", undefined),
      /GITHUB_OWNER_ID and GITHUB_REPO_ID/,
    );
    assert.throws(
      () => formatRepoSubjectPrefix("BenyHanonove/video-farm", undefined, "1507222668"),
      /GITHUB_OWNER_ID and GITHUB_REPO_ID/,
    );
  });

  it("isStackNotFoundError matches only CloudFormation missing-stack ValidationError", () => {
    const missing = new Error("Stack with id vf-ci-bootstrap does not exist");
    missing.name = "ValidationError";
    assert.equal(isStackNotFoundError(missing), true);

    const otherValidation = new Error("Rate exceeded");
    otherValidation.name = "ValidationError";
    assert.equal(isStackNotFoundError(otherValidation), false);

    const networkErr = new Error("socket hang up");
    assert.equal(isStackNotFoundError(networkErr), false);

    assert.equal(isStackNotFoundError(undefined), false);
  });
});

describe("CI trust policy builder", () => {
  it("pins production trust policy with StringEquals on aud, sub, and job_workflow_ref without StringLike", () => {
    const policy = buildTrustPolicy({
      providerArn: `arn:aws:iam::${ACCOUNT_ID}:oidc-provider/token.actions.githubusercontent.com`,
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

  it("pins immutable OIDC subject IDs with StringEquals while keeping job_workflow_ref name-based", () => {
    const policy = buildTrustPolicy({
      providerArn: { Ref: "GitHubOidcProvider" },
      repo: "BenyHanonove/video-farm",
      environment: "dev",
      workflowFile: "deploy.yml",
      ownerId: "103994462",
      repoId: "1507222668",
    });

    const stmt = policy.Statement[0]!;
    assert.equal(JSON.stringify(policy).includes("StringLike"), false);
    assert.deepEqual(stmt.Condition?.StringEquals, {
      "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
      "token.actions.githubusercontent.com:sub":
        "repo:BenyHanonove@103994462/video-farm@1507222668:environment:dev",
      "token.actions.githubusercontent.com:job_workflow_ref":
        "BenyHanonove/video-farm/.github/workflows/deploy.yml@refs/heads/main",
    });
  });
});

describe("CI deploy policy and permissions boundary", () => {
  it("exports expected role names and boundary ARN helper", () => {
    assert.equal(BOUNDARY_POLICY_NAME, "vf-ci-permissions-boundary");
    assert.deepEqual(CI_ROLE_NAMES, { dev: "gha-vf-dev", live: "gha-vf-live" });
    assert.equal(
      boundaryArn(ACCOUNT_ID),
      `arn:aws:iam::${ACCOUNT_ID}:policy/vf-ci-permissions-boundary`,
    );
  });

  for (const stage of ["dev", "live"] as const) {
    describe(`stage: ${stage}`, () => {
      it("no wildcard risks", () => {
        const statements = buildDeployStatements(ACCOUNT_ID, REGION, stage);
        assert.deepEqual(findWildcardRisks(statements), []);
      });

      it("role and policy creation require the permissions boundary", () => {
        const statements = buildDeployStatements(ACCOUNT_ID, REGION, stage);
        const roleMutationActions = [
          "iam:CreateRole",
          "iam:PutRolePolicy",
          "iam:AttachRolePolicy",
          "iam:PutRolePermissionsBoundary",
        ];

        for (const action of roleMutationActions) {
          const matching = statements.filter(
            (s) => s.Effect === "Allow" && toList(s.Action).includes(action),
          );
          assert.ok(matching.length > 0, `expected Allow statement for ${action}`);
          for (const stmt of matching) {
            assert.deepEqual(
              stmt.Condition?.StringEquals?.["iam:PermissionsBoundary"],
              ALL_BOUNDARY_ARNS,
              `${action} must require one of the known boundaries`,
            );
          }
        }

        for (const action of ["iam:CreatePolicy", "iam:CreatePolicyVersion"]) {
          const matching = statements.filter(
            (s) => s.Effect === "Allow" && toList(s.Action).includes(action),
          );
          assert.ok(matching.length > 0, `expected Allow statement for ${action}`);
          for (const stmt of matching) {
            const resources = toList(stmt.Resource);
            assert.ok(resources.length > 0);
            for (const res of resources) {
              assert.match(res, new RegExp(`^arn:aws:iam::${ACCOUNT_ID}:policy/vf-`));
            }
          }
        }
      });

      it("CI roles and boundary are protected by an explicit deny", () => {
        const statements = buildDeployStatements(ACCOUNT_ID, REGION, stage);
        const denies = statements.filter((s) => s.Effect === "Deny");

        const protectsCiRoles = denies.some(
          (s) =>
            toList(s.Action).includes("iam:*") &&
            toList(s.Resource).includes(`arn:aws:iam::${ACCOUNT_ID}:role/gha-vf-*`),
        );
        const protectsBoundary = denies.some(
          (s) =>
            toList(s.Action).includes("iam:*") &&
            toList(s.Resource).includes(boundaryArn(ACCOUNT_ID)) &&
            toList(s.Resource).includes(`arn:aws:iam::${ACCOUNT_ID}:policy/vf-boundary-*`),
        );
        const deniesBoundaryRemoval = denies.some(
          (s) =>
            toList(s.Action).includes("iam:DeleteRolePermissionsBoundary") &&
            toList(s.Resource).includes("*"),
        );

        assert.equal(protectsCiRoles, true, "must deny iam:* on role/gha-vf-*");
        assert.equal(protectsBoundary, true, "must deny iam:* on every permissions boundary policy");
        assert.equal(deniesBoundaryRemoval, true, "must deny iam:DeleteRolePermissionsBoundary");
        for (const stack of ["vf-ci-bootstrap", "vf-ci-boundaries"]) {
          const arn = `arn:aws:cloudformation:${REGION}:${ACCOUNT_ID}:stack/${stack}/*`;
          assert.ok(denies.some((s) => toList(s.Action).includes("cloudformation:*") && toList(s.Resource).includes(arn)), arn);
        }
      });

      it("PassRole is limited by PassedToService", () => {
        const statements = buildDeployStatements(ACCOUNT_ID, REGION, stage);
        const passRoleStmts = statements.filter(
          (s) => s.Effect === "Allow" && toList(s.Action).includes("iam:PassRole"),
        );
        assert.ok(passRoleStmts.length > 0, "expected Allow statement for iam:PassRole");
        const expectedServices = [
          "lambda.amazonaws.com",
          "states.amazonaws.com",
          "events.amazonaws.com",
          "scheduler.amazonaws.com",
          "ec2.amazonaws.com",
          "apigateway.amazonaws.com",
        ];

        for (const stmt of passRoleStmts) {
          const passedTo = toList(stmt.Condition?.StringEquals?.["iam:PassedToService"]);
          for (const svc of expectedServices) {
            assert.ok(passedTo.includes(svc), `PassRole missing service ${svc}`);
          }
          for (const res of toList(stmt.Resource)) {
            assert.notEqual(res, "*", `PassRole must not allow wildcard resource`);
            assert.match(res, new RegExp(`^arn:aws:iam::${ACCOUNT_ID}:role/(vf-|sst-)`));
          }
        }
      });

      it("instance profile actions are allowed on vf-<stage>-* profiles", () => {
        const statements = buildDeployStatements(ACCOUNT_ID, REGION, stage);
        const requiredActions = [
          "iam:CreateInstanceProfile",
          "iam:AddRoleToInstanceProfile",
          "iam:DeleteInstanceProfile",
          "iam:RemoveRoleFromInstanceProfile",
          "iam:GetInstanceProfile",
        ];
        const expectedArn = `arn:aws:iam::${ACCOUNT_ID}:instance-profile/vf-${stage}-*`;
        const matching = statements.find(
          (s) =>
            s.Effect === "Allow" &&
            requiredActions.every((a) => toList(s.Action).includes(a)) &&
            toList(s.Resource).includes(expectedArn),
        );
        assert.ok(matching, `expected instance profile grant on ${expectedArn}`);
      });

      it("deploy statements contain no cloudformation or iam wildcard", () => {
        const statements = buildDeployStatements(ACCOUNT_ID, REGION, stage);
        const allows = statements.filter((s) => s.Effect === "Allow");
        for (const stmt of allows) {
          const actions = toList(stmt.Action);
          assert.equal(actions.includes("cloudformation:*"), false, "no Allow cloudformation:*");
          assert.equal(actions.includes("iam:*"), false, "no Allow iam:*");
        }
      });

      it("deploy roles cannot RunInstances, StartInstances or TerminateInstances", () => {
        const statements = buildDeployStatements(ACCOUNT_ID, REGION, stage);
        const allows = statements.filter((s) => s.Effect === "Allow");
        for (const stmt of allows) {
          const actions = toList(stmt.Action);
          assert.equal(actions.includes("ec2:RunInstances"), false);
          assert.equal(actions.includes("ec2:StartInstances"), false);
          assert.equal(actions.includes("ec2:TerminateInstances"), false);
          assert.equal(actions.includes("ec2:*"), false);
        }
      });

      it("UnscopedBudgetsIaC allows tagging actions without wildcard", () => {
        const statements = buildDeployStatements(ACCOUNT_ID, REGION, stage);
        const stmt = statements.find((s) => s.Sid === "UnscopedBudgetsIaC");
        assert.ok(stmt, `expected UnscopedBudgetsIaC statement in ${stage}`);
        const actions = toList(stmt.Action);
        assert.ok(actions.includes("budgets:ListTagsForResource"));
        assert.ok(actions.includes("budgets:TagResource"));
        assert.ok(actions.includes("budgets:UntagResource"));
        assert.equal(actions.includes("budgets:*"), false);
      });
    });
  }

  it("deploy roles may publish the render worker to their stage bucket", () => {
    for (const stage of ["dev", "live"] as const) {
      const s3 = buildDeployStatements(ACCOUNT_ID, REGION, stage).find((s) => s.Sid === "ScopedS3Buckets");
      assert.ok(toList(s3?.Action).includes("s3:PutObject"));
      assert.ok(toList(s3?.Resource).includes(`arn:aws:s3:::vf-${stage}-assets-${ACCOUNT_ID}/*`));
    }
  });

  it("deploy roles may change and remove the CORS block of an existing API", () => {
    for (const stage of ["dev", "live"] as const) {
      const api = buildDeployStatements(ACCOUNT_ID, REGION, stage).find((s) => s.Sid === "ScopedApiGatewayV2");
      for (const action of ["apigateway:PATCH", "apigateway:DELETE"]) assert.ok(toList(api?.Action).includes(action));
      assert.deepEqual(toList(api?.Resource), [`arn:aws:apigateway:${REGION}::/*`]);
    }
  });

  it("dev statements never reference live names", () => {
    const devText = JSON.stringify(buildDeployStatements(ACCOUNT_ID, REGION, "dev"));
    assert.equal(devText.includes("vf-live"), false, "dev policy must not reference vf-live");
    assert.equal(devText.includes("/vf/live"), false, "dev policy must not reference /vf/live");
  });

  it("dev role statements cover SST v4 vf-<svc>-dev-* function roles", () => {
    const devStatements = buildDeployStatements(ACCOUNT_ID, REGION, "dev");
    for (const sid of ["ScopedIamRoleMutations", "ScopedIamReadOnly", "ScopedIamPassRole"]) {
      const stmt = devStatements.find((s) => s.Sid === sid);
      assert.ok(stmt, `expected ${sid} statement in dev`);
      const resources = toList(stmt.Resource);
      assert.ok(
        resources.includes(`arn:aws:iam::${ACCOUNT_ID}:role/vf-dev-*`),
        `${sid} missing role/vf-dev-*`,
      );
      for (const svc of DEPLOYED_SERVICES) {
        assert.ok(
          resources.includes(`arn:aws:iam::${ACCOUNT_ID}:role/vf-${svc}-dev-*`),
          `${sid} missing role/vf-${svc}-dev-*`,
        );
      }
      assert.equal(
        resources.includes(`arn:aws:iam::${ACCOUNT_ID}:role/vf-*`),
        false,
        `${sid} must not use broad role/vf-* in dev`,
      );
    }
  });

  it("live role denies dev names", () => {
    const liveStatements = buildDeployStatements(ACCOUNT_ID, REGION, "live");
    const liveDeniesText = JSON.stringify(liveStatements.filter((s) => s.Effect === "Deny"));
    assert.ok(liveDeniesText.includes("vf-dev-*"), "live policy must deny vf-dev-*");
    assert.ok(liveDeniesText.includes("VF-Dev-*"), "live policy must deny VF-Dev-*");
    assert.ok(liveDeniesText.includes("/vf/dev/*"), "live policy must deny /vf/dev/*");
  });

  it("live role denies SST v4 dev role prefixes", () => {
    const liveStatements = buildDeployStatements(ACCOUNT_ID, REGION, "live");
    const deny = liveStatements.find((s) => s.Sid === "DenyDevResourcesInLive");
    assert.ok(deny, "expected DenyDevResourcesInLive statement in live");
    const resources = toList(deny.Resource);
    for (const svc of DEPLOYED_SERVICES) {
      assert.ok(
        resources.includes(`arn:aws:iam::${ACCOUNT_ID}:role/vf-${svc}-dev-*`),
        `DenyDevResourcesInLive missing role/vf-${svc}-dev-*`,
      );
    }
  });

  it("live role manages the functions and log groups of every service by prefix", () => {
    const live = buildDeployStatements(ACCOUNT_ID, REGION, "live");
    const resources = (sid: string) => toList(live.find((s) => s.Sid === sid)?.Resource);
    assert.deepEqual(
      resources("ScopedLambdaDeploy"),
      DEPLOYED_SERVICES.map((svc) => `arn:aws:lambda:${REGION}:${ACCOUNT_ID}:function:vf-${svc}-*`),
    );
    for (const svc of DEPLOYED_SERVICES) {
      const group = `arn:aws:logs:${REGION}:${ACCOUNT_ID}:log-group:/aws/lambda/vf-${svc}-*`;
      for (const arn of [group, `${group}:*`]) assert.ok(resources("ScopedCloudWatchLogs").includes(arn), arn);
    }
  });

  for (const stage of ["dev", "live"] as const) {
    it(`includes required Pulumi tagging and metadata actions in ${stage}`, () => {
      const statements = buildDeployStatements(ACCOUNT_ID, REGION, stage);
      const findActions = (sid: string): string[] => {
        const stmt = statements.find((s) => s.Sid === sid);
        assert.ok(stmt, `expected ${sid} statement in ${stage}`);
        return toList(stmt.Action);
      };

      for (const action of ["s3:PutObjectTagging", "s3:GetObjectTagging", "s3:DeleteObjectTagging"]) {
        assert.ok(findActions("ScopedS3Buckets").includes(action), `ScopedS3Buckets missing ${action}`);
      }
      assert.ok(
        findActions("UnscopedSsmDescribeParameters").includes("ssm:DescribeParameters"),
        "UnscopedSsmDescribeParameters missing ssm:DescribeParameters",
      );
      for (const action of ["lambda:TagResource", "lambda:UntagResource", "lambda:ListTags"]) {
        assert.ok(
          findActions("UnscopedLambdaEventSourceMappings").includes(action),
          `UnscopedLambdaEventSourceMappings missing ${action}`,
        );
      }
      assert.ok(
        findActions("ScopedSfnValidateDefinition").includes("states:ValidateStateMachineDefinition"),
        "ScopedSfnValidateDefinition missing states:ValidateStateMachineDefinition",
      );
      assert.ok(
        findActions("ScopedMessagingAndWorkflows").includes("states:ListStateMachineVersions"),
        "ScopedMessagingAndWorkflows missing states:ListStateMachineVersions",
      );
      for (const action of ["secretsmanager:GetResourcePolicy", "secretsmanager:ListSecretVersionIds"]) {
        assert.ok(findActions("ScopedSecretsManager").includes(action), `ScopedSecretsManager missing ${action}`);
      }
      for (const action of ["ec2:DescribeSecurityGroupRules", "ec2:DescribeTags"]) {
        assert.ok(
          findActions("UnscopedEc2LaunchTemplatesAndDescribe").includes(action),
          `UnscopedEc2LaunchTemplatesAndDescribe missing ${action}`,
        );
      }
      for (const action of [
        "logs:CreateLogDelivery",
        "logs:GetLogDelivery",
        "logs:UpdateLogDelivery",
        "logs:DeleteLogDelivery",
        "logs:ListLogDeliveries",
      ]) {
        assert.ok(
          findActions("UnscopedCloudWatchObservability").includes(action),
          `UnscopedCloudWatchObservability missing ${action}`,
        );
      }
      for (const action of ["iam:ListInstanceProfileTags", "iam:UntagInstanceProfile"]) {
        assert.ok(
          findActions("ScopedIamInstanceProfiles").includes(action),
          `ScopedIamInstanceProfiles missing ${action}`,
        );
      }
    });

    it(`supports EC2 VPC attribute reads and IAM role tagging without unsupported boundary condition in ${stage}`, () => {
      const statements = buildDeployStatements(ACCOUNT_ID, REGION, stage);
      const ec2Stmt = statements.find((s) => s.Sid === "UnscopedEc2LaunchTemplatesAndDescribe");
      assert.ok(ec2Stmt, `expected UnscopedEc2LaunchTemplatesAndDescribe in ${stage}`);
      assert.ok(
        toList(ec2Stmt.Action).includes("ec2:DescribeVpcAttribute"),
        "UnscopedEc2LaunchTemplatesAndDescribe missing ec2:DescribeVpcAttribute",
      );

      const roleMutations = statements.find((s) => s.Sid === "ScopedIamRoleMutations");
      assert.ok(roleMutations, `expected ScopedIamRoleMutations in ${stage}`);
      assert.equal(
        toList(roleMutations.Action).includes("iam:TagRole"),
        false,
        "iam:TagRole must not be conditioned on iam:PermissionsBoundary",
      );
      assert.equal(
        toList(roleMutations.Action).includes("iam:UntagRole"),
        false,
        "iam:UntagRole must not be conditioned on iam:PermissionsBoundary",
      );

      const roleTagging = statements.find((s) => s.Sid === "ScopedIamRoleTagging");
      assert.ok(roleTagging, `expected ScopedIamRoleTagging in ${stage}`);
      assert.deepEqual(toList(roleTagging.Action), ["iam:TagRole", "iam:UntagRole"]);
      assert.equal(
        roleTagging.Condition?.StringEquals?.["iam:PermissionsBoundary"],
        undefined,
        "ScopedIamRoleTagging must not require iam:PermissionsBoundary",
      );
      assert.ok(
        toList(roleTagging.Resource).includes(`arn:aws:iam::${ACCOUNT_ID}:role/sst-*`),
        "ScopedIamRoleTagging must cover role/sst-*",
      );
      if (stage === "dev") {
        assert.ok(
          toList(roleTagging.Resource).includes(`arn:aws:iam::${ACCOUNT_ID}:role/vf-production-dev-*`),
          "dev ScopedIamRoleTagging must cover vf-production-dev-*",
        );
        assert.equal(
          toList(roleTagging.Resource).includes(`arn:aws:iam::${ACCOUNT_ID}:role/vf-*`),
          false,
          "dev ScopedIamRoleTagging must not use broad role/vf-*",
        );
      } else {
        assert.ok(
          toList(roleTagging.Resource).includes(`arn:aws:iam::${ACCOUNT_ID}:role/vf-*`),
          "live ScopedIamRoleTagging must cover role/vf-*",
        );
      }

      const iamRead = statements.find((s) => s.Sid === "ScopedIamReadOnly");
      assert.ok(iamRead, `expected ScopedIamReadOnly in ${stage}`);
      assert.ok(
        toList(iamRead.Action).includes("iam:ListRoleTags"),
        "ScopedIamReadOnly missing iam:ListRoleTags",
      );
    });
  }

  it("covers all API Gateway and Step Functions log group prefixes in both stages", () => {
    const devLogs = toList(
      buildDeployStatements(ACCOUNT_ID, REGION, "dev").find((s) => s.Sid === "ScopedCloudWatchLogs")?.Resource,
    );
    for (const prefix of [
      "/aws/lambda/vf-dev-*",
      "/aws/vendedlogs/states/vf-dev-*",
      "/aws/apigateway/vf-dev-*",
      "/aws/vendedlogs/apigw/vf-dev-*",
    ]) {
      assert.ok(
        devLogs.includes(`arn:aws:logs:${REGION}:${ACCOUNT_ID}:log-group:${prefix}`),
        `dev ScopedCloudWatchLogs missing ${prefix}`,
      );
    }

    const liveLogs = toList(
      buildDeployStatements(ACCOUNT_ID, REGION, "live").find((s) => s.Sid === "ScopedCloudWatchLogs")?.Resource,
    );
    for (const prefix of [
      "/aws/vendedlogs/states/vf-*",
      "/aws/apigateway/vf-*",
      "/aws/vendedlogs/apigw/vf-*",
    ]) {
      assert.ok(
        liveLogs.includes(`arn:aws:logs:${REGION}:${ACCOUNT_ID}:log-group:${prefix}`),
        `live ScopedCloudWatchLogs missing ${prefix}`,
      );
    }

    const liveMessaging = toList(
      buildDeployStatements(ACCOUNT_ID, REGION, "live").find((s) => s.Sid === "ScopedMessagingAndWorkflows")?.Resource,
    );
    assert.ok(liveMessaging.includes(`arn:aws:events:${REGION}:${ACCOUNT_ID}:rule/vf-*`));
    assert.ok(liveMessaging.includes(`arn:aws:events:${REGION}:${ACCOUNT_ID}:rule/vf-*/*`));
  });

  it("boundary lets the render worker list and read the assets bucket for music", () => {
    const data = buildPermissionsBoundary(ACCOUNT_ID, REGION).Statement.find((s) => s.Sid === "AllowRuntimeDataAndMessaging");
    for (const action of ["s3:ListBucket", "s3:GetObject"]) assert.ok(toList(data?.Action).includes(action), action);
    assert.ok(toList(data?.Resource).includes(`arn:aws:s3:::vf-*-assets-${ACCOUNT_ID}`));
    assert.equal(data?.Condition, undefined);
  });

  it("boundary has no Secrets Manager access, because no Lambda uses it", () => {
    assert.equal(JSON.stringify(buildPermissionsBoundary(ACCOUNT_ID, REGION)).includes("secretsmanager"), false);
  });

  it("boundary denies iam except worker PassRole", () => {
    const boundary = buildPermissionsBoundary(ACCOUNT_ID, REGION);
    assert.equal(boundary.Version, "2012-10-17");

    const allows = boundary.Statement.filter((s) => s.Effect === "Allow");
    const denies = boundary.Statement.filter((s) => s.Effect === "Deny");

    const iamAllows = allows.filter((s) => toList(s.Action).some((a) => a.startsWith("iam:")));
    assert.equal(iamAllows.length, 1, "boundary should only allow one scoped iam:PassRole statement");
    assert.deepEqual(toList(iamAllows[0]!.Action), ["iam:PassRole"]);
    assert.deepEqual(toList(iamAllows[0]!.Resource), [
      `arn:aws:iam::${ACCOUNT_ID}:role/vf-*-render-worker-role`,
    ]);

    const deniesIam = denies.some((s) => toList(s.Action).includes("iam:*"));
    const deniesOrg = denies.some(
      (s) => toList(s.Action).includes("organizations:*") && toList(s.Action).includes("account:*"),
    );
    assert.equal(deniesIam, true, "boundary must deny iam:* outside worker PassRole");
    assert.equal(deniesOrg, true, "boundary must deny organizations:* and account:*");
  });

  it("boundary allows the render machine to start instances", () => {
    const fleet = buildPermissionsBoundary(ACCOUNT_ID, REGION).Statement.find((s) => s.Sid === "AllowRuntimeLogsMetricsAndFleet");
    assert.ok(fleet);
    assert.deepEqual(
      toList(fleet.Action).filter((a) => a.startsWith("ec2:")),
      ["ec2:DescribeInstances", "ec2:RunInstances", "ec2:StartInstances", "ec2:TerminateInstances", "ec2:CreateTags"],
    );
  });

  it("boundary allows vf-secrets and deploy statements never mention it", () => {
    const userSecrets = buildPermissionsBoundary(ACCOUNT_ID, REGION).Statement.filter((s) =>
      JSON.stringify(s).includes("vf-secrets"),
    );
    assert.deepEqual(userSecrets, [
      {
        Sid: "AllowRuntimeUserSecrets",
        Effect: "Allow",
        Action: ["ssm:GetParameter", "ssm:PutParameter", "ssm:DeleteParameter"],
        Resource: [`arn:aws:ssm:${REGION}:${ACCOUNT_ID}:parameter/vf-secrets/*`],
      },
    ]);

    // Neither by name nor through a wildcard SSM resource
    for (const stage of ["dev", "live"] as const) {
      const deploy = buildDeployStatements(ACCOUNT_ID, REGION, stage);
      assert.equal(JSON.stringify(deploy).includes("vf-secrets"), false);
      const ssmResources = deploy
        .filter((s) => s.Effect === "Allow" && toList(s.Action).some((a) => /^ssm:.*Parameters?(ByPath)?$/.test(a) && a !== "ssm:DescribeParameters"))
        .flatMap((s) => toList(s.Resource));
      assert.deepEqual(ssmResources, [
        `arn:aws:ssm:${REGION}:${ACCOUNT_ID}:parameter/vf/${stage}/*`,
        `arn:aws:ssm:${REGION}:${ACCOUNT_ID}:parameter/sst/*`,
      ]);
    }
  });

  it("docs/CI-IAM.md exists, contains required headings, and documents every wildcard-resource Allow statement by Sid", () => {
    const docPath = join(REPO_ROOT, "docs", "CI-IAM.md");
    assert.equal(existsSync(docPath), true, "docs/CI-IAM.md must exist");
    const doc = readFileSync(docPath, "utf8");

    for (const heading of [
      "## Design",
      "## Residual risks",
      "## Owner checklist",
      "## SST specifics to confirm",
      "## Recommendation",
    ]) {
      assert.ok(doc.includes(heading), `docs/CI-IAM.md missing heading "${heading}"`);
    }

    for (const stage of ["dev", "live"] as const) {
      const wildcardAllows = buildDeployStatements(ACCOUNT_ID, REGION, stage).filter(
        (s) => s.Effect === "Allow" && toList(s.Resource).includes("*"),
      );
      assert.ok(wildcardAllows.length > 0, `expected explicit wildcard-resource statements in ${stage}`);
      for (const stmt of wildcardAllows) {
        assert.ok(stmt.Sid, `every Resource: "*" Allow statement must have a Sid`);
        assert.ok(
          doc.includes(stmt.Sid),
          `docs/CI-IAM.md must document residual risk for Sid "${stmt.Sid}"`,
        );
      }
    }
  });

  it("splits bootstrap deploy policies into managed policies under AWS 6144-byte limit", () => {
    const tpl = buildBootstrapTemplate({
      repo: "BenyHanonove/video-farm",
      accountId: ACCOUNT_ID,
      createOidcProvider: true,
    });
    assert.ok(JSON.stringify(tpl).length <= 51_200, "CloudFormation refuses an inline template over 51200 bytes");
    const boundaries = buildBoundariesTemplate(ACCOUNT_ID);
    assert.ok(JSON.stringify(boundaries).length <= 51_200, "the boundaries template must fit inline too");
    const managedPolicies = Object.entries({ ...tpl.Resources, ...boundaries.Resources }).filter(
      ([, res]) => res.Type === "AWS::IAM::ManagedPolicy",
    );
    assert.ok(managedPolicies.length >= 3);
    for (const [id, res] of managedPolicies) {
      const props = res.Properties as { PolicyDocument: JsonObject };
      const size = JSON.stringify(props.PolicyDocument).length;
      assert.ok(size <= 6144, `${id} exceeds 6144 bytes (${size})`);
    }
    for (const roleId of ["DevDeployRole", "LiveDeployRole", "BootstrapRole"]) {
      const roleProps = tpl.Resources[roleId]!.Properties as {
        Policies?: JsonValue;
        ManagedPolicyArns?: JsonValue[];
      };
      assert.equal(roleProps.Policies, undefined, `${roleId} must not use inline policies`);
      assert.ok((roleProps.ManagedPolicyArns?.length ?? 0) >= 1, `${roleId} must attach managed policies`);
      assert.ok((roleProps.ManagedPolicyArns?.length ?? 0) <= 10, `${roleId} may attach at most 10 managed policies`);
    }
  });

  it("pins BootstrapRole trust policy to refs/heads/main and scopes permissions to vf-ci-bootstrap", () => {
    assert.equal(BOOTSTRAP_ROLE_NAME, "gha-vf-bootstrap");

    const trust = buildBootstrapTrustPolicy({
      providerArn: { Ref: "GitHubOidcProvider" },
      repo: "BenyHanonove/video-farm",
      workflowFile: "deploy.yml",
      ownerId: "103994462",
      repoId: "1507222668",
    });
    assert.equal(JSON.stringify(trust).includes("StringLike"), false);
    assert.deepEqual(trust.Statement[0]?.Condition?.StringEquals, {
      "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
      "token.actions.githubusercontent.com:sub":
        "repo:BenyHanonove@103994462/video-farm@1507222668:ref:refs/heads/main",
      "token.actions.githubusercontent.com:job_workflow_ref":
        "BenyHanonove/video-farm/.github/workflows/deploy.yml@refs/heads/main",
    });

    const stmts = buildBootstrapRoleStatements(ACCOUNT_ID, REGION);
    assert.deepEqual(findWildcardRisks(stmts), []);
    const iam = stmts.find((s) => s.Sid === "ManageBootstrapIamResources");
    assert.ok(toList(iam?.Resource).includes(`arn:aws:iam::${ACCOUNT_ID}:policy/vf-boundary-*`));
    const cfn = stmts.find((s) => s.Sid === "ManageBootstrapStack");
    assert.deepEqual(toList(cfn?.Resource), [
      `arn:aws:cloudformation:${REGION}:${ACCOUNT_ID}:stack/vf-ci-bootstrap/*`,
      `arn:aws:cloudformation:${REGION}:${ACCOUNT_ID}:stack/vf-ci-boundaries/*`,
    ]);
  });
});
