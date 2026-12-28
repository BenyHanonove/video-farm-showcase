// Usage: AWS_PROFILE=<profile> AWS_REGION=eu-west-1 npx tsx scripts/linkDrive/index.ts --stage dev
// Runs the Google consent flow on 127.0.0.1 and stores the Drive credentials in Secrets Manager.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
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

// Secret name and format the archive operation reads
import { driveSecretName } from "@vf/production/infrastructure/drive/drive.ops";
import type { DriveCredentials } from "@vf/production/infrastructure/drive/driveClient.ops";

// Shared CLI helpers, guide and consent flow helpers
import { parseStageArg, runScriptMain } from "@vf/scripts/shared/index";
import { buildLinkDriveGuide } from "@vf/scripts/linkDrive/src/consts/linkDrive.consts";
import {
  buildConsentUrl,
  buildDriveSecret,
  createPkce,
  exchangeConsentCode,
  parseConsentCallback,
} from "@vf/scripts/linkDrive/src/linkDrive.utils";

const REGION = process.env[EnvKey.AwsRegion] || "eu-west-1";
const CONSENT_TIMEOUT_MS = 5 * 60_000;

// Store or create the Google Drive secret without logging secret material
export async function storeDriveSecret(
  client: SecretsManagerClient,
  stage: "dev" | "live",
  credentials: DriveCredentials,
): Promise<string> {
  const secretId = driveSecretName(stage);
  const secretString = buildDriveSecret(credentials);
  try {
    await client.send(
      new PutSecretValueCommand({
        SecretId: secretId,
        SecretString: secretString,
      }),
    );
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "ResourceNotFoundException") {
      await client.send(
        new CreateSecretCommand({
          Name: secretId,
          Description: `Video Farm Google Drive OAuth credentials (${stage})`,
          SecretString: secretString,
        }),
      );
    } else {
      throw err;
    }
  }
  return secretId;
}

// Listen on 127.0.0.1 for the browser redirect; `code` settles once
export async function startConsentListener(
  state: string,
  timeoutMs: number,
): Promise<{ redirectUri: string; code: Promise<string> }> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const code = new Promise<string>((resolve, reject) => {
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      settle();
    };
    const timer = setTimeout(() => finish(() => reject(new Error("Consent timed out; run linkDrive again."))), timeoutMs);
    server.on("request", (req, res) => {
      const callback = parseConsentCallback(req.url ?? "/", state);
      if (callback.kind === "ignore") {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "content-type": "text/plain", connection: "close" });
      res.end("Done. Return to the terminal.", () =>
        finish(() =>
          callback.kind === "code"
            ? resolve(callback.code)
            : reject(new Error(`Google consent was refused: ${callback.reason}`)),
        ),
      );
    });
  });
  return { redirectUri: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, code };
}

// Reject any secret passed on the command line to protect shell history and process lists
function assertNoSecretInArgv(argv: string[]): void {
  const allowedFlags = new Set(["--stage"]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (allowedFlags.has(arg)) {
      i += 1;
      continue;
    }
    throw new Error(
      "Do not pass secrets or extra arguments via argv; enter them at the hidden TTY prompts.",
    );
  }
}

// Prompt for a secret value with terminal echo suppressed
async function promptHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error("Interactive TTY required to enter the Google credentials safely.");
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

  const clientId = (await promptHidden("OAuth client id (hidden): ")).trim();
  const clientSecret = (await promptHidden("OAuth client secret (hidden): ")).trim();
  if (!clientId || !clientSecret) throw new Error("Client id and client secret are required.");

  const state = randomBytes(16).toString("base64url");
  const pkce = createPkce();
  const listener = await startConsentListener(state, CONSENT_TIMEOUT_MS);
  const url = buildConsentUrl({ clientId, redirectUri: listener.redirectUri, state, codeChallenge: pkce.challenge });
  process.stdout.write(`\nOpen this link and approve access:\n${url}\n\n`);

  const code = await listener.code;
  const refreshToken = await exchangeConsentCode(fetch, {
    clientId,
    clientSecret,
    code,
    codeVerifier: pkce.verifier,
    redirectUri: listener.redirectUri,
  });
  const client = new SecretsManagerClient({ region: REGION });
  const secretId = await storeDriveSecret(client, stage, { clientId, clientSecret, refreshToken });
  process.stdout.write(`Google Drive linked: credentials stored in Secrets Manager secret "${secretId}".\n`);
}

// CLI entry point
const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("linkDrive")) {
  runScriptMain(main);
}
