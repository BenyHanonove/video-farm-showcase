// Node built-ins for token cache storage and terminal prompts
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";

// External AWS Cognito and SSM SDK clients
import {
  CognitoIdentityProviderClient,
  InitiateAuthCommand,
  RespondToAuthChallengeCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

// Shared logger and stage types
import { EnvKey, logger, type Stage } from "@vf/shared";

const REGION = process.env[EnvKey.AwsRegion] || "eu-west-1";
const CACHE_DIR = join(homedir(), ".vf");

export interface CachedTokens {
  accessToken: string;
  idToken: string;
  refreshToken: string;
  expiresAt: number;
  clientId: string;
}

export interface ParsedCliArgs {
  command: string;
  stage: Stage;
  service: string;
  positionals: string[];
}

// Treat tokens expiring within 60 seconds as expired
export function isTokenExpired(expiresAt: number, now: number = Date.now()): boolean {
  return expiresAt - now <= 60_000;
}

// Parse vf CLI arguments: vf <login|call> [args...] [--stage dev|live] [--service channels]
export function parseCliArgs(argv: string[]): ParsedCliArgs {
  const command = argv[0] ?? "";
  let stage: Stage = "dev";
  let service = "channels";
  const positionals: string[] = [];

  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--stage" && argv[i + 1]) {
      const value = argv[i + 1]!;
      if (value !== "dev" && value !== "live") {
        throw new Error(`Invalid stage "${value}". Expected "dev" or "live".`);
      }
      stage = value;
      i += 1;
    } else if (arg === "--service" && argv[i + 1]) {
      service = argv[i + 1]!;
      i += 1;
    } else {
      positionals.push(arg);
    }
  }

  return { command, stage, service, positionals };
}

// Read cached token file for a stage
function tokenCachePath(stage: Stage): string {
  return join(CACHE_DIR, `${stage}.json`);
}

function saveTokens(stage: Stage, tokens: CachedTokens): void {
  mkdirSync(CACHE_DIR, { recursive: true });
  const file = tokenCachePath(stage);
  writeFileSync(file, JSON.stringify(tokens, null, 2), { encoding: "utf8", mode: 0o600 });
  chmodSync(file, 0o600);
}

function loadTokens(stage: Stage): CachedTokens | null {
  const file = tokenCachePath(stage);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as CachedTokens;
}

// Prompt for terminal input with optional hidden echo
async function promptInput(question: string, hidden: boolean): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) process.stdout.write(chunk, encoding);
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      muted = false;
      if (hidden) process.stdout.write("\n");
      rl.close();
      resolve(answer.trim());
    });
    muted = hidden;
  });
}

// Fetch a required SSM parameter
async function getSsmParam(name: string): Promise<string> {
  const ssm = new SSMClient({ region: REGION });
  const res = await ssm.send(new GetParameterCommand({ Name: name }));
  if (!res.Parameter?.Value) throw new Error(`Missing SSM parameter ${name}`);
  return res.Parameter.Value;
}

// Authenticate against Cognito (supporting optional TOTP MFA challenge)
async function login(stage: Stage): Promise<void> {
  const clientId = await getSsmParam(`/vf/${stage}/cognito/client-id`);
  const email = process.env[EnvKey.VfEmail] || (await promptInput("Email: ", false));
  const password = process.env[EnvKey.VfPassword] || (await promptInput("Password: ", true));

  const cognito = new CognitoIdentityProviderClient({ region: REGION });
  let res = await cognito.send(
    new InitiateAuthCommand({
      ClientId: clientId,
      AuthFlow: "USER_PASSWORD_AUTH",
      AuthParameters: { USERNAME: email, PASSWORD: password },
    }),
  );

  // Support SOFTWARE_TOKEN_MFA challenge on live
  if (res.ChallengeName === "SOFTWARE_TOKEN_MFA" && res.Session) {
    const code = await promptInput("TOTP code: ", false);
    const challenge = await cognito.send(
      new RespondToAuthChallengeCommand({
        ClientId: clientId,
        ChallengeName: "SOFTWARE_TOKEN_MFA",
        Session: res.Session,
        ChallengeResponses: {
          USERNAME: email,
          SOFTWARE_TOKEN_MFA_CODE: code,
        },
      }),
    );
    res = { ...res, AuthenticationResult: challenge.AuthenticationResult };
  }

  const auth = res.AuthenticationResult;
  if (!auth?.AccessToken || !auth.IdToken || !auth.RefreshToken) {
    throw new Error("Cognito did not return tokens.");
  }

  saveTokens(stage, {
    accessToken: auth.AccessToken,
    idToken: auth.IdToken,
    refreshToken: auth.RefreshToken,
    expiresAt: Date.now() + (auth.ExpiresIn ?? 3600) * 1000,
    clientId,
  });
  process.stdout.write(`Logged in to ${stage}. Tokens cached at ${tokenCachePath(stage)} (mode 600).\n`);
}

// Return a valid access token, refreshing automatically if near expiry
async function getValidAccessToken(stage: Stage): Promise<string> {
  const cached = loadTokens(stage);
  if (!cached) {
    throw new Error(`Not logged in to ${stage}. Run: vf login --stage ${stage}`);
  }
  if (!isTokenExpired(cached.expiresAt)) return cached.accessToken;

  const cognito = new CognitoIdentityProviderClient({ region: REGION });
  const refreshed = await cognito.send(
    new InitiateAuthCommand({
      ClientId: cached.clientId,
      AuthFlow: "REFRESH_TOKEN_AUTH",
      AuthParameters: { REFRESH_TOKEN: cached.refreshToken },
    }),
  );
  const auth = refreshed.AuthenticationResult;
  if (!auth?.AccessToken || !auth.IdToken) {
    throw new Error(`Token refresh failed. Run: vf login --stage ${stage}`);
  }

  const updated: CachedTokens = {
    accessToken: auth.AccessToken,
    idToken: auth.IdToken,
    refreshToken: auth.RefreshToken ?? cached.refreshToken,
    expiresAt: Date.now() + (auth.ExpiresIn ?? 3600) * 1000,
    clientId: cached.clientId,
  };
  saveTokens(stage, updated);
  return updated.accessToken;
}

// Call an authenticated REST endpoint on the shared HTTP API (service flag is retained only for backwards compatibility)
async function callApi(stage: Stage, _service: string, positionals: string[]): Promise<void> {
  const [method, path, body] = positionals;
  if (!method || !path) {
    throw new Error("Usage: vf call <METHOD> <PATH> [JSON_BODY] --stage <dev|live> --service <name>");
  }

  const baseUrl = (await getSsmParam(`/vf/${stage}/api/url`)).replace(/\/$/, "");
  const token = await getValidAccessToken(stage);
  const res = await fetch(`${baseUrl}${path.startsWith("/") ? path : `/${path}`}`, {
    method: method.toUpperCase(),
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body } : {}),
  });

  const text = await res.text();
  process.stdout.write(`HTTP ${res.status}\n${text}\n`);
}

// CLI entry point
const isMain = process.argv[1] && fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("vf")) {
  const args = parseCliArgs(process.argv.slice(2));
  void (async () => {
    try {
      if (args.command === "login") {
        await login(args.stage);
      } else if (args.command === "call") {
        await callApi(args.stage, args.service, args.positionals);
      } else {
        throw new Error("Usage: vf <login|call> [--stage dev|live] [--service channels]");
      }
    } catch (err: unknown) {
      logger.error(err instanceof Error ? err : new Error(String(err)));
      process.exit(1);
    }
  })();
}
