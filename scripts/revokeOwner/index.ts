// Node built-ins for CLI entry detection
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// External AWS Cognito and SSM SDK clients
import {
  AdminDisableUserCommand,
  AdminUserGlobalSignOutCommand,
  CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";
import {
  GetParameterCommand,
  PutParameterCommand,
  SSMClient,
} from "@aws-sdk/client-ssm";

// Shared env keys and stage type
import { EnvKey, type Stage } from "@vf/shared";
import { parseStageArg, runScriptMain } from "@vf/scripts/shared/index";

const UNCONFIGURED_ALLOWLIST = "unconfigured@example.com";

// Single step in the idempotent owner revocation plan
export type RevocationStep = {
  name: "disable-user" | "global-sign-out" | "clear-allowlist";
  run: () => Promise<void>;
};

// Build ordered, idempotent revocation steps: disable user, global sign-out, clear allowlist
export function buildRevocationPlan(
  input: { stage: Stage; userPoolId: string; username: string },
  deps: {
    cognito: Pick<CognitoIdentityProviderClient, "send">;
    ssm: Pick<SSMClient, "send">;
  },
): RevocationStep[] {
  return [
    {
      name: "disable-user",
      run: async () => {
        await deps.cognito.send(
          new AdminDisableUserCommand({
            UserPoolId: input.userPoolId,
            Username: input.username,
          }),
        );
      },
    },
    {
      name: "global-sign-out",
      run: async () => {
        await deps.cognito.send(
          new AdminUserGlobalSignOutCommand({
            UserPoolId: input.userPoolId,
            Username: input.username,
          }),
        );
      },
    },
    {
      name: "clear-allowlist",
      run: async () => {
        await deps.ssm.send(
          new PutParameterCommand({
            Name: `/vf/${input.stage}/auth/allowed-emails`,
            Type: "String",
            Value: UNCONFIGURED_ALLOWLIST,
            Overwrite: true,
          }),
        );
      },
    },
  ];
}

// Run all revocation steps in order, continuing past any failure, and report outcomes
export async function executeRevocation(
  steps: RevocationStep[],
): Promise<{ completed: string[]; failed?: { name: string; message: string } }> {
  const completed: string[] = [];
  let failed: { name: string; message: string } | undefined;

  for (const step of steps) {
    try {
      await step.run();
      completed.push(step.name);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (!failed) {
        failed = { name: step.name, message };
      } else {
        failed = {
          name: failed.name,
          message: `${failed.message}; ${step.name}: ${message}`,
        };
      }
    }
  }

  return failed ? { completed, failed } : { completed };
}

// Parse required --email <address> CLI flag
function parseEmailArg(argv: readonly string[] = process.argv): string {
  const idx = argv.indexOf("--email");
  const email = idx >= 0 ? argv[idx + 1]?.trim() : undefined;
  if (!email) {
    throw new Error("Missing required flag: --email <owner-email>");
  }
  return email;
}

// Look up Cognito pool ID in SSM, execute revocation plan, and print a summary report
async function runRevokeOwner(): Promise<void> {
  const stage = parseStageArg();
  const email = parseEmailArg();
  const region = process.env[EnvKey.AwsRegion] || "eu-west-1";

  const ssm = new SSMClient({ region });
  const cognito = new CognitoIdentityProviderClient({ region });

  const poolParamName = `/vf/${stage}/cognito/user-pool-id`;
  const poolRes = await ssm.send(new GetParameterCommand({ Name: poolParamName }));
  const userPoolId = poolRes.Parameter?.Value?.trim();
  if (!userPoolId) {
    throw new Error(`Missing SSM parameter ${poolParamName}.`);
  }

  const steps = buildRevocationPlan({ stage, userPoolId, username: email }, { cognito, ssm });
  const report = await executeRevocation(steps);

  process.stdout.write(`Revocation report for ${email} on stage "${stage}":\n`);
  process.stdout.write(`  Completed: ${report.completed.length > 0 ? report.completed.join(", ") : "(none)"}\n`);

  if (report.failed) {
    process.stderr.write(`  Failed:    ${report.failed.name} — ${report.failed.message}\n`);
    process.exitCode = 1;
  }
}

// CLI entry point (guarded so unit tests can import helpers safely)
const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  runScriptMain(runRevokeOwner);
}
