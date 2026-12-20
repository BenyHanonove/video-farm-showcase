// Shared JSON object type
import type { JsonObject } from "@vf/shared/json/index";

// Internal bootstrap constants, types, and IAM policy builders
import {
  OIDC_THUMBPRINT,
  OIDC_URL,
  REGION,
} from "@vf/scripts/bootstrapCi/src/consts/bootstrapCi.consts";
import {
  BOUNDARY_POLICY_NAME,
  CI_ROLE_NAMES,
  assertValidAccountId,
  assertValidRepo,
  buildDeployStatements,
  buildPermissionsBoundary,
  buildTrustPolicy,
} from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";
import type {
  BootstrapTemplateInput,
  CloudFormationTemplate,
} from "@vf/scripts/bootstrapCi/src/types/bootstrapCi.types";

const MAX_SESSION_DURATION_SECONDS = 3600;
const DEPLOY_WORKFLOW_FILE = "deploy.yml";

// Build idempotent CloudFormation template for GitHub OIDC provider, permissions boundary, and deploy roles
export function buildBootstrapTemplate(input: BootstrapTemplateInput): CloudFormationTemplate {
  const repo = assertValidRepo(input.repo);
  const accountId = assertValidAccountId(input.accountId);
  const providerArn = input.createOidcProvider
    ? { Ref: "GitHubOidcProvider" }
    : `arn:aws:iam::${accountId}:oidc-provider/token.actions.githubusercontent.com`;

  const resources: Record<string, JsonObject> = {
    CiPermissionsBoundary: {
      Type: "AWS::IAM::ManagedPolicy",
      Properties: {
        ManagedPolicyName: BOUNDARY_POLICY_NAME,
        Description: "Permissions boundary required on all workload IAM roles created by Video Farm CI",
        PolicyDocument: buildPermissionsBoundary(accountId, REGION),
      },
    },
    DevDeployRole: {
      Type: "AWS::IAM::Role",
      Properties: {
        RoleName: CI_ROLE_NAMES.dev,
        MaxSessionDuration: MAX_SESSION_DURATION_SECONDS,
        AssumeRolePolicyDocument: buildTrustPolicy({
          providerArn,
          repo,
          environment: "dev",
          workflowFile: DEPLOY_WORKFLOW_FILE,
        }),
        Policies: [
          {
            PolicyName: `${CI_ROLE_NAMES.dev}-deploy`,
            PolicyDocument: {
              Version: "2012-10-17",
              Statement: buildDeployStatements(accountId, REGION, "dev"),
            },
          },
        ],
      },
    },
    LiveDeployRole: {
      Type: "AWS::IAM::Role",
      Properties: {
        RoleName: CI_ROLE_NAMES.live,
        MaxSessionDuration: MAX_SESSION_DURATION_SECONDS,
        AssumeRolePolicyDocument: buildTrustPolicy({
          providerArn,
          repo,
          environment: "production",
          workflowFile: DEPLOY_WORKFLOW_FILE,
        }),
        Policies: [
          {
            PolicyName: `${CI_ROLE_NAMES.live}-deploy`,
            PolicyDocument: {
              Version: "2012-10-17",
              Statement: buildDeployStatements(accountId, REGION, "live"),
            },
          },
        ],
      },
    },
  };

  if (input.createOidcProvider) {
    resources.GitHubOidcProvider = {
      Type: "AWS::IAM::OIDCProvider",
      DeletionPolicy: "Retain",
      Properties: {
        Url: OIDC_URL,
        ClientIdList: ["sts.amazonaws.com"],
        ThumbprintList: [OIDC_THUMBPRINT],
      },
    };
  }

  return {
    AWSTemplateFormatVersion: "2010-09-09",
    Description: `Video Farm GitHub Actions OIDC bootstrap (${CI_ROLE_NAMES.dev} and ${CI_ROLE_NAMES.live})`,
    Resources: resources,
    Outputs: {
      DevRoleArn: { Value: { "Fn::GetAtt": ["DevDeployRole", "Arn"] } },
      LiveRoleArn: { Value: { "Fn::GetAtt": ["LiveDeployRole", "Arn"] } },
      BoundaryPolicyArn: { Value: { Ref: "CiPermissionsBoundary" } },
    },
  };
}
