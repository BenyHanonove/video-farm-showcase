// Validation regexes for GitHub repository slug, numeric IDs, and 12-digit AWS account ID
const GITHUB_REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const GITHUB_NUMERIC_ID_PATTERN = /^\d+$/;
const AWS_ACCOUNT_ID_PATTERN = /^\d{12}$/;

// CI permissions boundary and role name constants (decision D3)
export const BOUNDARY_POLICY_NAME = "vf-ci-permissions-boundary";
export const CI_ROLE_NAMES = { dev: "gha-vf-dev", live: "gha-vf-live" } as const;
export const BOOTSTRAP_ROLE_NAME = "gha-vf-bootstrap";

// Allowed GitHub Actions deployment environments and stages
export type CiEnvironment = "dev" | "production";
export type CiStage = "dev" | "live";

// SST v4 service names that produce vf-<svc>-dev-* IAM role names
const DEV_SERVICES = ["core", "channels", "pitches", "production", "insights"] as const;

// Strict IAM policy JSON shapes (JsonObject-compatible without unknown/any)
export type IamConditionMap = {
  [operator: string]: {
    [key: string]: string | string[];
  };
};

export type IamPolicyStatement = {
  Sid?: string;
  Effect: "Allow" | "Deny";
  Principal?: { Federated: string | { Ref: string } };
  Action: string | string[];
  Resource?: string | string[];
  NotResource?: string | string[];
  Condition?: IamConditionMap;
};

export type IamPolicyDocument = {
  Version: "2012-10-17";
  Statement: IamPolicyStatement[];
};

export type TrustPolicyInput = {
  providerArn: string | { Ref: string };
  repo: string;
  environment: CiEnvironment;
  workflowFile: string;
  ownerId?: string;
  repoId?: string;
};

// AWS service principals that CI roles may pass workload IAM roles to
const ALLOWED_PASS_ROLE_SERVICES = [
  "lambda.amazonaws.com",
  "states.amazonaws.com",
  "events.amazonaws.com",
  "scheduler.amazonaws.com",
  "ec2.amazonaws.com",
  "apigateway.amazonaws.com",
];

export type OidcOwnershipInput = {
  stackTemplate: string | undefined;
  providerExists: boolean;
};

// Decide whether the CloudFormation template should include GitHubOidcProvider without ever deleting a stack-owned one
export function decideOidcOwnership(input: OidcOwnershipInput): { createOidcProvider: boolean } {
  if (input.stackTemplate?.includes("GitHubOidcProvider")) {
    return { createOidcProvider: true };
  }
  if (input.providerExists) {
    return { createOidcProvider: false };
  }
  return { createOidcProvider: true };
}

// Return true only when CloudFormation reports that a stack does not exist
export function isStackNotFoundError(err: Error | undefined): boolean {
  return (
    err instanceof Error &&
    err.name === "ValidationError" &&
    err.message.includes("does not exist")
  );
}

// Validate GITHUB_REPO as owner/repo without wildcards or control characters
export function assertValidRepo(repo: string | undefined): string {
  if (!repo || !GITHUB_REPO_PATTERN.test(repo)) {
    throw new Error(
      "Invalid GITHUB_REPO: expected <owner>/<repo> with [A-Za-z0-9_.-] characters only.",
    );
  }
  return repo;
}

// Validate AWS_ACCOUNT_ID as an exact 12-digit string
export function assertValidAccountId(id: string | undefined): string {
  if (!id || !AWS_ACCOUNT_ID_PATTERN.test(id)) {
    throw new Error("Invalid AWS_ACCOUNT_ID: expected a 12-digit numeric AWS account ID.");
  }
  return id;
}

// Validate a GitHub numeric owner or repository ID
export function assertValidGitHubNumericId(
  label: "GITHUB_OWNER_ID" | "GITHUB_REPO_ID",
  id: string | undefined,
): string {
  if (!id || !GITHUB_NUMERIC_ID_PATTERN.test(id)) {
    throw new Error(`Invalid ${label}: expected a numeric GitHub ID.`);
  }
  return id;
}

// Format the GitHub OIDC sub prefix in legacy or immutable @ownerId/@repoId form
export function formatRepoSubjectPrefix(
  repo: string,
  ownerId?: string,
  repoId?: string,
): string {
  const validRepo = assertValidRepo(repo);
  if (ownerId === undefined && repoId === undefined) {
    return `repo:${validRepo}`;
  }
  if (ownerId === undefined || repoId === undefined) {
    throw new Error(
      "GITHUB_OWNER_ID and GITHUB_REPO_ID must both be set when using immutable OIDC subjects.",
    );
  }
  const validOwnerId = assertValidGitHubNumericId("GITHUB_OWNER_ID", ownerId);
  const validRepoId = assertValidGitHubNumericId("GITHUB_REPO_ID", repoId);
  const [owner, name] = validRepo.split("/");
  return `repo:${owner}@${validOwnerId}/${name}@${validRepoId}`;
}

