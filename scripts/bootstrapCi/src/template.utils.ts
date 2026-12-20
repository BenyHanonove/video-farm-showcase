// Shared JSON object type
import type { JsonObject } from "@vf/shared/json/index";

// Internal bootstrap constants and types
import {
  OIDC_THUMBPRINT,
  OIDC_URL,
  REGION,
} from "@vf/scripts/bootstrapCi/src/consts/bootstrapCi.consts";
import type {
  BootstrapTemplateInput,
  CloudFormationTemplate,
} from "@vf/scripts/bootstrapCi/src/types/bootstrapCi.types";

// Build scoped IAM policy statements for GitHub Actions deploy roles
function buildDeployStatements(accountId: string, stage: "dev" | "live"): JsonObject[] {
  const ssmPrefix = stage === "dev" ? `/vf/dev/*` : `/vf/*`;
  const tablePrefix = stage === "dev" ? `VF-Dev-*` : `VF-*`;
  const bucketPrefix = stage === "dev" ? `vf-dev-*` : `vf-*`;
  const denyLive =
    stage === "dev"
      ? [
          {
            Sid: "DenyLiveResources",
            Effect: "Deny",
            Action: "*",
            Resource: [
              `arn:aws:ssm:${REGION}:${accountId}:parameter/vf/live/*`,
              `arn:aws:s3:::vf-live-*`,
              `arn:aws:s3:::vf-live-*/*`,
            ],
          },
        ]
      : [];

  return [
    {
      Sid: "DeployCoreAndServices",
      Effect: "Allow",
      Action: [
        "lambda:*",
        "apigateway:*",
        "cognito-idp:*",
        "s3:*",
        "events:*",
        "scheduler:*",
        "sqs:*",
        "states:*",
        "budgets:*",
        "sns:*",
        "logs:*",
        "cloudwatch:*",
        "ec2:*",
        "cloudformation:*",
        "sts:GetCallerIdentity",
      ],
      Resource: "*",
    },
    {
      Sid: "ScopedDynamoAndSsm",
      Effect: "Allow",
      Action: ["dynamodb:*", "ssm:*", "secretsmanager:*"],
      Resource: [
        `arn:aws:dynamodb:${REGION}:${accountId}:table/${tablePrefix}`,
        `arn:aws:ssm:${REGION}:${accountId}:parameter${ssmPrefix}`,
        `arn:aws:secretsmanager:${REGION}:${accountId}:secret:vf/${stage === "dev" ? "dev" : "*"}/*`,
      ],
    },
    {
      Sid: "ScopedIamRolesAndPolicies",
      Effect: "Allow",
      Action: ["iam:*"],
      Resource: [
        `arn:aws:iam::${accountId}:role/vf-*`,
        `arn:aws:iam::${accountId}:role/sst-*`,
        `arn:aws:iam::${accountId}:policy/vf-*`,
        `arn:aws:iam::${accountId}:policy/sst-*`,
      ],
    },
    {
      Sid: "ScopedBuckets",
      Effect: "Allow",
      Action: ["s3:*"],
      Resource: [`arn:aws:s3:::${bucketPrefix}`, `arn:aws:s3:::${bucketPrefix}/*`],
    },
    ...denyLive,
  ];
}

// Build idempotent CloudFormation template for GitHub OIDC provider and deploy roles
export function buildBootstrapTemplate(input: BootstrapTemplateInput): CloudFormationTemplate {
  const providerArn = input.createOidcProvider
    ? { Ref: "GitHubOidcProvider" }
    : `arn:aws:iam::${input.accountId}:oidc-provider/token.actions.githubusercontent.com`;

  const trustPolicy = (environment: string) => ({
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: { Federated: providerArn },
        Action: "sts:AssumeRoleWithWebIdentity",
        Condition: {
          StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
          StringLike: {
            "token.actions.githubusercontent.com:sub": `repo:${input.repo}:environment:${environment}`,
          },
        },
      },
    ],
  });

  const resources: Record<string, JsonObject> = {
    DevDeployRole: {
      Type: "AWS::IAM::Role",
      Properties: {
        RoleName: "vf-gha-dev",
        AssumeRolePolicyDocument: trustPolicy("dev"),
        Policies: [
          {
            PolicyName: "vf-gha-dev-deploy",
            PolicyDocument: {
              Version: "2012-10-17",
              Statement: buildDeployStatements(input.accountId, "dev"),
            },
          },
        ],
      },
    },
    LiveDeployRole: {
      Type: "AWS::IAM::Role",
      Properties: {
        RoleName: "vf-gha-live",
        AssumeRolePolicyDocument: trustPolicy("production"),
        Policies: [
          {
            PolicyName: "vf-gha-live-deploy",
            PolicyDocument: {
              Version: "2012-10-17",
              Statement: buildDeployStatements(input.accountId, "live"),
            },
          },
        ],
      },
    },
  };

  if (input.createOidcProvider) {
    resources.GitHubOidcProvider = {
      Type: "AWS::IAM::OIDCProvider",
      Properties: {
        Url: OIDC_URL,
        ClientIdList: ["sts.amazonaws.com"],
        ThumbprintList: [OIDC_THUMBPRINT],
      },
    };
  }

  return {
    AWSTemplateFormatVersion: "2010-09-09",
    Description: "Video Farm GitHub Actions OIDC bootstrap (vf-gha-dev and vf-gha-live)",
    Resources: resources,
    Outputs: {
      DevRoleArn: { Value: { "Fn::GetAtt": ["DevDeployRole", "Arn"] } },
      LiveRoleArn: { Value: { "Fn::GetAtt": ["LiveDeployRole", "Arn"] } },
    },
  };
}
