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

// Shared env keys
import { EnvKey } from "@vf/shared";

// Shared CLI helper and internal bootstrap modules
import { runScriptMain } from "@vf/scripts/shared/index";
import {
  MAX_WAIT_TIME_SECONDS,
  REGION,
  STACK_NAME,
} from "@vf/scripts/bootstrapCi/src/consts/bootstrapCi.consts";
import { buildBootstrapTemplate } from "@vf/scripts/bootstrapCi/src/template.utils";
import type {
  BootstrapTemplateInput,
  CloudFormationTemplate,
} from "@vf/scripts/bootstrapCi/src/types/bootstrapCi.types";

export { buildBootstrapTemplate };
export type { BootstrapTemplateInput, CloudFormationTemplate };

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
  const templateBody = JSON.stringify(
    buildBootstrapTemplate({ repo, accountId, createOidcProvider }),
  );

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
    await waitUntilStackUpdateComplete(
      { client: cfn, maxWaitTime: MAX_WAIT_TIME_SECONDS },
      { StackName: STACK_NAME },
    );
  } else {
    await cfn.send(
      new CreateStackCommand({
        StackName: STACK_NAME,
        TemplateBody: templateBody,
        Capabilities: ["CAPABILITY_NAMED_IAM"],
      }),
    );
    await waitUntilStackCreateComplete(
      { client: cfn, maxWaitTime: MAX_WAIT_TIME_SECONDS },
      { StackName: STACK_NAME },
    );
  }

  const described = await cfn.send(new DescribeStacksCommand({ StackName: STACK_NAME }));
  const outputs = described.Stacks?.[0]?.Outputs ?? [];
  for (const out of outputs) {
    const varName = out.OutputKey === "DevRoleArn" ? "AWS_ROLE_DEV" : "AWS_ROLE_LIVE";
    process.stdout.write(`${varName}=${out.OutputValue}\n`);
  }
}

// CLI entry point
const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("bootstrapCi")) {
  runScriptMain(main);
}