// Construct the permissions boundary managed policy ARN for the target account
export function boundaryArn(accountId: string): string {
  const validAccountId = assertValidAccountId(accountId);
  return `arn:aws:iam::${validAccountId}:policy/${BOUNDARY_POLICY_NAME}`;
}

// Build a pinned GitHub OIDC trust policy using exact StringEquals conditions
export function buildTrustPolicy(input: TrustPolicyInput): IamPolicyDocument {
  const repo = assertValidRepo(input.repo);
  const subjectPrefix = formatRepoSubjectPrefix(repo, input.ownerId, input.repoId);
  return {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: { Federated: input.providerArn },
        Action: "sts:AssumeRoleWithWebIdentity",
        Condition: {
          StringEquals: {
            "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
            "token.actions.githubusercontent.com:sub": `${subjectPrefix}:environment:${input.environment}`,
            "token.actions.githubusercontent.com:job_workflow_ref": `${repo}/.github/workflows/${input.workflowFile}@refs/heads/main`,
          },
        },
      },
    ],
  };
}

// Build a pinned GitHub OIDC trust policy for automated vf-ci-bootstrap updates from refs/heads/main
export function buildBootstrapTrustPolicy(
  input: Omit<TrustPolicyInput, "environment">,
): IamPolicyDocument {
  const repo = assertValidRepo(input.repo);
  const subjectPrefix = formatRepoSubjectPrefix(repo, input.ownerId, input.repoId);
  return {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: { Federated: input.providerArn },
        Action: "sts:AssumeRoleWithWebIdentity",
        Condition: {
          StringEquals: {
            "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
            "token.actions.githubusercontent.com:sub": `${subjectPrefix}:ref:refs/heads/main`,
            "token.actions.githubusercontent.com:job_workflow_ref": `${repo}/.github/workflows/${input.workflowFile}@refs/heads/main`,
          },
        },
      },
    ],
  };
}

// Build scoped IAM statements allowing gha-vf-bootstrap to update only the vf-ci-bootstrap stack and its resources
export function buildBootstrapRoleStatements(
  accountId: string,
  region: string,
): IamPolicyStatement[] {
  const acct = assertValidAccountId(accountId);
  return [
    {
      Sid: "ManageBootstrapStack",
      Effect: "Allow",
      Action: [
        "cloudformation:DescribeStacks",
        "cloudformation:GetTemplate",
        "cloudformation:UpdateStack",
        "cloudformation:CreateStack",
      ],
      Resource: [`arn:aws:cloudformation:${region}:${acct}:stack/vf-ci-bootstrap/*`],
    },
    {
      Sid: "ListOidcProviders",
      Effect: "Allow",
      Action: ["iam:ListOpenIDConnectProviders"],
      Resource: "*",
    },
    {
      Sid: "ManageBootstrapIamResources",
      Effect: "Allow",
      Action: [
        "iam:GetOpenIDConnectProvider",
        "iam:GetRole",
        "iam:CreateRole",
        "iam:DeleteRole",
        "iam:PutRolePolicy",
        "iam:DeleteRolePolicy",
        "iam:AttachRolePolicy",
        "iam:DetachRolePolicy",
        "iam:UpdateAssumeRolePolicy",
        "iam:TagRole",
        "iam:UntagRole",
        "iam:ListRoleTags",
        "iam:ListRolePolicies",
        "iam:ListAttachedRolePolicies",
        "iam:GetPolicy",
        "iam:GetPolicyVersion",
        "iam:CreatePolicy",
        "iam:CreatePolicyVersion",
        "iam:DeletePolicy",
        "iam:DeletePolicyVersion",
        "iam:ListPolicyVersions",
        "iam:SetDefaultPolicyVersion",
        "iam:TagPolicy",
        "iam:UntagPolicy",
        "iam:ListPolicyTags",
      ],
      Resource: [
        `arn:aws:iam::${acct}:role/gha-vf-*`,
        `arn:aws:iam::${acct}:policy/gha-vf-*`,
        boundaryArn(acct),
        `arn:aws:iam::${acct}:oidc-provider/token.actions.githubusercontent.com`,
      ],
    },
  ];
}

