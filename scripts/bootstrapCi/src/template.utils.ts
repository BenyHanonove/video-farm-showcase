// Shared service list and JSON object type
import { SERVICE_NAMES } from "@vf/shared";
import type { JsonObject } from "@vf/shared/json/index";

// Internal bootstrap constants, types, and IAM policy builders
import {
  OIDC_THUMBPRINT,
  OIDC_URL,
  REGION,
} from "@vf/scripts/bootstrapCi/src/consts/bootstrapCi.consts";
import {
  BOOTSTRAP_ROLE_NAME,
  BOUNDARY_POLICY_NAME,
  CI_ROLE_NAMES,
  assertValidAccountId,
  assertValidRepo,
  buildBootstrapRoleStatements,
  buildBootstrapTrustPolicy,
  buildDeployStatements,
  buildPermissionsBoundary,
  buildTrustPolicy,
} from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";
import { buildServiceBoundary } from "@vf/scripts/bootstrapCi/src/serviceBoundary.utils";
import type {
  IamPolicyStatement,
} from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";
import type {
  BootstrapTemplateInput,
  CloudFormationTemplate,
} from "@vf/scripts/bootstrapCi/src/types/bootstrapCi.types";

const MAX_SESSION_DURATION_SECONDS = 3600;
const DEPLOY_WORKFLOW_FILE = "deploy.yml";
const MAX_MANAGED_POLICY_BYTES = 5500;

// Partition IAM statements into customer-managed policy chunks well below AWS's 6144-byte limit
function partitionStatements(statements: IamPolicyStatement[], maxBytes = MAX_MANAGED_POLICY_BYTES): IamPolicyStatement[][] {
  const chunks: IamPolicyStatement[][] = [];
  let current: IamPolicyStatement[] = [];
  for (const stmt of statements) {
    const candidate = [...current, stmt];
    const size = JSON.stringify({ Version: "2012-10-17", Statement: candidate }).length;
    if (current.length > 0 && size > maxBytes) {
      chunks.push(current);
      current = [stmt];
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

// Build idempotent CloudFormation template for GitHub OIDC provider, permissions boundary, and deploy roles
export function buildBootstrapTemplate(input: BootstrapTemplateInput): CloudFormationTemplate {
  const repo = assertValidRepo(input.repo);
  const accountId = assertValidAccountId(input.accountId);
  const providerArn = input.createOidcProvider
    ? { Ref: "GitHubOidcProvider" }
    : `arn:aws:iam::${accountId}:oidc-provider/token.actions.githubusercontent.com`;

  const devChunks = partitionStatements(buildDeployStatements(accountId, REGION, "dev"));
  const liveChunks = partitionStatements(buildDeployStatements(accountId, REGION, "live"));
  const bootstrapChunks = partitionStatements(buildBootstrapRoleStatements(accountId, REGION));

  const devManagedRefs = devChunks.map((_, i) => ({ Ref: `DevDeployPolicy${i + 1}` }));
  const liveManagedRefs = liveChunks.map((_, i) => ({ Ref: `LiveDeployPolicy${i + 1}` }));
  const bootstrapManagedRefs = bootstrapChunks.map((_, i) => ({ Ref: `BootstrapPolicy${i + 1}` }));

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
          ownerId: input.ownerId,
          repoId: input.repoId,
        }),
        ManagedPolicyArns: devManagedRefs,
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
          ownerId: input.ownerId,
          repoId: input.repoId,
        }),
        ManagedPolicyArns: liveManagedRefs,
      },
    },
    BootstrapRole: {
      Type: "AWS::IAM::Role",
      Properties: {
        RoleName: BOOTSTRAP_ROLE_NAME,
        MaxSessionDuration: MAX_SESSION_DURATION_SECONDS,
        AssumeRolePolicyDocument: buildBootstrapTrustPolicy({
          providerArn,
          repo,
          workflowFile: DEPLOY_WORKFLOW_FILE,
          ownerId: input.ownerId,
          repoId: input.repoId,
        }),
        ManagedPolicyArns: bootstrapManagedRefs,
      },
    },
  };

  for (let i = 0; i < devChunks.length; i += 1) {
    resources[`DevDeployPolicy${i + 1}`] = {
      Type: "AWS::IAM::ManagedPolicy",
      Properties: {
        ManagedPolicyName: `${CI_ROLE_NAMES.dev}-deploy-${i + 1}`,
        PolicyDocument: {
          Version: "2012-10-17",
          Statement: devChunks[i]!,
        },
      },
    };
  }

  for (let i = 0; i < liveChunks.length; i += 1) {
    resources[`LiveDeployPolicy${i + 1}`] = {
      Type: "AWS::IAM::ManagedPolicy",
      Properties: {
        ManagedPolicyName: `${CI_ROLE_NAMES.live}-deploy-${i + 1}`,
        PolicyDocument: {
          Version: "2012-10-17",
          Statement: liveChunks[i]!,
        },
      },
    };
  }

  for (let i = 0; i < bootstrapChunks.length; i += 1) {
    resources[`BootstrapPolicy${i + 1}`] = {
      Type: "AWS::IAM::ManagedPolicy",
      Properties: {
        ManagedPolicyName: `${BOOTSTRAP_ROLE_NAME}-policy-${i + 1}`,
        PolicyDocument: {
          Version: "2012-10-17",
          Statement: bootstrapChunks[i]!,
        },
      },
    };
  }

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
      BootstrapRoleArn: { Value: { "Fn::GetAtt": ["BootstrapRole", "Arn"] } },
      BoundaryPolicyArn: { Value: { Ref: "CiPermissionsBoundary" } },
    },
  };
}

// Build the template of the second stack, one boundary per service; both together exceed the inline template limit
export function buildBoundariesTemplate(accountId: string): CloudFormationTemplate {
  const resources: Record<string, JsonObject> = {};
  const outputs: Record<string, JsonObject> = {};
  for (const service of SERVICE_NAMES) {
    const logicalId = `ServiceBoundary${service.charAt(0).toUpperCase()}${service.slice(1)}`;
    resources[logicalId] = {
      Type: "AWS::IAM::ManagedPolicy",
      Properties: {
        ManagedPolicyName: `vf-boundary-${service}`,
        Description: `Permissions boundary of the Video Farm ${service} service`,
        PolicyDocument: buildServiceBoundary(accountId, REGION, service),
      },
    };
    outputs[`${logicalId}Arn`] = { Value: { Ref: logicalId } };
  }
  return {
    AWSTemplateFormatVersion: "2010-09-09",
    Description: "Video Farm permissions boundary per service",
    Resources: resources,
    Outputs: outputs,
  };
}
