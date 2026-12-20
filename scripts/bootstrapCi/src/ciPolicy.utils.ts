// Validation regexes for GitHub repository slug and 12-digit AWS account ID
const GITHUB_REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const AWS_ACCOUNT_ID_PATTERN = /^\d{12}$/;

// Allowed GitHub Actions deployment environments
export type CiEnvironment = "dev" | "production";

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
};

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

// Build a pinned GitHub OIDC trust policy using exact StringEquals conditions
export function buildTrustPolicy(input: TrustPolicyInput): IamPolicyDocument {
  const repo = assertValidRepo(input.repo);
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
            "token.actions.githubusercontent.com:sub": `repo:${repo}:environment:${input.environment}`,
            "token.actions.githubusercontent.com:job_workflow_ref": `${repo}/.github/workflows/${input.workflowFile}@refs/heads/main`,
          },
        },
      },
    ],
  };
}
