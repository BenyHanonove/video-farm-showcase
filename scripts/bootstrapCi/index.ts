// Node built-ins for script entry detection
import { fileURLToPath } from "node:url";

// External AWS CloudFormation and IAM SDK clients
import {
  CloudFormationClient,
  CreateStackCommand,
  DescribeStacksCommand,
  GetTemplateCommand,
  UpdateStackCommand,
  waitUntilStackCreateComplete,
  waitUntilStackUpdateComplete,
} from "@aws-sdk/client-cloudformation";
import { IAMClient, ListOpenIDConnectProvidersCommand } from "@aws-sdk/client-iam";

// Shared env keys and structured logger
import { EnvKey, logger } from "@vf/shared";

// Shared CLI helper and internal bootstrap modules
import { runScriptMain } from "@vf/scripts/shared/index";
import {
  BOUNDARIES_STACK_NAME,
  MAX_WAIT_TIME_SECONDS,
  REGION,
  STACK_NAME,
} from "@vf/scripts/bootstrapCi/src/consts/bootstrapCi.consts";
import {
  assertValidAccountId,
  assertValidRepo,
  decideOidcOwnership,
  formatRepoSubjectPrefix,
  isStackNotFoundError,
} from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";
import { buildBootstrapTemplate, buildBoundariesTemplate } from "@vf/scripts/bootstrapCi/src/template.utils";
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

// Read the deployed template of a stack, or undefined when the stack does not exist
async function readStackTemplate(cfn: CloudFormationClient, stackName: string): Promise<string | undefined> {
  try {
    await cfn.send(new DescribeStacksCommand({ StackName: stackName }));
    const tpl = await cfn.send(new GetTemplateCommand({ StackName: stackName }));
    return tpl.TemplateBody ?? "";
  } catch (err: unknown) {
    if (isStackNotFoundError(err instanceof Error ? err : undefined)) return undefined;
    throw err;
  }
}

// Create or update one stack and wait until it is done
async function deployStack(
  cfn: CloudFormationClient,
  stackName: string,
  template: CloudFormationTemplate,
  exists: boolean,
): Promise<void> {
  const input = {
    StackName: stackName,
    TemplateBody: JSON.stringify(template),
    Capabilities: ["CAPABILITY_NAMED_IAM" as const],
  };
  const waiter = { client: cfn, maxWaitTime: MAX_WAIT_TIME_SECONDS };

  if (!exists) {
    await cfn.send(new CreateStackCommand({ ...input, EnableTerminationProtection: true }));
    await waitUntilStackCreateComplete(waiter, { StackName: stackName });
    return;
  }
  try {
    await cfn.send(new UpdateStackCommand(input));
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      err.name === "ValidationError" &&
      err.message.includes("No updates are to be performed")
    ) {
      logger.info(`${stackName} already up to date`);
      return;
    }
    throw err;
  }
  await waitUntilStackUpdateComplete(waiter, { StackName: stackName });
}

// Deploy or update the vf-ci-bootstrap and vf-ci-boundaries CloudFormation stacks
async function main(): Promise<void> {
  const repo = assertValidRepo(process.env[EnvKey.GithubRepo]);
  const accountId = assertValidAccountId(process.env[EnvKey.AwsAccountId]);
  const ownerId = process.env[EnvKey.GithubOwnerId];
  const repoId = process.env[EnvKey.GithubRepoId];
  formatRepoSubjectPrefix(repo, ownerId, repoId);

  const iam = new IAMClient({ region: REGION });
  const cfn = new CloudFormationClient({ region: REGION });

  const stackTemplate = await readStackTemplate(cfn, STACK_NAME);
  const providerExists = await oidcProviderExists(iam);
  const { createOidcProvider } = decideOidcOwnership({ stackTemplate, providerExists });
  const template = buildBootstrapTemplate({ repo, accountId, createOidcProvider, ownerId, repoId });

  // The bootstrap stack goes first: it lets the bootstrap role manage the boundaries stack
  await deployStack(cfn, STACK_NAME, template, stackTemplate !== undefined);
  const boundariesTemplate = await readStackTemplate(cfn, BOUNDARIES_STACK_NAME);
  await deployStack(cfn, BOUNDARIES_STACK_NAME, buildBoundariesTemplate(accountId), boundariesTemplate !== undefined);

  const described = await cfn.send(new DescribeStacksCommand({ StackName: STACK_NAME }));
  const outputs = described.Stacks?.[0]?.Outputs ?? [];
  const outputLabels: Record<string, string> = {
    DevRoleArn: "AWS_ROLE_DEV",
    LiveRoleArn: "AWS_ROLE_LIVE",
    BootstrapRoleArn: "AWS_ROLE_BOOTSTRAP",
    BoundaryPolicyArn: "VF_CI_BOUNDARY_POLICY_ARN",
  };
  for (const out of outputs) {
    const label = (out.OutputKey && outputLabels[out.OutputKey]) ?? out.OutputKey ?? "OUTPUT";
    process.stdout.write(`${label}=${out.OutputValue}\n`);
  }
}

// CLI entry point
const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("bootstrapCi")) {
  runScriptMain(main);
}
