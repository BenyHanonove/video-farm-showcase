// Node built-ins for hidden terminal prompts
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

// External AWS Cognito SDK commands
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from "@aws-sdk/client-cognito-identity-provider";

// Shared env keys and logger
import { EnvKey, logger } from "@vf/shared";

// Internal admin constants
import {
  ADMIN_GROUP_NAME,
  EMAIL_REGEX,
  MIN_PASSWORD_LENGTH,
} from "@vf/scripts/createAdmin/src/consts/createAdmin.consts";

// Run once per stage by the owner. Password is typed hidden into the terminal.
// AWS_PROFILE=benjamin AWS_REGION=eu-west-1 USER_POOL_ID=<id> npx tsx scripts/createAdmin/index.ts
const userPoolId = process.env[EnvKey.UserPoolId];
if (!userPoolId) {
  process.stderr.write("Set USER_POOL_ID (from SSM /vf/<stage>/cognito/user-pool-id).\n");
  process.exit(1);
}

// Terminal output wrapper that suppresses echoed password characters
let muted = false;
const output = new Writable({
  write(chunk, encoding, callback) {
    if (!muted) process.stdout.write(chunk, encoding);
    callback();
  },
});
const rl = createInterface({ input: process.stdin, output, terminal: true });

// Prompt the user for input with optional hidden echo
const ask = (question: string, hidden: boolean): Promise<string> =>
  new Promise((resolve) => {
    rl.question(question, (answer) => {
      muted = false;
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
    muted = hidden;
  });

// Create the single ADMIN user in the Cognito pool if none exist yet
const main = async (): Promise<void> => {
  const cognito = new CognitoIdentityProviderClient({});

  // Refuse if the pool already contains a user
  const existing = await cognito.send(new ListUsersCommand({ UserPoolId: userPoolId, Limit: 1 }));
  if ((existing.Users ?? []).length > 0) {
    process.stderr.write(
      "This pool already has a user. Only one admin is allowed; nothing was changed.\n",
    );
    return;
  }

  const email = await ask("Admin email: ", false);
  const password = await ask("Password (min 12 chars, upper + lower + number): ", true);
  const again = await ask("Repeat password: ", true);

  // Validate email format and password complexity
  if (!EMAIL_REGEX.test(email)) {
    process.stderr.write("That does not look like an email address.\n");
    return;
  }
  if (password !== again) {
    process.stderr.write("The passwords do not match.\n");
    return;
  }
  if (
    password.length < MIN_PASSWORD_LENGTH ||
    !/[a-z]/.test(password) ||
    !/[A-Z]/.test(password) ||
    !/\d/.test(password)
  ) {
    process.stderr.write(
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters with upper case, lower case and a number.\n`,
    );
    return;
  }

  // Create user, set permanent password, and assign ADMIN group
  await cognito.send(
    new AdminCreateUserCommand({
      UserPoolId: userPoolId,
      Username: email,
      UserAttributes: [
        { Name: "email", Value: email },
        { Name: "email_verified", Value: "true" },
      ],
      MessageAction: "SUPPRESS",
    }),
  );
  await cognito.send(
    new AdminSetUserPasswordCommand({
      UserPoolId: userPoolId,
      Username: email,
      Password: password,
      Permanent: true,
    }),
  );
  await cognito.send(
    new AdminAddUserToGroupCommand({
      UserPoolId: userPoolId,
      Username: email,
      GroupName: ADMIN_GROUP_NAME,
    }),
  );

  process.stdout.write(`Admin ${email} created and added to group ${ADMIN_GROUP_NAME}.\n`);
  process.stdout.write(`Next: update /vf/<stage>/auth/allowed-emails in SSM with "${email}".\n`);
};

void (async () => {
  try {
    await main();
  } catch (err: unknown) {
    logger.error(err instanceof Error ? err : new Error(String(err)));
    process.exitCode = 1;
  } finally {
    rl.close();
  }
})();
