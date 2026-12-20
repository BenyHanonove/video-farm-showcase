// Node built-ins for script entry detection
import { fileURLToPath } from "node:url";

// External AWS CloudFormation and IAM SDK clients
import {
  CloudFormationClient,
  CreateStackCommand,
  DescribeStacksCommand,
  UpdateStackCommand,
  waitUntilStackCreateComplete,
  waitUntilStackUpdateComplete,
} from "@aws-sdk/client-cloudformation";
import { IAMClient, ListOpenIDConnectProvidersCommand } from "@aws-sdk/client-iam";

// Shared structured logger
import { EnvKey, logger } from "@vf/shared";
import type { JsonObject } from "@vf/shared/json/index";

const STACK_NAME = "vf-ci-bootstrap";
const REGION = process.env[EnvKey.AwsRegion] || "eu-west-1";
const OIDC_URL = "https://token.actions.githubusercontent.com";

export interface BootstrapTemplateInput {
  repo: string;
  accountId: string;
  createOidcProvider: boolean;
}

export interface CloudFormationTemplate {
  AWSTemplateFormatVersion: string;
  Description: string;
  Resources: Record<string, JsonObject>;
  Outputs: Record<string, JsonObject>;
}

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
          StringLike: { "token.actions.githubusercontent.com:sub": `repo:${input.repo}:environment:${environment}` },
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
        ThumbprintList: ["6938fd4d98bab03faadb97b34396831e3780aea1"],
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

// Check whether the GitHub OIDC provider already exists in this AWS account
async function oidcProviderExists(iam: IAMClient): Promise<boolean> {
  const res = await iam.send(new ListOpenIDConnectProvidersCommand({}));
  return (res.OpenIDConnectProviderList ?? []).some((p) =>
    p.Arn?.endsWith("oidc-provider/token.actions.githubusercontent.com"),
  );
}

// Deploy or update the vf-ci-bootstrap CloudFormation stack
async function main(): Promise<void> {
  const repo = process.env[EnvKey.GithubRepo];
  const accountId = process.env[EnvKey.AwsAccountId];
  if (!repo || !accountId) {
    process.stderr.write("Set GITHUB_REPO=<owner/repo> and AWS_ACCOUNT_ID=<12-digit id>.\n");
    process.exit(1);
  }

  const iam = new IAMClient({ region: REGION });
  const cfn = new CloudFormationClient({ region: REGION });
  const createOidcProvider = !(await oidcProviderExists(iam));
  const templateBody = JSON.stringify(buildBootstrapTemplate({ repo, accountId, createOidcProvider }));

  let exists = true;
  try {
    await cfn.send(new DescribeStacksCommand({ StackName: STACK_NAME }));
  } catch {
    exists = false;
  }

  if (exists) {
    await cfn.send(
      new UpdateStackCommand({
        StackName: STACK_NAME,
        TemplateBody: templateBody,
        Capabilities: ["CAPABILITY_NAMED_IAM"],
      }),
    );
    await waitUntilStackUpdateComplete({ client: cfn, maxWaitTime: 300 }, { StackName: STACK_NAME });
  } else {
    await cfn.send(
      new CreateStackCommand({
        StackName: STACK_NAME,
        TemplateBody: templateBody,
        Capabilities: ["CAPABILITY_NAMED_IAM"],
      }),
    );
    await waitUntilStackCreateComplete({ client: cfn, maxWaitTime: 300 }, { StackName: STACK_NAME });
  }

  const described = await cfn.send(new DescribeStacksCommand({ StackName: STACK_NAME }));
  const outputs = described.Stacks?.[0]?.Outputs ?? [];
  for (const out of outputs) {
    const varName = out.OutputKey === "DevRoleArn" ? "AWS_ROLE_DEV" : "AWS_ROLE_LIVE";
    process.stdout.write(`${varName}=${out.OutputValue}\n`);
  }
}

// CLI entry point
const isMain = process.argv[1] && fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("bootstrapCi.script")) {
  void (async () => {
    try {
      await main();
    } catch (err: unknown) {
      logger.error(err instanceof Error ? err : new Error(String(err)));
      process.exit(1);
    }
  })();
}
