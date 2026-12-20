// Node built-ins for script entry detection
import { fileURLToPath } from "node:url";

// External AWS Cognito and SSM SDK clients
import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

// Shared structured logger, JSON parser, and live checks
import { EnvKey, logger, parseJsonValue, type JsonObject } from "@vf/shared";
import {
  MODEL_STEPS,
  validateDefaults,
} from "@vf/core/infra/defaultModels.infrastructure";
import { assertOwnerHasMfa } from "@vf/testing/pipeline/mfaCheck.script";

const REGION = process.env[EnvKey.AwsRegion] || "eu-west-1";

// Verify the allowed-emails list contains exactly one non-empty entry
export function validateAllowedEmailsCount(raw: string): boolean {
  const entries = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return entries.length === 1;
}

// Safely read an optional SSM parameter value
async function getOptionalParam(
  ssm: Pick<SSMClient, "send">,
  name: string,
): Promise<string | null> {
  try {
    const res = await ssm.send(new GetParameterCommand({ Name: name }));
    return res.Parameter?.Value ?? null;
  } catch (err) {
    if (err instanceof Error && err.name === "ParameterNotFound") return null;
    throw err;
  }
}

// Verify all 11 /vf/live/defaults/<step> parameters are valid non-mock configs
export async function assertLiveModelDefaults(ssm: Pick<SSMClient, "send">): Promise<void> {
  const defaultsObj: JsonObject = {};
  for (const step of MODEL_STEPS) {
    const paramName = `/vf/live/defaults/${step}`;
    const raw = await getOptionalParam(ssm, paramName);
    if (raw === null) {
      throw new Error(`Missing SSM parameter ${paramName}`);
    }
    try {
      defaultsObj[step] = parseJsonValue(raw);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Invalid JSON in SSM parameter ${paramName}: ${msg}`);
    }
  }
  validateDefaults(defaultsObj, "live");
}

// Run read-only smoke checks against the deployed live stage
export async function runLiveSmoke(stage: string): Promise<void> {
  if (stage !== "live") {
    throw new Error(`test:smoke expects --stage live, got "${stage}"`);
  }

  const ssm = new SSMClient({ region: REGION });
  const allowedRaw = await getOptionalParam(ssm, "/vf/live/auth/allowed-emails");
  if (allowedRaw === null) {
    throw new Error("Missing SSM parameter /vf/live/auth/allowed-emails");
  }
  if (!validateAllowedEmailsCount(allowedRaw)) {
    throw new Error("SSM /vf/live/auth/allowed-emails must contain exactly one email on live");
  }
  process.stdout.write("PASS: /vf/live/auth/allowed-emails has exactly one entry.\n");

  const userPoolId = await getOptionalParam(ssm, "/vf/live/cognito/user-pool-id");
  if (!userPoolId) {
    throw new Error("Missing SSM parameter /vf/live/cognito/user-pool-id");
  }
  const cognito = new CognitoIdentityProviderClient({ region: REGION });
  await assertOwnerHasMfa(cognito, userPoolId);
  process.stdout.write("PASS: live Cognito user(s) have TOTP MFA enabled.\n");

  await assertLiveModelDefaults(ssm);
  process.stdout.write("PASS: all 11 /vf/live/defaults/<step> parameters use non-mock providers.\n");

  const channelsUrl = await getOptionalParam(ssm, "/vf/live/channels/api-url");
  if (!channelsUrl) {
    process.stdout.write("SKIP: /vf/live/channels/api-url not yet deployed.\n");
    return;
  }

  const base = channelsUrl.replace(/\/$/, "");
  const healthRes = await fetch(`${base}/health`);
  if (healthRes.status !== 200) {
    throw new Error(`Expected GET /health -> 200, got ${healthRes.status}`);
  }
  process.stdout.write("PASS: GET /health returned 200.\n");

  const unauthRes = await fetch(`${base}/channels`);
  if (unauthRes.status !== 401) {
    throw new Error(`Expected unauthenticated GET /channels -> 401, got ${unauthRes.status}`);
  }
  process.stdout.write("PASS: unauthenticated GET /channels returned 401.\n");
}

// CLI entry point
const isMain = process.argv[1] && fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("smokeLive.script")) {
  const idx = process.argv.indexOf("--stage");
  const stage = idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1]! : "live";
  void (async () => {
    try {
      await runLiveSmoke(stage);
    } catch (err: unknown) {
      logger.error(err instanceof Error ? err : new Error(String(err)));
      process.exit(1);
    }
  })();
}
