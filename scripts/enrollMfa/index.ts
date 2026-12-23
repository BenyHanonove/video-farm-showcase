// Node built-ins for hidden terminal prompts and CLI entry detection
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";

// External AWS Cognito and SSM SDK clients
import {
  AssociateSoftwareTokenCommand,
  CognitoIdentityProviderClient,
  InitiateAuthCommand,
  SetUserMFAPreferenceCommand,
  VerifySoftwareTokenCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

// Shared env keys and CLI runner
import { EnvKey } from "@vf/shared";
import { parseStageArg, runScriptMain } from "@vf/scripts/shared/index";

const DEFAULT_ISSUER = "Video Farm";

// Build an otpauth://totp URI with URL-encoded issuer, email, and secret
export function buildOtpAuthUri(input: {
  secret: string;
  email: string;
  issuer: string;
}): string {
  const issuer = encodeURIComponent(input.issuer);
  const email = encodeURIComponent(input.email);
  const secret = encodeURIComponent(input.secret);
  return `otpauth://totp/${issuer}:${email}?secret=${secret}&issuer=${issuer}`;
}

// Resolve Cognito public app client ID from env or SSM
async function resolveClientId(stage: "dev" | "live", region: string): Promise<string> {
  const fromEnv = process.env[EnvKey.CognitoClientId]?.trim();
  if (fromEnv) return fromEnv;

  const ssm = new SSMClient({ region });
  const paramName = `/vf/${stage}/cognito/client-id`;
  const res = await ssm.send(new GetParameterCommand({ Name: paramName }));
  const value = res.Parameter?.Value?.trim();
  if (!value) {
    throw new Error(`Missing SSM parameter ${paramName}; deploy services/core first or set COGNITO_CLIENT_ID.`);
  }
  return value;
}

// Enroll the single owner in TOTP software-token MFA using user-level Cognito APIs only
async function runEnrollMfa(): Promise<void> {
  const stage = parseStageArg();
  const region = process.env[EnvKey.AwsRegion] || "eu-west-1";
  const clientId = await resolveClientId(stage, region);
  const cognito = new CognitoIdentityProviderClient({ region });

  // Terminal output wrapper that suppresses echoed secret input
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) process.stdout.write(chunk, encoding);
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });

  const ask = (question: string, hidden: boolean): Promise<string> =>
    new Promise((resolvePrompt) => {
      rl.question(question, (answer) => {
        muted = false;
        if (hidden) process.stdout.write("\n");
        resolvePrompt(answer.trim());
      });
      muted = hidden;
    });

  try {
    const email = await ask("Owner email: ", false);
    const password = await ask("Password: ", true);

    const authRes = await cognito.send(
      new InitiateAuthCommand({
        AuthFlow: "USER_PASSWORD_AUTH",
        ClientId: clientId,
        AuthParameters: { USERNAME: email, PASSWORD: password },
      }),
    );

    const accessToken = authRes.AuthenticationResult?.AccessToken;
    if (!accessToken) {
      throw new Error(
        `Sign-in did not return an AccessToken (challenge: ${authRes.ChallengeName ?? "none"}).`,
      );
    }

    const assocRes = await cognito.send(
      new AssociateSoftwareTokenCommand({ AccessToken: accessToken }),
    );
    const secret = assocRes.SecretCode;
    if (!secret) {
      throw new Error("Cognito did not return a SecretCode for TOTP enrollment.");
    }

    const uri = buildOtpAuthUri({ secret, email, issuer: DEFAULT_ISSUER });
    process.stdout.write("\nAdd this TOTP account to your authenticator app:\n");
    process.stdout.write(`  URI:    ${uri}\n`);
    process.stdout.write(`  Secret: ${secret}\n\n`);

    const code = await ask("6-digit authenticator code: ", false);
    if (!/^\d{6}$/.test(code)) {
      throw new Error("Expected a 6-digit numeric TOTP code.");
    }

    await cognito.send(
      new VerifySoftwareTokenCommand({
        AccessToken: accessToken,
        UserCode: code,
        FriendlyDeviceName: "owner-totp",
      }),
    );

    await cognito.send(
      new SetUserMFAPreferenceCommand({
        AccessToken: accessToken,
        SoftwareTokenMfaSettings: { Enabled: true, PreferredMfa: true },
      }),
    );

    process.stdout.write(`TOTP MFA enabled and set as preferred for ${email} on stage "${stage}".\n`);
  } finally {
    rl.close();
  }
}

// CLI entry point (guarded so unit tests can import buildOtpAuthUri safely)
const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  runScriptMain(runEnrollMfa);
}
