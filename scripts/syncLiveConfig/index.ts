// Node built-ins for CLI entry detection
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// External AWS Cognito and SSM SDK clients
import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { SSMClient } from "@aws-sdk/client-ssm";

// Shared env keys
import { EnvKey } from "@vf/shared";

// Shared CLI helper and the live config steps
import { runScriptMain } from "@vf/scripts/shared/index";
import { applyLiveConfig } from "@vf/scripts/syncLiveConfig/src/applyConfig.utils";
import {
  buildLiveConfig,
  parseEnvFile,
  readAlertEmail,
} from "@vf/scripts/syncLiveConfig/src/liveEnv.utils";

// Variables whose values must never show up in a pipeline log
const MASKED_VARS = [EnvKey.VfPassword, EnvKey.OpenRouterApiKey, EnvKey.VfEmail];

// Register each sensitive value with the GitHub runner ("%" is escaped as the runner expects)
export function maskSecrets(env: ReadonlyMap<string, string>, log: (line: string) => void): void {
  for (const name of MASKED_VARS) {
    const value = env.get(name);
    if (value) log(`::add-mask::${value.replaceAll("%", "%25")}`);
  }
}

// Print one $GITHUB_ENV line: stdout must carry nothing else in this mode
async function runPrintAlertEmail(): Promise<void> {
  const env = parseEnvFile(process.env[EnvKey.LiveEnv] ?? "");
  process.stdout.write(`ALERT_EMAIL=${readAlertEmail(env)}\n`);
}

// Mask, validate, then apply the LIVE_ENV secret to the live stage
async function runSyncLiveConfig(): Promise<void> {
  const env = parseEnvFile(process.env[EnvKey.LiveEnv] ?? "");
  const log = (line: string) => {
    process.stdout.write(`${line}\n`);
  };
  maskSecrets(env, log);
  const cfg = buildLiveConfig(env);

  const region = process.env[EnvKey.AwsRegion] || "eu-west-1";
  const ssm = new SSMClient({ region });
  const cognito = new CognitoIdentityProviderClient({ region });
  await applyLiveConfig({ ssm, cognito, log }, cfg);
}

// CLI entry point (guarded so unit tests can import helpers safely)
const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const printOnly = process.argv.includes("--print-alert-email");
  runScriptMain(printOnly ? runPrintAlertEmail : runSyncLiveConfig);
}