// Build the permissions boundary attached to every workload role created by CI
export function buildPermissionsBoundary(accountId: string, region: string): IamPolicyDocument {
  const acct = assertValidAccountId(accountId);
  const workerRoleArn = `arn:aws:iam::${acct}:role/vf-*-render-worker-role`;

  return {
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "AllowRuntimeDataAndMessaging",
        Effect: "Allow",
        Action: [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan",
          "dynamodb:BatchGetItem",
          "dynamodb:BatchWriteItem",
          "dynamodb:ConditionCheckItem",
          "s3:GetObject",
          "s3:PutObject",
          "s3:DeleteObject",
          "s3:ListBucket",
          "s3:AbortMultipartUpload",
          "sqs:SendMessage",
          "sqs:ReceiveMessage",
          "sqs:DeleteMessage",
          "sqs:ChangeMessageVisibility",
          "sqs:GetQueueAttributes",
          "sns:Publish",
          "events:PutEvents",
          "states:StartExecution",
          "states:DescribeExecution",
          "lambda:InvokeFunction",
          "ssm:GetParameter",
          "ssm:GetParameters",
          "ssm:GetParametersByPath",
          "secretsmanager:GetSecretValue",
        ],
        Resource: [
          `arn:aws:dynamodb:${region}:${acct}:table/VF-*`,
          `arn:aws:dynamodb:${region}:${acct}:table/VF-*/index/*`,
          `arn:aws:s3:::vf-*-assets-${acct}`,
          `arn:aws:s3:::vf-*-assets-${acct}/*`,
          `arn:aws:sqs:${region}:${acct}:vf-*`,
          `arn:aws:sns:${region}:${acct}:vf-*`,
          `arn:aws:events:${region}:${acct}:event-bus/vf-*`,
          `arn:aws:states:${region}:${acct}:stateMachine:vf-*`,
          `arn:aws:states:${region}:${acct}:execution:vf-*:*`,
          `arn:aws:lambda:${region}:${acct}:function:vf-*`,
          `arn:aws:ssm:${region}:${acct}:parameter/vf/*`,
          `arn:aws:secretsmanager:${region}:${acct}:secret:vf/*`,
        ],
      },
      // User-owned provider keys: workload roles only, never the deploy roles
      {
        Sid: "AllowRuntimeUserSecrets",
        Effect: "Allow",
        Action: ["ssm:GetParameter", "ssm:PutParameter"],
        Resource: [`arn:aws:ssm:${region}:${acct}:parameter/vf-secrets/*`],
      },
      {
        Sid: "AllowRuntimeLogsMetricsAndFleet",
        Effect: "Allow",
        Action: [
          "logs:CreateLogGroup",
          "logs:CreateLogStream",
          "logs:PutLogEvents",
          "logs:CreateLogDelivery",
          "logs:GetLogDelivery",
          "logs:UpdateLogDelivery",
          "logs:DeleteLogDelivery",
          "logs:ListLogDeliveries",
          "logs:PutResourcePolicy",
          "logs:DescribeResourcePolicies",
          "logs:DescribeLogGroups",
          "cloudwatch:PutMetricData",
          "cloudwatch:GetMetricStatistics",
          "states:SendTaskSuccess",
          "states:SendTaskFailure",
          "states:SendTaskHeartbeat",
          "ec2:DescribeInstances",
          "ec2:RunInstances",
          "ec2:TerminateInstances",
          "ec2:CreateTags",
        ],
        Resource: "*",
      },
      {
        Sid: "AllowWorkerPassRole",
        Effect: "Allow",
        Action: ["iam:PassRole"],
        Resource: [workerRoleArn],
        Condition: {
          StringEquals: {
            "iam:PassedToService": "ec2.amazonaws.com",
          },
        },
      },
      {
        Sid: "DenyIamExceptWorkerPassRole",
        Effect: "Deny",
        Action: ["iam:*"],
        NotResource: workerRoleArn,
      },
      {
        Sid: "DenyWorkerRoleMutation",
        Effect: "Deny",
        Action: [
          "iam:PutRolePolicy",
          "iam:AttachRolePolicy",
          "iam:UpdateAssumeRolePolicy",
          "iam:DeleteRolePermissionsBoundary",
          "iam:PutRolePermissionsBoundary",
          "iam:DeleteRole",
        ],
        Resource: workerRoleArn,
      },
      {
        Sid: "DenyOrgAndAccount",
        Effect: "Deny",
        Action: ["organizations:*", "account:*"],
        Resource: "*",
      },
    ],
  };
}

