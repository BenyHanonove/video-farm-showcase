// Usage: AWS_PROFILE=<profile> AWS_REGION=eu-west-1 npx tsx scripts/linkDrive/index.ts --stage dev
// Reads the Google Drive refresh token from a hidden TTY prompt (never argv) and stores it in Secrets Manager.
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";

// External AWS Secrets Manager SDK client
import {
  CreateSecretCommand,
  PutSecretValueCommand,
  SecretsManagerClient,
} from "@aws-sdk/client-secrets-manager";

// Shared env keys
import { EnvKey } from "@vf/shared";

// Shared CLI helpers and internal guide builder
import { parseStageArg, runScriptMain } from "@vf/scripts/shared/index";
import { buildLinkDriveGuide } from "@vf/scripts/linkDrive/src/consts/linkDrive.consts";

const REGION = process.env[EnvKey.AwsRegion] || "eu-west-1";

// Store or create the Google Drive refresh token secret without logging secret material
export async function storeDriveRefreshToken(
  client: SecretsManagerClient,
  stage: "dev" | "live",
  rawToken: string,
): Promise<string> {
  if (!rawToken || rawToken.trim().length === 0 || rawToken !== rawToken.trim()) {
    throw new Error("Refresh token must be non-empty with no leading or trailing whitespace.");
  }

  const secretId = `vf/${stage}/drive/refresh-token`;
  try {
    await client.send(
      new PutSecretValueCommand({
        SecretId: secretId,
        SecretString: rawToken,
      }),
    );
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "ResourceNotFoundException") {
      await client.send(
        new CreateSecretCommand({
          Name: secretId,
          Description: `Video Farm Google Drive OAuth refresh token (${stage})`,
          SecretString: rawToken,
        }),
      );
    } else {
      throw err;
    }
  }
  return secretId;
}

// Reject any refresh token passed on the command line to protect shell history and process lists
function assertNoSecretInArgv(argv: string[]): void {
  const allowedFlags = new Set(["--stage"]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (allowedFlags.has(arg)) {
      i += 1;
      continue;
    }
    throw new Error(
      "Do not pass tokens or extra arguments via argv; enter the refresh token at the hidden TTY prompt.",
    );
  }
}

// Prompt for a secret value with terminal echo suppressed
async function promptHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error("Interactive TTY required to enter the Google Drive refresh token safely.");
  }
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) process.stdout.write(chunk, encoding);
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  try {
    return await new Promise<string>((resolve) => {
      rl.question(question, (answer) => {
        muted = false;
        process.stdout.write("\n");
        resolve(answer);
      });
      muted = true;
    });
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  assertNoSecretInArgv(process.argv.slice(2));
  const stage = parseStageArg();
  process.stdout.write(`${buildLinkDriveGuide(stage).join("\n")}\n\n`);

  const token = await promptHidden("Google Drive refresh token (hidden): ");
  const client = new SecretsManagerClient({ region: REGION });
  const secretId = await storeDriveRefreshToken(client, stage, token);
  process.stdout.write(`Stored Google Drive refresh token in Secrets Manager secret "${secretId}".\n`);
}

// CLI entry point
const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("linkDrive")) {
  runScriptMain(main);
}
