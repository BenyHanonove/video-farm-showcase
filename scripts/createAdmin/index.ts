// Node built-ins for hidden terminal prompts and script entry detection
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";

// External AWS Cognito SDK commands
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from "@aws-sdk/client-cognito-identity-provider";

// Shared env keys and logger
import { EnvKey, logger } from "@vf/shared";

// Shared CLI helper and internal admin constants
import { runScriptMain } from "@vf/scripts/shared/index";
import {
  ADMIN_GROUP_NAME,
  EMAIL_REGEX,
  MIN_PASSWORD_LENGTH,
} from "@vf/scripts/createAdmin/src/consts/createAdmin.consts";

const INVALID_PASSWORD_MESSAGE = `Admin password must be at least ${MIN_PASSWORD_LENGTH} characters with uppercase, lowercase, a digit, and no leading or trailing whitespace.`;

// Validate admin password without trimming and without echoing the candidate value
export function validateAdminPassword(raw: string): string {
  if (
    raw !== raw.trim() ||
    raw.length < MIN_PASSWORD_LENGTH ||
    !/[a-z]/.test(raw) ||
    !/[A-Z]/.test(raw) ||
    !/\d/.test(raw)
  ) {
    throw new Error(INVALID_PASSWORD_MESSAGE);
  }
  return raw;
}

// Create admin user, set permanent password, and add to ADMIN group with rollback on failure
export async function createAdminUser(
  cognito: CognitoIdentityProviderClient,
  input: { userPoolId: string; email: string; password: string },
): Promise<void> {
  const password = validateAdminPassword(input.password);

  await cognito.send(
    new AdminCreateUserCommand({
      UserPoolId: input.userPoolId,
      Username: input.email,
      UserAttributes: [
        { Name: "email", Value: input.email },
        { Name: "email_verified", Value: "true" },
      ],
      MessageAction: "SUPPRESS",
    }),
  );

  try {
    await cognito.send(
      new AdminSetUserPasswordCommand({
        UserPoolId: input.userPoolId,
        Username: input.email,
        Password: password,
        Permanent: true,
      }),
    );
    await cognito.send(
      new AdminAddUserToGroupCommand({
        UserPoolId: input.userPoolId,
        Username: input.email,
        GroupName: ADMIN_GROUP_NAME,
      }),
    );
  } catch (err: unknown) {
    // Roll back the created user so a partial failure never leaves an orphan Cognito account
    try {
      await cognito.send(
        new AdminDeleteUserCommand({
          UserPoolId: input.userPoolId,
          Username: input.email,
        }),
      );
    } catch (cleanupErr: unknown) {
      logger.error(cleanupErr instanceof Error ? cleanupErr : new Error(String(cleanupErr)));
    }
    throw err;
  }
}

// Prompt the user for input with optional hidden echo (never trims hidden secrets)
async function promptTerminal(question: string, hidden: boolean): Promise<string> {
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
        if (hidden) process.stdout.write("\n");
        resolve(hidden ? answer : answer.trim());
      });
      muted = hidden;
    });
  } finally {
    rl.close();
  }
}

// Run once per stage by the owner. Password is typed hidden into the terminal.
// Usage: AWS_PROFILE=<profile> AWS_REGION=eu-west-1 USER_POOL_ID=<id> npx tsx scripts/createAdmin/index.ts
async function main(): Promise<void> {
  const userPoolId = process.env[EnvKey.UserPoolId];
  if (!userPoolId) {
    throw new Error("Set USER_POOL_ID (from SSM /vf/<stage>/cognito/user-pool-id).");
  }

  const cognito = new CognitoIdentityProviderClient({});

  // Refuse if the pool already contains a user
  const existing = await cognito.send(new ListUsersCommand({ UserPoolId: userPoolId, Limit: 1 }));
  if ((existing.Users ?? []).length > 0) {
    process.stderr.write(
      "This pool already has a user. Only one admin is allowed; nothing was changed.\n",
    );
    return;
  }

  const email = await promptTerminal("Admin email: ", false);
  const password = await promptTerminal(
    `Password (min ${MIN_PASSWORD_LENGTH} chars, upper + lower + number): `,
    true,
  );
  const again = await promptTerminal("Repeat password: ", true);

  if (!EMAIL_REGEX.test(email)) {
    throw new Error("That does not look like an email address.");
  }
  if (password !== again) {
    throw new Error("The passwords do not match.");
  }
  validateAdminPassword(password);

  await createAdminUser(cognito, { userPoolId, email, password });

  process.stdout.write(`Admin ${email} created and added to group ${ADMIN_GROUP_NAME}.\n`);
  process.stdout.write(`Next: update /vf/<stage>/auth/allowed-emails in SSM with "${email}".\n`);
}

// CLI entry point
const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("createAdmin")) {
  runScriptMain(main);
}