// Build stage-scoped, least-privilege IAM deploy policy statements for CI roles
export function buildDeployStatements(
  accountId: string,
  region: string,
  stage: CiStage,
): IamPolicyStatement[] {
  const acct = assertValidAccountId(accountId);
  const boundary = boundaryArn(acct);
  const isDev = stage === "dev";

  const lambdaArns = isDev
    ? [`arn:aws:lambda:${region}:${acct}:function:vf-dev-*`]
    : [
        `arn:aws:lambda:${region}:${acct}:function:vf-core-*`,
        `arn:aws:lambda:${region}:${acct}:function:vf-channels-*`,
        `arn:aws:lambda:${region}:${acct}:function:vf-pitches-*`,
        `arn:aws:lambda:${region}:${acct}:function:vf-production-*`,
        `arn:aws:lambda:${region}:${acct}:function:vf-insights-*`,
      ];

  const logGroupArns = isDev
    ? [
        `arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/vf-dev-*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/vf-dev-*:*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/vendedlogs/states/vf-dev-*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/vendedlogs/states/vf-dev-*:*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/apigateway/vf-dev-*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/apigateway/vf-dev-*:*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/vendedlogs/apigw/vf-dev-*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/vendedlogs/apigw/vf-dev-*:*`,
      ]
    : [
        `arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/vf-core-*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/vf-core-*:*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/vf-channels-*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/vf-channels-*:*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/vf-pitches-*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/vf-pitches-*:*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/vf-production-*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/vf-production-*:*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/vf-insights-*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/vf-insights-*:*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/vendedlogs/states/vf-*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/vendedlogs/states/vf-*:*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/apigateway/vf-*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/apigateway/vf-*:*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/vendedlogs/apigw/vf-*`,
        `arn:aws:logs:${region}:${acct}:log-group:/aws/vendedlogs/apigw/vf-*:*`,
      ];

  const tablePrefix = isDev ? "VF-Dev-*" : "VF-*";
  const devServiceRoleArns = DEV_SERVICES.map((svc) => `arn:aws:iam::${acct}:role/vf-${svc}-dev-*`);
  const stageRoleArns = isDev
    ? [`arn:aws:iam::${acct}:role/vf-dev-*`, ...devServiceRoleArns]
    : [`arn:aws:iam::${acct}:role/vf-*`];
  const stagePolicyPrefix = isDev ? "policy/vf-dev-*" : "policy/vf-*";
  const ssmStagePrefix = isDev ? "/vf/dev/*" : "/vf/live/*";
  const secretStagePrefix = isDev ? "vf/dev/*" : "vf/live/*";
  const assetsBucketArn = `arn:aws:s3:::vf-${stage}-assets-${acct}`;

  const statements: IamPolicyStatement[] = [
    // Unscoped read-only caller identity check required by SST/Pulumi
    {
      Sid: "ReadCallerIdentity",
      Effect: "Allow",
      Action: ["sts:GetCallerIdentity"],
      Resource: "*",
    },
    // Scoped Lambda management for stage-named functions
    {
      Sid: "ScopedLambdaDeploy",
      Effect: "Allow",
      Action: [
        "lambda:CreateFunction",
        "lambda:UpdateFunctionCode",
        "lambda:UpdateFunctionConfiguration",
        "lambda:DeleteFunction",
        "lambda:GetFunction",
        "lambda:GetFunctionConfiguration",
        "lambda:GetFunctionCodeSigningConfig",
        "lambda:AddPermission",
        "lambda:RemovePermission",
        "lambda:GetPolicy",
        "lambda:ListVersionsByFunction",
        "lambda:PublishVersion",
        "lambda:PutFunctionConcurrency",
        "lambda:DeleteFunctionConcurrency",
        "lambda:PutFunctionEventInvokeConfig",
        "lambda:UpdateFunctionEventInvokeConfig",
        "lambda:DeleteFunctionEventInvokeConfig",
        "lambda:GetFunctionEventInvokeConfig",
        "lambda:TagResource",
        "lambda:UntagResource",
        "lambda:ListTags",
      ],
      Resource: lambdaArns,
    },
    // Event source mappings cannot be pre-scoped by UUID at creation time
    {
      Sid: "UnscopedLambdaEventSourceMappings",
      Effect: "Allow",
      Action: [
        "lambda:CreateEventSourceMapping",
        "lambda:GetEventSourceMapping",
        "lambda:UpdateEventSourceMapping",
        "lambda:DeleteEventSourceMapping",
        "lambda:ListEventSourceMappings",
        "lambda:TagResource",
        "lambda:UntagResource",
        "lambda:ListTags",
      ],
      Resource: "*",
    },
    // API Gateway v2 HTTP API management (AWS assigns random API IDs)
    {
      Sid: "ScopedApiGatewayV2",
      Effect: "Allow",
      Action: [
        "apigateway:GET",
        "apigateway:POST",
        "apigateway:PUT",
        "apigateway:PATCH",
        "apigateway:DELETE",
        "apigateway:TagResource",
        "apigateway:UntagResource",
      ],
      Resource: `arn:aws:apigateway:${region}::/*`,
    },
    // Cognito user pool IaC actions (CreateUserPool assigns random pool IDs)
    {
      Sid: "UnscopedCognitoUserPoolIaC",
      Effect: "Allow",
      Action: [
        "cognito-idp:CreateUserPool",
        "cognito-idp:UpdateUserPool",
        "cognito-idp:DeleteUserPool",
        "cognito-idp:DescribeUserPool",
        "cognito-idp:GetUserPoolMfaConfig",
        "cognito-idp:SetUserPoolMfaConfig",
        "cognito-idp:CreateGroup",
        "cognito-idp:UpdateGroup",
        "cognito-idp:DeleteGroup",
        "cognito-idp:GetGroup",
        "cognito-idp:CreateUserPoolClient",
        "cognito-idp:UpdateUserPoolClient",
        "cognito-idp:DeleteUserPoolClient",
        "cognito-idp:DescribeUserPoolClient",
        "cognito-idp:TagResource",
        "cognito-idp:UntagResource",
        "cognito-idp:ListTagsForResource",
      ],
      Resource: "*",
    },
    // Stage-scoped DynamoDB tables and secondary indexes
    {
      Sid: "ScopedDynamoDb",
      Effect: "Allow",
      Action: [
        "dynamodb:CreateTable",
        "dynamodb:UpdateTable",
        "dynamodb:DeleteTable",
        "dynamodb:DescribeTable",
        "dynamodb:DescribeContinuousBackups",
        "dynamodb:UpdateContinuousBackups",
        "dynamodb:DescribeTimeToLive",
        "dynamodb:UpdateTimeToLive",
        "dynamodb:TagResource",
        "dynamodb:UntagResource",
        "dynamodb:ListTagsOfResource",
        ...(isDev
          ? [
              "dynamodb:Scan",
              "dynamodb:Query",
              "dynamodb:GetItem",
              "dynamodb:PutItem",
              "dynamodb:UpdateItem",
              "dynamodb:DeleteItem",
              "dynamodb:BatchWriteItem",
            ]
          : []),
      ],
      Resource: [
        `arn:aws:dynamodb:${region}:${acct}:table/${tablePrefix}`,
        `arn:aws:dynamodb:${region}:${acct}:table/${tablePrefix}/index/*`,
      ],
    },
    ...(isDev
      ? [
          {
            Sid: "UnscopedDynamoDbListTablesForDevClean",
            Effect: "Allow" as const,
            Action: ["dynamodb:ListTables"],
            Resource: "*",
          },
          // Lifecycle 07 replays pitch.approved to prove the build is idempotent
          {
            Sid: "ScopedDevE2ePutEvents",
            Effect: "Allow" as const,
            Action: ["events:PutEvents"],
            Resource: `arn:aws:events:${region}:${acct}:event-bus/vf-dev-events`,
            Condition: {
              StringEquals: {
                "events:source": "vf.pitches",
              },
            },
          },
          {
            Sid: "ScopedDevCognitoE2eUsers",
            Effect: "Allow" as const,
            Action: [
              "cognito-idp:AdminCreateUser",
              "cognito-idp:AdminSetUserPassword",
              "cognito-idp:AdminAddUserToGroup",
              "cognito-idp:AdminDeleteUser",
              "cognito-idp:AdminInitiateAuth",
              "cognito-idp:ListUsers",
            ],
            Resource: `arn:aws:cognito-idp:${region}:${acct}:userpool/*`,
            Condition: {
              StringEquals: {
                "aws:ResourceTag/vf:stage": "dev",
              },
            },
          },
        ]
      : []),
    // The live smoke test verifies the owner has TOTP MFA enabled (read-only)
    ...(isDev
      ? []
      : [
          {
            Sid: "ScopedLiveCognitoMfaCheck",
            Effect: "Allow" as const,
            Action: ["cognito-idp:ListUsers", "cognito-idp:AdminGetUser"],
            Resource: `arn:aws:cognito-idp:${region}:${acct}:userpool/*`,
            Condition: {
              StringEquals: {
                "aws:ResourceTag/vf:stage": "live",
              },
            },
          },
          // syncLiveConfig creates the single admin in an empty live pool (delete is its rollback)
          {
            Sid: "ScopedLiveCognitoAdminUser",
            Effect: "Allow" as const,
            Action: [
              "cognito-idp:AdminCreateUser",
              "cognito-idp:AdminSetUserPassword",
              "cognito-idp:AdminAddUserToGroup",
              "cognito-idp:AdminDeleteUser",
            ],
            Resource: `arn:aws:cognito-idp:${region}:${acct}:userpool/*`,
            Condition: {
              StringEquals: {
                "aws:ResourceTag/vf:stage": "live",
              },
            },
          },
        ]),
    // Stage-scoped SSM parameters and SST bootstrap parameters
    {
      Sid: "ScopedSsmParameters",
      Effect: "Allow",
      Action: [
        "ssm:GetParameter",
        "ssm:GetParameters",
        "ssm:GetParametersByPath",
        "ssm:PutParameter",
        "ssm:DeleteParameter",
        "ssm:AddTagsToResource",
        "ssm:RemoveTagsFromResource",
        "ssm:ListTagsForResource",
      ],
      Resource: [
        `arn:aws:ssm:${region}:${acct}:parameter${ssmStagePrefix}`,
        `arn:aws:ssm:${region}:${acct}:parameter/sst/*`,
      ],
    },
    // SSM DescribeParameters does not support resource-level ARN scoping
    {
      Sid: "UnscopedSsmDescribeParameters",
      Effect: "Allow",
      Action: ["ssm:DescribeParameters"],
      Resource: "*",
    },
    // Stage-scoped Secrets Manager entries
    {
      Sid: "ScopedSecretsManager",
      Effect: "Allow",
      Action: [
        "secretsmanager:CreateSecret",
        "secretsmanager:PutSecretValue",
        "secretsmanager:GetSecretValue",
        "secretsmanager:DescribeSecret",
        "secretsmanager:GetResourcePolicy",
        "secretsmanager:ListSecretVersionIds",
        "secretsmanager:DeleteSecret",
        "secretsmanager:TagResource",
      ],
      Resource: [`arn:aws:secretsmanager:${region}:${acct}:secret:${secretStagePrefix}`],
    },
    // Stage assets bucket and SST state/asset buckets (F06)
    {
      Sid: "ScopedS3Buckets",
      Effect: "Allow",
      Action: [
        "s3:CreateBucket",
        "s3:DeleteBucket",
        "s3:HeadBucket",
        // Read back by the provider after creating a bucket
        "s3:GetBucketAcl",
        "s3:GetBucketCORS",
        "s3:GetBucketWebsite",
        "s3:GetAccelerateConfiguration",
        "s3:GetBucketRequestPayment",
        "s3:GetBucketLogging",
        "s3:GetReplicationConfiguration",
        "s3:GetBucketObjectLockConfiguration",
        "s3:GetBucketOwnershipControls",
        "s3:ListBucket",
        "s3:GetBucketLocation",
        "s3:GetBucketVersioning",
        "s3:PutBucketVersioning",
        "s3:GetBucketPublicAccessBlock",
        "s3:PutBucketPublicAccessBlock",
        "s3:GetEncryptionConfiguration",
        "s3:PutEncryptionConfiguration",
        "s3:GetLifecycleConfiguration",
        "s3:PutLifecycleConfiguration",
        "s3:GetBucketPolicy",
        "s3:PutBucketPolicy",
        "s3:DeleteBucketPolicy",
        "s3:GetBucketTagging",
        "s3:PutBucketTagging",
        "s3:GetObject",
        "s3:PutObject",
        "s3:PutObjectTagging",
        "s3:GetObjectTagging",
        "s3:DeleteObjectTagging",
        "s3:DeleteObject",
        "s3:ListBucketMultipartUploads",
        "s3:AbortMultipartUpload",
      ],
      Resource: [
        assetsBucketArn,
        `${assetsBucketArn}/*`,
        `arn:aws:s3:::vf-${stage}-*`,
        `arn:aws:s3:::vf-${stage}-*/*`,
        "arn:aws:s3:::sst-state-*",
        "arn:aws:s3:::sst-state-*/*",
        "arn:aws:s3:::sst-asset-*",
        "arn:aws:s3:::sst-asset-*/*",
      ],
    },
    // SNS subscription reads do not support resource-level ARNs
    {
      Sid: "UnscopedSnsSubscriptionReads",
      Effect: "Allow",
      Action: ["sns:GetSubscriptionAttributes"],
      Resource: "*",
    },
    // Stage-scoped SQS queues, SNS topics, EventBridge, Step Functions
    {
      Sid: "ScopedMessagingAndWorkflows",
      Effect: "Allow",
      Action: [
        "sqs:CreateQueue",
        "sqs:DeleteQueue",
        "sqs:GetQueueAttributes",
        "sqs:SetQueueAttributes",
        "sqs:GetQueueUrl",
        "sqs:ListQueueTags",
        "sqs:TagQueue",
        "sqs:UntagQueue",
        "sns:CreateTopic",
        "sns:DeleteTopic",
        "sns:GetTopicAttributes",
        "sns:SetTopicAttributes",
        "sns:Subscribe",
        "sns:Unsubscribe",
        "sns:GetSubscriptionAttributes",
        "sns:TagResource",
        "sns:UntagResource",
        "sns:ListTagsForResource",
        "events:CreateEventBus",
        "events:DeleteEventBus",
        "events:DescribeEventBus",
        "events:CreateArchive",
        "events:UpdateArchive",
        "events:DeleteArchive",
        "events:DescribeArchive",
        "events:PutRule",
        "events:DeleteRule",
        "events:DescribeRule",
        "events:PutTargets",
        "events:RemoveTargets",
        "events:ListTargetsByRule",
        "events:TagResource",
        "events:UntagResource",
        "events:ListTagsForResource",
        "states:CreateStateMachine",
        "states:UpdateStateMachine",
        "states:DeleteStateMachine",
        "states:DescribeStateMachine",
        "states:ListStateMachineVersions",
        "states:TagResource",
        "states:UntagResource",
        "states:ListTagsForResource",
      ],
      Resource: [
        `arn:aws:sqs:${region}:${acct}:vf-${stage}-*`,
        `arn:aws:sns:${region}:${acct}:vf-${stage}-*`,
        `arn:aws:events:${region}:${acct}:event-bus/vf-${stage}-*`,
        `arn:aws:events:${region}:${acct}:archive/vf-${stage}-*`,
        `arn:aws:events:${region}:${acct}:rule/${isDev ? "vf-dev-*" : "vf-*"}`,
        `arn:aws:events:${region}:${acct}:rule/${isDev ? "vf-dev-*" : "vf-*"}/*`,
        `arn:aws:states:${region}:${acct}:stateMachine:${isDev ? "vf-dev-*" : "vf-*"}`,
      ],
    },
    // Step Functions ValidateStateMachineDefinition checks stateMachine:* (stateless validation)
    {
      Sid: "ScopedSfnValidateDefinition",
      Effect: "Allow",
      Action: ["states:ValidateStateMachineDefinition"],
      Resource: [`arn:aws:states:${region}:${acct}:stateMachine:*`],
    },
    // Stage-scoped CloudWatch Logs groups
    {
      Sid: "ScopedCloudWatchLogs",
      Effect: "Allow",
      Action: [
        "logs:CreateLogGroup",
        "logs:DeleteLogGroup",
        "logs:PutRetentionPolicy",
        "logs:DeleteRetentionPolicy",
        "logs:TagResource",
        "logs:UntagResource",
        "logs:ListTagsForResource",
      ],
      Resource: logGroupArns,
    },
    // Unscoped CloudWatch Logs and Alarms discovery/configuration calls
    {
      Sid: "UnscopedCloudWatchObservability",
      Effect: "Allow",
      Action: [
        "logs:DescribeLogGroups",
        "logs:DescribeResourcePolicies",
        "logs:PutResourcePolicy",
        "logs:CreateLogDelivery",
        "logs:GetLogDelivery",
        "logs:UpdateLogDelivery",
        "logs:DeleteLogDelivery",
        "logs:ListLogDeliveries",
        "cloudwatch:PutMetricAlarm",
        "cloudwatch:DeleteAlarms",
        "cloudwatch:DescribeAlarms",
        "cloudwatch:TagResource",
        "cloudwatch:UntagResource",
        "cloudwatch:ListTagsForResource",
      ],
      Resource: "*",
    },
    // AWS Budgets configuration (account-level billing API)
    {
      Sid: "UnscopedBudgetsIaC",
      Effect: "Allow",
      Action: [
        "budgets:ViewBudget",
        "budgets:ModifyBudget",
        "budgets:CreateBudget",
        "budgets:DeleteBudget",
        "budgets:DescribeBudget",
        "budgets:ListTagsForResource",
        "budgets:TagResource",
        "budgets:UntagResource",
      ],
      Resource: "*",
    },
    // Explicit EC2 IaC and read-only inspection actions (never RunInstances or TerminateInstances)
    {
      Sid: "UnscopedEc2LaunchTemplatesAndDescribe",
      Effect: "Allow",
      Action: [
        "ec2:CreateLaunchTemplate",
        "ec2:CreateLaunchTemplateVersion",
        "ec2:DeleteLaunchTemplate",
        "ec2:DeleteLaunchTemplateVersions",
        "ec2:DescribeLaunchTemplates",
        "ec2:DescribeLaunchTemplateVersions",
        "ec2:ModifyLaunchTemplate",
        "ec2:CreateSecurityGroup",
        "ec2:DeleteSecurityGroup",
        "ec2:AuthorizeSecurityGroupEgress",
        "ec2:RevokeSecurityGroupEgress",
        "ec2:DescribeSecurityGroups",
        "ec2:DescribeSecurityGroupRules",
        "ec2:DescribeTags",
        "ec2:DescribeVpcs",
        "ec2:DescribeVpcAttribute",
        "ec2:DescribeSubnets",
        "ec2:DescribeImages",
        "ec2:DescribeInstances",
      ],
      Resource: "*",
    },
    // EC2 tagging restricted strictly to launch template and security group creation
    {
      Sid: "ScopedEc2CreateTags",
      Effect: "Allow",
      Action: ["ec2:CreateTags"],
      Resource: [
        `arn:aws:ec2:${region}:${acct}:launch-template/*`,
        `arn:aws:ec2:${region}:${acct}:security-group/*`,
      ],
      Condition: {
        StringEquals: {
          "ec2:CreateAction": ["CreateLaunchTemplate", "CreateSecurityGroup"],
        },
      },
    },
    // IAM role creation and mutation strictly require the permissions boundary
    {
      Sid: "ScopedIamRoleMutations",
      Effect: "Allow",
      Action: [
        "iam:CreateRole",
        "iam:PutRolePolicy",
        "iam:AttachRolePolicy",
        "iam:PutRolePermissionsBoundary",
        "iam:UpdateAssumeRolePolicy",
        "iam:DeleteRole",
        "iam:DeleteRolePolicy",
        "iam:DetachRolePolicy",
      ],
      Resource: [
        ...stageRoleArns,
        `arn:aws:iam::${acct}:role/sst-*`,
      ],
      Condition: {
        StringEquals: {
          "iam:PermissionsBoundary": boundary,
        },
      },
    },
    // Role tagging must omit iam:PermissionsBoundary because AWS IAM does not evaluate that key on TagRole/UntagRole
    {
      Sid: "ScopedIamRoleTagging",
      Effect: "Allow",
      Action: ["iam:TagRole", "iam:UntagRole"],
      Resource: [
        ...stageRoleArns,
        `arn:aws:iam::${acct}:role/sst-*`,
      ],
    },
    // Read-only IAM role and policy inspection for Pulumi refresh/diff
    {
      Sid: "ScopedIamReadOnly",
      Effect: "Allow",
      Action: [
        "iam:GetRole",
        "iam:GetRolePolicy",
        "iam:ListRolePolicies",
        "iam:ListAttachedRolePolicies",
        "iam:ListInstanceProfilesForRole",
        "iam:ListRoleTags",
        "iam:GetPolicy",
        "iam:GetPolicyVersion",
        "iam:ListPolicyVersions",
      ],
      Resource: [
        ...stageRoleArns,
        `arn:aws:iam::${acct}:role/sst-*`,
        `arn:aws:iam::${acct}:${stagePolicyPrefix}`,
        `arn:aws:iam::${acct}:policy/sst-*`,
      ],
    },
    // IAM managed policy creation restricted to vf-* prefix
    {
      Sid: "ScopedIamPolicyMutations",
      Effect: "Allow",
      Action: [
        "iam:CreatePolicy",
        "iam:CreatePolicyVersion",
        "iam:DeletePolicy",
        "iam:DeletePolicyVersion",
        "iam:TagPolicy",
        "iam:UntagPolicy",
      ],
      Resource: [`arn:aws:iam::${acct}:${stagePolicyPrefix}`],
    },
    // Instance profile management for EC2 render workers (F06)
    {
      Sid: "ScopedIamInstanceProfiles",
      Effect: "Allow",
      Action: [
        "iam:CreateInstanceProfile",
        "iam:AddRoleToInstanceProfile",
        "iam:DeleteInstanceProfile",
        "iam:RemoveRoleFromInstanceProfile",
        "iam:GetInstanceProfile",
        "iam:TagInstanceProfile",
        "iam:UntagInstanceProfile",
        "iam:ListInstanceProfileTags",
      ],
      Resource: [`arn:aws:iam::${acct}:instance-profile/vf-${stage}-*`],
    },
    // PassRole constrained to stage workload roles and allowed AWS services
    {
      Sid: "ScopedIamPassRole",
      Effect: "Allow",
      Action: ["iam:PassRole"],
      Resource: [
        ...stageRoleArns,
        `arn:aws:iam::${acct}:role/sst-*`,
      ],
      Condition: {
        StringEquals: {
          "iam:PassedToService": ALLOWED_PASS_ROLE_SERVICES,
        },
      },
    },
    // Explicit Deny protecting CI roles and the permissions boundary policy (F01)
    {
      Sid: "ProtectCiRolesAndBoundary",
      Effect: "Deny",
      Action: ["iam:*"],
      Resource: [`arn:aws:iam::${acct}:role/gha-vf-*`, boundary],
    },
    // Explicit Deny preventing removal of permissions boundaries on any role (F01)
    {
      Sid: "DenyBoundaryRemoval",
      Effect: "Deny",
      Action: ["iam:DeleteRolePermissionsBoundary", "iam:DeleteUserPermissionsBoundary"],
      Resource: "*",
    },
    // Explicit Deny protecting the CI bootstrap CloudFormation stack (F01)
    {
      Sid: "DenyBootstrapStackModification",
      Effect: "Deny",
      Action: ["cloudformation:*"],
      Resource: `arn:aws:cloudformation:${region}:${acct}:stack/vf-ci-bootstrap/*`,
    },
  ];

  // Live role uses broad vf-* / VF-* prefixes so it explicitly denies dev-named resources (F02)
  if (!isDev) {
    statements.push({
      Sid: "DenyDevResourcesInLive",
      Effect: "Deny",
      Action: "*",
      Resource: [
        `arn:aws:lambda:${region}:${acct}:function:vf-dev-*`,
        `arn:aws:dynamodb:${region}:${acct}:table/VF-Dev-*`,
        `arn:aws:dynamodb:${region}:${acct}:table/VF-Dev-*/index/*`,
        `arn:aws:ssm:${region}:${acct}:parameter/vf/dev/*`,
        `arn:aws:secretsmanager:${region}:${acct}:secret:vf/dev/*`,
        "arn:aws:s3:::vf-dev-*",
        "arn:aws:s3:::vf-dev-*/*",
        `arn:aws:sqs:${region}:${acct}:vf-dev-*`,
        `arn:aws:sns:${region}:${acct}:vf-dev-*`,
        `arn:aws:events:${region}:${acct}:event-bus/vf-dev-*`,
        `arn:aws:events:${region}:${acct}:rule/vf-dev-*`,
        `arn:aws:states:${region}:${acct}:stateMachine:vf-dev-*`,
        `arn:aws:iam::${acct}:role/vf-dev-*`,
        ...devServiceRoleArns,
        `arn:aws:iam::${acct}:policy/vf-dev-*`,
        `arn:aws:iam::${acct}:instance-profile/vf-dev-*`,
      ],
    });
  }

  return statements;
}
